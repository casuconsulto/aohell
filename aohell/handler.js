// aohell http service: shell, connect api, catch-all generation.
// bun port of service.py (one-process bun estate slice 5), native
// module handler (req, ctx) => Response. html/css/txt/xml stream
// live from the model with link rewriting on the fly; js/json/svg
// are generated, validated, repaired, then streamed out. baud
// throttles per fork. in-flight dedupe: ten simultaneous asks for
// one artifact make one llm call. config from ctx.vars only —
// tenant code never reads process env. declared isolation worker
// (deploy-budget manifest): generation state (inflight, caps,
// semaphore, sqlite canon) lives in this worker per env, streams
// and baud sleeps never block the router loop, and a worker crash
// restarts without taking the estate down. canon is written
// before the leader stream closes (python wrote the terminator
// first; a fast revisit could race the canonize).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as eras from './eras.js';
import * as generate from './generate.js';
import * as seedmod from './seed.js';
import * as urls from './urls.js';
import { Store, promptHash } from './store.js';
import { pythonRandom } from './rng.js';

const STATIC = path.join(import.meta.dir, 'static');
const BUFFERED_TYPES = new Set(
  ['text/javascript', 'application/json', 'image/svg+xml']);
const BRIDGE_TAG = '<script src="/_aohell/bridge.js"></script>';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Caps {
  constructor(vars) {
    this.byIp = new Map();
    this.dayCount = 0;
    this.dayStamp = new Date().toISOString().slice(0, 10);
    this.perIpHour = parseInt(vars.AOHELL_GEN_PER_IP_HOUR || '120', 10);
    this.perDay = parseInt(vars.AOHELL_GEN_PER_DAY || '2000', 10);
    this.perFork = parseInt(vars.AOHELL_ARTIFACTS_PER_FORK || '500', 10);
  }

  allow(ip) {
    const now = Date.now() / 1000;
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dayStamp) { this.dayStamp = today; this.dayCount = 0; }
    if (this.dayCount >= this.perDay) return false;
    const hits = (this.byIp.get(ip) || []).filter((t) => now - t < 3600);
    if (hits.length >= this.perIpHour) { this.byIp.set(ip, hits); return false; }
    hits.push(now);
    this.byIp.set(ip, hits);
    this.dayCount++;
    return true;
  }
}

class Semaphore {
  constructor(n) { this.n = n; this.waiters = []; }
  async acquire() {
    if (this.n <= 0) await new Promise((r) => this.waiters.push(r));
    else this.n--;
  }
  release() {
    const next = this.waiters.shift();
    if (next) next(); else this.n++;
  }
}

export class App {
  constructor(vars, opts = {}) {
    this.vars = vars;
    const db = vars.AOHELL_DB || 'data/aohell.db';
    this.store = new Store(db);
    this.model = opts.model || null; // lazy from vars when null
    this.caps = new Caps(vars);
    this.inflight = new Map(); // key -> {promise, resultKey}
    this.genSemaphore = new Semaphore(2);
    this.envName = vars.AOHELL_ENV || opts.env || 'preview';
    this.generationOff = vars.AOHELL_GENERATION === 'off';
    this.retrySleepMs = opts.retrySleepMs ?? 3000;
    this.fetchSeed = opts.fetchSeed
      || ((target) => seedmod.fetchSeed(target));
    this.log = opts.log || ((msg) => console.log(msg));
  }

  getModel() {
    if (!this.model) this.model = generate.modelFromVars(this.vars);
    return this.model;
  }
}

export function cspHeader(host) {
  const origin = `https://${host} http://${host}`;
  return `default-src 'self' ${origin} data: blob:; `
    + `script-src 'self' ${origin} 'unsafe-inline'; `
    + `style-src 'self' ${origin} 'unsafe-inline'; `
    + `img-src 'self' ${origin} data:; `
    + `connect-src 'self' ${origin}; `
    + `font-src 'self' ${origin} data:; `
    + `form-action 'self' ${origin}; `
    + "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";
}

const LINK_RE = /((?:href|src|action)\s*=\s*["'])(https?:\/\/([^/"']+)(\/[^"']*)?|\/[^"']*)/gi;

export function rewriteLinks(text, fork, era) {
  const prefix = `/f/${fork}/${era}`;
  return text.replace(LINK_RE, (whole, head, url, host, path_) => {
    if (url.startsWith(prefix + '/') || url.startsWith('/_aohell/'))
      return whole;
    if (host) return `${head}${prefix}/_ext/${host}${path_ || '/'}`;
    return `${head}${prefix}${url}`;
  });
}

export class LinkStream {
  static HOLDBACK = 160;
  constructor(fork, era) {
    this.fork = fork; this.era = era; this.pending = '';
  }
  feed(chunk) {
    this.pending += chunk;
    if (this.pending.length <= LinkStream.HOLDBACK) return '';
    let cut = this.pending.length - LinkStream.HOLDBACK;
    const lt = this.pending.lastIndexOf('<', cut - 1);
    const gt = this.pending.lastIndexOf('>', cut - 1);
    if (lt > gt) cut = lt;
    const out = this.pending.slice(0, cut);
    this.pending = this.pending.slice(cut);
    return rewriteLinks(out, this.fork, this.era);
  }
  flush() {
    const out = rewriteLinks(this.pending, this.fork, this.era);
    this.pending = '';
    return out;
  }
}

export function injectBridge(html) {
  const m = /<head[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + BRIDGE_TAG
    + html.slice(m.index + m[0].length);
  return BRIDGE_TAG + html;
}

function send(req, status, body, contentType, extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const headers = new Headers(extra);
  headers.set('content-type', contentType);
  headers.set('content-length', String(buf.length));
  return new Response(req.method === 'HEAD' ? null : buf,
    { status, headers });
}

function sendJson(req, status, obj) {
  return send(req, status, JSON.stringify(obj), 'application/json',
    { 'cache-control': 'no-store' });
}

export function createHandler(app) {
  const artifactHeaders = (req, era, canon) => {
    const host = req.headers.get('host') || 'localhost';
    const headers = {
      'content-security-policy': cspHeader(host),
      'x-aohell-era': era,
      'x-aohell-canon': canon,
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    };
    if (app.envName !== 'prod'
        && req.headers.get('x-canonical-preview') !== '1')
      headers['x-robots-tag'] = 'noindex';
    return headers;
  };

  const serveStatic = (req, name, contentType) => {
    const file = path.join(STATIC, name);
    if (!fs.existsSync(file))
      return send(req, 404, 'not found\n', 'text/plain');
    return send(req, 200, fs.readFileSync(file), contentType,
      { 'cache-control': 'no-cache' });
  };

  const readBody = async (req) => {
    const buf = Buffer.from(await req.arrayBuffer());
    return buf.subarray(0, 65536);
  };
  const readJson = async (req) => {
    const raw = await readBody(req);
    try { return JSON.parse(raw.toString('utf8') || '{}'); }
    catch { return {}; }
  };

  async function connect(req) {
    const body = await readJson(req);
    const target = String(body.target ?? '').trim().slice(0, 500);
    let era = String(body.era ?? eras.HOME_ERA);
    if (!eras.isUnlocked(era)) era = eras.HOME_ERA;
    if (!target) return sendJson(req, 400, { error: 'enter a url or a keyword.' });
    const isUrl = (target.includes('.') && !target.includes(' '))
      || target.includes('://');
    const store = app.store;
    if (!isUrl) {
      const fork = store.createFork(null, null, target, '', target);
      return sendJson(req, 200, { fork, era, keyword: target,
        url: urls.forkUrl(fork, era, '/') });
    }
    let finalUrl, html;
    try {
      [finalUrl, html] = await app.fetchSeed(target);
    } catch (e) {
      if (e instanceof seedmod.SeedError)
        return sendJson(req, 502, { error: e.message });
      throw e;
    }
    const host = new URL(finalUrl).hostname || '';
    const title = seedmod.extractTitle(html);
    const cleaned = seedmod.cleanSource(html);
    const fork = store.createFork(finalUrl, host, title, cleaned);
    const seedPath = urls.normalizePath(new URL(finalUrl).pathname || '/');
    const rewritten = seedmod.rewriteSeed(html, finalUrl, `/f/${fork}/${era}`);
    const key = urls.artifactKey(fork, era, seedPath);
    store.putArtifact({
      key, fork, era, path: seedPath, query: '',
      content_type: 'text/html', status: 200,
      body: Buffer.from(rewritten), cleaned, title,
      parent_key: null, anchor: '', depth: 0, leak_from: null,
      model: 'seed', views: 0,
    }, '', 0, eras.ERA_SPEC_VERSION);
    return sendJson(req, 200, { fork, era, title,
      url: urls.forkUrl(fork, era, seedPath) });
  }

  function serveArtifact(req, art, canon) {
    let body = art.body;
    if (art.content_type === 'text/html')
      body = Buffer.from(injectBridge(body.toString('utf8')));
    const headers = artifactHeaders(req, art.era, canon);
    if (art.leak_from) headers['x-aohell-leak-from'] = art.leak_from;
    return send(req, art.status, body,
      art.content_type + (art.content_type.startsWith('text/')
        ? '; charset=utf-8' : ''), headers);
  }

  function parentContext(req, fork) {
    const ref = urls.parseForkUrl(
      new URL(req.headers.get('referer') || 'http://x/').pathname);
    if (ref && ref[0] === fork) {
      const key = urls.artifactKey(fork, ref[1], ref[2]);
      return app.store.getArtifact(key);
    }
    return null;
  }

  function canonize(key, fork, era, path_, query, contentType, body,
      parent, anchor, depth, leakFrom, model, prompt, repairs) {
    const text = body.toString('utf8');
    const cleaned = contentType === 'text/html'
      ? seedmod.cleanSource(text) : text.slice(0, 12000);
    const title = contentType === 'text/html'
      ? seedmod.extractTitle(text) : '';
    app.store.putArtifact({
      key, fork, era, path: path_, query, content_type: contentType,
      status: 200, body, cleaned, title,
      parent_key: parent ? parent.key : null, anchor, depth,
      leak_from: leakFrom, model: `${model.name}:${model.model}`,
      views: 0,
    }, promptHash(prompt), repairs, eras.ERA_SPEC_VERSION);
  }

  // baud throttle: sleep until the byte budget allows this chunk
  async function throttle(baud, sent, started, len) {
    if (baud && baud < 1500000) {
      const budget = ((Date.now() - started) / 1000) * (baud / 8);
      if (sent + len > budget)
        await sleep(Math.min((sent + len - budget) / (baud / 8), 5) * 1000);
    }
  }

  function streamOut(req, body, contentType, era, canon, baud) {
    const headers = artifactHeaders(req, era, canon);
    headers['content-type'] = contentType + '; charset=utf-8';
    let cancelled = false;
    const stream = new ReadableStream({
      async start(controller) {
        let sent = 0;
        const started = Date.now();
        try {
          for (let i = 0; i < body.length; i += 1024) {
            const chunk = body.subarray(i, i + 1024);
            await throttle(baud, sent, started, chunk.length);
            if (!cancelled) controller.enqueue(chunk);
            sent += chunk.length;
          }
          if (!cancelled) controller.close();
        } catch (e) {
          if (!cancelled) controller.error(e);
        }
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { status: 200, headers });
  }

  async function generateArtifact(req, ctx, forkRow, fork, era, path_,
      query, key, anchor, postFields, slot) {
    const store = app.store;
    if (app.generationOff)
      return send(req, 503, 'aohell is resting its modem. try again later.\n',
        'text/plain; charset=utf-8');
    if (store.forkArtifactCount(fork) >= app.caps.perFork)
      return send(req, 503, 'this connection has dreamed enough for now.\n',
        'text/plain; charset=utf-8');
    const ip = ctx?.clientIp
      || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
      || '127.0.0.1';
    if (!app.caps.allow(ip))
      return send(req, 429,
        'all circuits are busy. please try your call again later.\n',
        'text/plain; charset=utf-8');

    const contentType = urls.contentTypeFor(
      path_, req.headers.get('accept') || '');
    const parent = parentContext(req, fork);
    const depth = parent ? parent.depth + 1 : 1;

    let leakFrom = null;
    let genEra = era;
    if (contentType === 'text/html' && postFields === null) {
      const leaked = eras.decideLeak(era, depth, pythonRandom(key));
      if (leaked) {
        const leakKey = urls.artifactKey(fork, leaked, path_, query);
        if (store.getArtifact(leakKey)) {
          return new Response(null, { status: 302, headers: {
            location: urls.forkUrl(fork, leaked, path_, query),
            'content-length': '0', 'x-aohell-canon': 'leak' } });
        }
        genEra = leaked; leakFrom = era; key = leakKey;
        if (slot) slot.resultKey = key;
      }
    }

    let ancestors = [];
    if (parent) {
      const chain = store.ancestors(parent.key);
      ancestors = chain.reverse().map((a) => [a.title, a.anchor, a.path]);
    }
    const submissions = postFields !== null
      ? store.recentSubmissions(fork, path_) : null;
    const [system, user] = generate.buildPrompt({
      era_id: genEra, path: path_, query, content_type: contentType,
      anchor, parent_cleaned: parent ? parent.cleaned : '',
      parent_title: parent ? parent.title : '', ancestors,
      seed_title: forkRow.seed_title || '',
      seed_excerpt: forkRow.seed_excerpt || '',
      seed_host: forkRow.seed_host, keyword: forkRow.keyword,
      depth, post_fields: postFields, submissions,
    });
    const model = app.getModel();
    const baud = parseInt(forkRow.baud || 56000, 10);
    let repairs = 0;

    if (BUFFERED_TYPES.has(contentType)) {
      const [text, r] = await generate.generateBuffered(
        model, system, user, contentType);
      repairs = r;
      const body = Buffer.from(text);
      canonize(key, fork, genEra, path_, query, contentType, body,
        parent, anchor, depth, leakFrom, model, system + user, repairs);
      return streamOut(req, body, contentType, genEra,
        leakFrom ? 'leak' : 'miss', baud);
    }

    // streaming types: peek the first non-empty chunk before
    // committing to a 200, so an empty hallucination never canonizes
    const iter = model.stream(
      system, user, generate.MAX_TOKENS[contentType] ?? 1200)
      [Symbol.asyncIterator]();
    const firstChunks = [];
    for (;;) {
      const { done, value } = await iter.next();
      if (done) break;
      firstChunks.push(value);
      if (value.trim()) break;
    }
    if (!firstChunks.join('').trim())
      throw new generate.GenerationError('model returned empty output');

    const headers = artifactHeaders(req, genEra, leakFrom ? 'leak' : 'miss');
    if (leakFrom) headers['x-aohell-leak-from'] = leakFrom;
    headers['content-type'] = contentType + '; charset=utf-8';

    let cancelled = false;
    const stream = new ReadableStream({
      async start(controller) {
        const linker = new LinkStream(fork, genEra);
        const collected = [];
        let headBuffer = '';
        let bridgeDone = contentType !== 'text/html';
        let sent = 0;
        const started = Date.now();
        let streamError = null;
        const emit = async (out) => {
          if (!out) return;
          const buf = Buffer.from(out);
          await throttle(baud, sent, started, buf.length);
          // client left mid-serve: keep draining the model stream
          // so a complete generation can still canonize
          if (!cancelled) {
            try { controller.enqueue(buf); } catch { cancelled = true; }
          }
          sent += buf.length;
        };
        const feedChunk = async (chunk) => {
          collected.push(chunk);
          let out = seedmod.sanitizeGenerated(linker.feed(chunk));
          if (!bridgeDone) {
            headBuffer += out;
            if (/<head[^>]*>/i.test(headBuffer) || headBuffer.length > 4096) {
              out = injectBridge(headBuffer);
              headBuffer = '';
              bridgeDone = true;
            } else return;
          }
          await emit(out);
        };
        try {
          for (const chunk of firstChunks) await feedChunk(chunk);
          for (;;) {
            const { done, value } = await iter.next();
            if (done) break;
            await feedChunk(value);
          }
        } catch (e) {
          if (e instanceof generate.GenerationError)
            streamError = e.message;
          else throw e;
        }
        let tail = seedmod.sanitizeGenerated(linker.flush());
        if (!bridgeDone) tail = injectBridge(headBuffer + tail);
        await emit(tail);

        let text = collected.join('');
        if (contentType === 'text/html')
          text = seedmod.sanitizeGenerated(text);
        const reason = streamError
          || generate.incompleteReason(contentType, text);
        if (reason) {
          // completion integrity: retry once, buffered, canonize
          // only a complete retry. leader keeps the partial it saw,
          // repair-closed; followers/revisits get complete canon.
          app.log(`aohell incomplete generation ${path_}: ${reason}; retrying once`);
          if (!reason.includes('length')) await sleep(app.retrySleepMs);
          const retryUser = user + '\n\nyour previous attempt was cut off before it '
            + `finished (${reason}). generate the complete resource `
            + 'again, slightly more concise, and make sure it ends '
            + 'with its proper closing structure.';
          let retryText = '';
          let retryReason = null;
          try {
            for await (const chunk of model.stream(system, retryUser,
                Math.floor((generate.MAX_TOKENS[contentType] ?? 1200) * 1.5)))
              retryText += chunk;
            if (contentType === 'text/html')
              retryText = seedmod.sanitizeGenerated(retryText);
            retryReason = generate.incompleteReason(contentType, retryText);
          } catch (e) {
            retryText = '';
            retryReason = e instanceof generate.GenerationError
              ? e.message : String(e);
          }
          const served = generate.repairClose(contentType, text);
          if (served !== text)
            await emit(rewriteLinks(served.slice(text.length), fork, genEra));
          if (retryReason) {
            app.log(`aohell retry also incomplete ${path_}: ${retryReason}; not canonizing`);
            if (!cancelled) controller.close();
            return;
          }
          text = retryText;
          repairs += 1;
        }
        // canon bytes are the link-rewritten form, minus bridge
        const canon = Buffer.from(rewriteLinks(text, fork, genEra));
        canonize(key, fork, genEra, path_, query, contentType, canon,
          parent, anchor, depth, leakFrom, model, system + user, repairs);
        if (!cancelled) controller.close();
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { status: 200, headers });
  }

  async function artifact(req, ctx, fork, era, sitePath, query) {
    const store = app.store;
    const forkRow = store.getFork(fork);
    if (!forkRow)
      return send(req, 404, 'aohell: that connection has expired\n',
        'text/plain; charset=utf-8');
    if (!eras.isUnlocked(era)) era = eras.HOME_ERA;
    let anchor = '';
    let postFields = null;
    if (req.method === 'POST') {
      const raw = await readBody(req);
      postFields = {};
      for (const [k, v] of new URLSearchParams(raw.toString('utf8')))
        if (!k.toLowerCase().includes('pass'))
          postFields[k] = v.slice(0, 500);
      store.addSubmission(fork, era, urls.normalizePath(sitePath),
        JSON.stringify(postFields));
      const digest = createHash('sha256').update(raw).digest('hex').slice(0, 12);
      query = (query ? query + '&' : '') + `_post=${digest}`;
    } else {
      anchor = (new URLSearchParams(query).get('_a') || '').slice(0, 200);
    }

    const path_ = urls.normalizePath(sitePath);
    const q = urls.normalizeQuery(query);
    const key = urls.artifactKey(fork, era, path_, q);
    const art = store.getArtifact(key, true);
    if (art) return serveArtifact(req, art, 'hit');

    const existing = app.inflight.get(key);
    if (existing) {
      const done = await Promise.race([
        existing.promise.then(() => true),
        sleep(180000).then(() => false),
      ]);
      void done;
      const joined = store.getArtifact(existing.resultKey || key, true);
      if (joined) {
        if (joined.key !== key) {
          return new Response(null, { status: 302, headers: {
            location: urls.forkUrl(joined.fork, joined.era,
              joined.path, joined.query),
            'content-length': '0', 'x-aohell-canon': 'leak' } });
        }
        return serveArtifact(req, joined, 'joined');
      }
      return send(req, 503,
        'this page is temporarily unavailable, please try your request again later\n',
        'text/plain; charset=utf-8');
    }
    const slot = { resultKey: null, promise: null, resolve: null };
    slot.promise = new Promise((r) => { slot.resolve = r; });
    app.inflight.set(key, slot);
    // semaphore + inflight slot hold until the leader stream
    // finishes (canon written), not when headers go out — python
    // held both across the whole generation incl. retry.
    await app.genSemaphore.acquire();
    const finish = () => {
      app.inflight.delete(key);
      slot.resolve();
      app.genSemaphore.release();
    };
    try {
      const res = await generateArtifact(req, ctx, forkRow, fork, era,
        path_, q, key, anchor, postFields, slot);
      if (res.body && res.status === 200
          && res.headers.get('x-aohell-canon')
          && res.headers.get('x-aohell-canon') !== 'hit') {
        const [forClient, forSlot] = res.body.tee();
        (async () => {
          try {
            const reader = forSlot.getReader();
            for (;;) {
              const { done } = await reader.read();
              if (done) break;
            }
          } catch { /* stream error: followers check canon */ }
          finish();
        })();
        return new Response(forClient, { status: res.status,
          headers: res.headers });
      }
      finish();
      return res;
    } catch (e) {
      finish();
      throw e;
    }
  }

  async function aohellRoute(req, path_) {
    const name = path_.slice('/_aohell/'.length);
    if (name === 'connect' && req.method === 'POST') return connect(req);
    if (name === 'baud' && req.method === 'POST') {
      const body = await readJson(req);
      const fork = body.fork || '';
      const baud = parseInt(body.baud ?? 56000, 10);
      if (Number.isNaN(baud)) throw new Error('baud not a number');
      if (app.store.getFork(fork)) app.store.setBaud(fork, baud);
      return sendJson(req, 200, { ok: true });
    }
    if (['shell.css', 'shell.js', 'bridge.js'].includes(name)) {
      const ctype = name.endsWith('.css') ? 'text/css' : 'text/javascript';
      return serveStatic(req, name, ctype);
    }
    if (name === 'og-image.png')
      return serveStatic(req, name, 'image/png');
    if (name === 'eras')
      return sendJson(req, 200, { eras: eras.ERAS.map((e) => ({
        id: e.id, label: e.label, unlocked: e.unlocked })) });
    return send(req, 404, 'aohell: no such channel\n', 'text/plain');
  }

  return async function handle(req, ctx = {}) {
    const url = new URL(req.url);
    const path_ = url.pathname;
    const query = url.search.replace(/^\?/, '');
    try {
      if (path_ === '/' && ['GET', 'HEAD'].includes(req.method))
        return serveStatic(req, 'index.html', 'text/html; charset=utf-8');
      if (path_.startsWith('/_aohell/')) return await aohellRoute(req, path_);
      if (path_ === '/health')
        return sendJson(req, 200,
          { ok: true, env: app.envName, service: 'aohell' });
      if (path_ === '/.deploy-token') {
        const tokenFile = app.vars.AOHELL_TOKEN_FILE
          || path.join(ctx.dataDir || '.', '.deploy-token');
        if (fs.existsSync(tokenFile))
          return send(req, 200, fs.readFileSync(tokenFile),
            'text/plain; charset=utf-8', { 'cache-control': 'no-store' });
        return send(req, 404, 'no token\n', 'text/plain');
      }
      const forkUrl = urls.parseForkUrl(path_);
      if (forkUrl) {
        const [fork, era, sitePath] = forkUrl;
        return await artifact(req, ctx, fork, era, sitePath, query);
      }
      const ref = urls.parseForkUrl(
        new URL(req.headers.get('referer') || 'http://x/').pathname);
      if (ref) return await artifact(req, ctx, ref[0], ref[1], path_, query);
      if (path_ === '/favicon.ico')
        return serveStatic(req, 'favicon.svg', 'image/svg+xml');
      return send(req, 404, 'aohell: no such channel\n',
        'text/plain; charset=utf-8');
    } catch (e) {
      app.log(`aohell error: ${e.name}: ${e.message}`);
      return send(req, 503,
        'this page is temporarily unavailable, please try your request again later\n',
        'text/plain; charset=utf-8');
    }
  };
}

// module entry: one app per (env, db, vars signature) in this
// worker. vars arrive via ctx; secret rotation changes the
// signature and mints a fresh app (old store handle leaks until
// eviction — bounded by rotation frequency, named).
const apps = new Map();
export default async function handler(req, ctx) {
  const vars = ctx?.vars || {};
  const sig = [ctx?.tenant, ctx?.env, vars.AOHELL_DB, vars.AOHELL_ENV,
    vars.AOHELL_GENERATION, vars.AOHELL_FAKE_MODEL,
    vars.GROQ_API_KEY ? 'groq-key' : '', vars.AOHELL_MODEL,
    vars.AOHELL_TOKEN_FILE].join('|');
  let app = apps.get(sig);
  if (!app) {
    app = new App(vars, { env: ctx?.env, log: ctx?.log });
    apps.set(sig, app);
  }
  return createHandler(app)(req, ctx);
}

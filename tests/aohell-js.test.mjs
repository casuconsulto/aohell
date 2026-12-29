// aohell bun port parity tests (slice 5): port of
// tests/test_aohell.py cases against the js handler directly
// (req, ctx) — no http server needed, Response is the seam.
// run: bun test tests/aohell-js.test.mjs
import { test, expect, beforeEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as eras from '../aohell/eras.js';
import * as generate from '../aohell/generate.js';
import { FakeModel } from '../aohell/generate.js';
import * as seedmod from '../aohell/seed.js';
import * as urls from '../aohell/urls.js';
import { App, createHandler, rewriteLinks } from '../aohell/handler.js';
import { pythonRandom } from '../aohell/rng.js';

test('urls: normalize, identity, content types', () => {
  expect(urls.normalizePath('/a//b/../c/')).toBe('/a/c');
  expect(urls.normalizePath('/a/index.html')).toBe('/a');
  expect(urls.normalizePath('/')).toBe('/');
  expect(urls.normalizePath('relative')).toBe('/relative');
  expect(urls.normalizeQuery('b=2&a=1&_a=click')).toBe('a=1&b=2');
  expect(urls.normalizeQuery('page=2')).toBe('page=2');
  expect(urls.artifactKey('fork1', '1999', '/about/'))
    .not.toBe(urls.artifactKey('fork1', '1997', '/about'));
  expect(urls.artifactKey('fork1', '1999', '/about/'))
    .toBe(urls.artifactKey('fork1', '1999', '/about'));
  expect(urls.contentTypeFor('/x.js')).toBe('text/javascript');
  expect(urls.contentTypeFor('/api/cart', 'application/json'))
    .toBe('application/json');
  expect(urls.contentTypeFor('/sitemap.xml')).toBe('application/xml');
  expect(urls.contentTypeFor('/logo.png')).toBe('image/svg+xml');
  expect(urls.parseForkUrl('/f/abc/1999/deep/page.html'))
    .toEqual(['abc', '1999', '/deep/page.html']);
  expect(urls.parseForkUrl('/nope')).toBeNull();
});

test('eras: adjacent only, leak direction, no leak at seed depth', () => {
  expect(eras.adjacent('1999')).toEqual(['1997', '2003']);
  expect(eras.adjacent('1997')).toEqual([null, '1999']);
  const rng = pythonRandom('42');
  let older = 0, newer = 0;
  for (let i = 0; i < 4000; i++) {
    const leaked = eras.decideLeak('1999', 10, rng);
    if (leaked === '1997') older++;
    else if (leaked === '2003') newer++;
  }
  expect(older).toBeGreaterThan(newer * 3);
  expect(newer).toBeGreaterThan(0);
  expect(eras.decideLeak('1999', 0, pythonRandom('1'))).toBeNull();
});

test('rng: exact cpython random.Random(str) values', () => {
  const cases = {
    'fork|1999|/deep/page.html':
      [0.04431355509826873, 0.6948372880458781, 0.7358873797479073],
    x: [0.6307877176639078, 0.5969190493245499, 0.48345759559674273],
    aohell: [0.29565134294588513, 0.8383820299266004, 0.338846369668088],
  };
  for (const [k, want] of Object.entries(cases)) {
    const r = pythonRandom(k);
    expect([r(), r(), r()]).toEqual(want);
  }
});

test('seed safety: ssrf refused, rewrite, clean, sanitize', async () => {
  for (const bad of ['http://127.0.0.1/admin', 'http://10.0.0.5/',
      'http://169.254.169.254/latest/meta-data/', 'http://[::1]/',
      'ftp://example.com/', 'https://user:pass@example.com/',
      'http://100.64.0.1/', 'http://192.168.1.1/']) {
    let threw = false;
    try { await seedmod.validateSeedUrl(bad); }
    catch (e) { threw = e instanceof seedmod.SeedError; }
    expect(threw).toBe(true);
  }
  const html = '<html><head><script>alert(1)</script></head><body>'
    + '<a href="/about">about</a>'
    + '<a href="https://other.example/x">ext</a>'
    + '<form action="https://evil.example/steal">'
    + '<input type="password" name="pw">'
    + '<input type="text" name="q"></form></body></html>';
  const out = seedmod.rewriteSeed(html, 'https://example.com/', '/f/fork1/1999');
  expect(out).not.toContain('alert(1)');
  expect(out).not.toContain('password');
  expect(out).toContain('/f/fork1/1999/about');
  expect(out).toContain('/f/fork1/1999/_ext/other.example/x');
  expect(out).not.toContain('https://evil.example');
  expect(out).toContain('/f/fork1/1999/_ext/evil.example/steal');

  const cleaned = seedmod.cleanSource(
    '<html><head><title>t</title><meta name="x" content="y">'
    + '<script src="/app.js">var secret=1;</script></head>'
    + '<body class="home"><svg class="logo"><path d="M0 0"/></svg>'
    + '<p>hello <a href="/zones">zones</a></p></body></html>');
  expect(cleaned).toContain('class="home"');
  expect(cleaned).toContain('<script src="/app.js"></script>');
  expect(cleaned).not.toContain('var secret');
  expect(cleaned).toContain('[svg]');
  expect(cleaned).toContain('hello');

  const sanitized = seedmod.sanitizeGenerated(
    '<input type="password"><form action="https://evil.example/x">');
  expect(sanitized).not.toContain('password');
  expect(sanitized).not.toContain('evil.example');
});

test('generation: prompt, validate/repair, incomplete, rewrite', async () => {
  const [system, user] = generate.buildPrompt({
    era_id: '1999', path: '/about/team.html', query: '',
    content_type: 'text/html', anchor: 'meet the team',
    parent_cleaned: '<body class="home">acme corp, est 1998</body>',
    parent_title: 'acme home', ancestors: [['acme home', '', '/']],
    seed_title: 'acme', seed_excerpt: 'acme seed excerpt',
    seed_host: 'acme.example', keyword: null, depth: 1,
  });
  expect(user).toContain('meet the team');
  expect(user).toContain('acme corp, est 1998');
  expect(system).toContain('1999');
  expect(system).toContain('never include password');
  for (const eraId of ['1997', '1999', '2003']) {
    const [sys, usr] = generate.buildPrompt({
      era_id: eraId, path: '/zones/music.html', query: '',
      content_type: 'text/html', anchor: 'music zone',
      parent_cleaned: '', parent_title: '', ancestors: [],
      seed_title: 'seed', seed_excerpt: '', seed_host: 'example.com',
      keyword: null, depth: 1,
    });
    const era = eras.getEra(eraId);
    expect(sys).toContain(era.visual);
    expect(sys).toContain(era.typography);
    expect(sys).toContain(era.anti);
    expect(usr).toContain(era.furniture);
    expect(sys).toContain('specificity is mandatory');
    expect(sys).toContain('period casing');
    expect(usr).toContain('bare white page');
  }
  expect(eras.ERA_SPEC_VERSION).toBe(2);

  class BrokenThenFixed extends FakeModel {
    constructor() { super(); this.calls = 0; }
    async *stream() {
      this.calls++;
      yield this.calls === 1 ? '{not json' : '{"ok": true}';
    }
  }
  const [text, repairs] = await generate.generateBuffered(
    new BrokenThenFixed(), 's', 'u', 'application/json');
  expect(JSON.parse(text)).toEqual({ ok: true });
  expect(repairs).toBe(1);

  expect(generate.incompleteReason('text/html',
    '<html><body>x</body></html>')).toBeNull();
  expect(generate.incompleteReason('text/html',
    '<html><body><table><tr><td>half')).toContain('cut mid-page');
  expect(generate.incompleteReason('text/css',
    'body{color:red} #footer{border-top')).toContain('cut mid-rule');
  expect(generate.incompleteReason('application/xml',
    '<urlset><url><loc>/</loc>')).toContain('cut mid-document');
  expect(generate.incompleteReason('text/plain',
    'no terminator needed')).toBeNull();
  expect(generate.repairClose('text/html', '<html><body>half')
    .trimEnd().endsWith('</html>')).toBe(true);

  class AlwaysBad extends FakeModel {
    async *stream() { yield '{not json, cut'; }
  }
  let threw = false;
  try {
    await generate.generateBuffered(new AlwaysBad(), 's', 'u',
      'application/json');
  } catch (e) { threw = e instanceof generate.GenerationError; }
  expect(threw).toBe(true);

  const out = rewriteLinks(
    '<a href="/zones/">z</a><img src="https://cdn.example/i.png">'
    + '<a href="/f/fork1/1999/already">a</a>', 'fork1', '1999');
  expect(out).toContain('/f/fork1/1999/zones/');
  expect(out).toContain('/f/fork1/1999/_ext/cdn.example/i.png');
  expect(out).toContain('/f/fork1/1999/already');
});

// --- service level -------------------------------------------------
let app, handle, tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aohell-js-'));
  app = new App(
    { AOHELL_DB: path.join(tmp, 'test.db'), AOHELL_ENV: 'preview',
      AOHELL_FAKE_MODEL: '1' },
    { model: new FakeModel(), retrySleepMs: 0, log: () => {} });
  handle = createHandler(app);
});
const req = (p, opts = {}) => new Request(`http://aohell.test${p}`, opts);
const ctx = { tenant: 'aohell', env: 'preview', vars: {}, clientIp: '1.2.3.4' };
async function connectKeyword(keyword = 'zones') {
  const res = await handle(req('/_aohell/connect', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target: keyword, era: '1999' }),
  }), ctx);
  expect(res.status).toBe(200);
  return res.json();
}

test('service: shell, health, eras, unknown fork', async () => {
  const shell = await handle(req('/'), ctx);
  expect(shell.status).toBe(200);
  const html = await shell.text();
  expect(html).toContain('property="og:image"');
  expect(html).toContain('<title>aohell');
  const health = await handle(req('/health'), ctx);
  expect(await health.json()).toEqual(
    { ok: true, env: 'preview', service: 'aohell' });
  const erasRes = await handle(req('/_aohell/eras'), ctx);
  expect((await erasRes.json()).eras.length).toBe(8);
  expect((await handle(req('/f/nope123456/1999/'), ctx)).status).toBe(404);
  expect((await handle(req('/nope'), ctx)).status).toBe(404);
});

test('service: keyword fork, canon revisit identical, era identity', async () => {
  const fork = await connectKeyword();
  const r1 = await handle(req(fork.url), ctx);
  expect(r1.status).toBe(200);
  const b1 = await r1.text();
  expect(b1).toContain('dreamed by the fake model');
  expect(b1).toContain('/_aohell/bridge.js');
  expect(['miss', 'leak']).toContain(r1.headers.get('x-aohell-canon'));
  expect(r1.headers.get('x-robots-tag')).toBe('noindex');
  let r2 = await handle(req(fork.url), ctx);
  if (r2.status === 302)
    r2 = await handle(req(r2.headers.get('location')), ctx);
  expect(r2.headers.get('x-aohell-canon')).toBe('hit');
  expect(await r2.text()).toBe(b1);
  // canonical-preview serving drops noindex
  let r3 = await handle(req(fork.url,
    { headers: { 'x-canonical-preview': '1' } }), ctx);
  if (r3.status === 302)
    r3 = await handle(req(r3.headers.get('location'),
      { headers: { 'x-canonical-preview': '1' } }), ctx);
  expect(r3.headers.get('x-robots-tag')).toBeNull();
  await r3.text();
  // era is identity: 1997 is a different artifact
  const other = await handle(req(`/f/${fork.fork}/1997/`), ctx);
  expect(other.headers.get('x-aohell-era')).toBe('1997');
  await other.text();
});

test('service: generated asset types + referer root-absolute', async () => {
  const fork = await connectKeyword('assets');
  for (const [p, ctype] of [['/app.js', 'text/javascript'],
      ['/api/data.json', 'application/json'],
      ['/style.css', 'text/css'], ['/logo.png', 'image/svg+xml'],
      ['/sitemap.xml', 'application/xml']]) {
    const res = await handle(req(`/f/${fork.fork}/1999${p}`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain(ctype);
    expect((await res.text()).length).toBeGreaterThan(0);
  }
  const viaRef = await handle(req('/deep/thing.html', {
    headers: { referer: `http://aohell.test/f/${fork.fork}/1999/` },
  }), ctx);
  expect(viaRef.status).toBe(200);
  await viaRef.text();
});

test('service: post guestbook persists submission, password field dropped', async () => {
  const fork = await connectKeyword('guestbook');
  const res = await handle(req(`/f/${fork.fork}/1999/guestbook.html`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'name=oz&message=hi&password=secret',
  }), ctx);
  expect(res.status).toBe(200);
  await res.text();
  const subs = app.store.recentSubmissions(fork.fork, '/guestbook.html');
  expect(subs.length).toBe(1);
  expect(subs[0]).toContain('oz');
  expect(subs[0]).not.toContain('secret');
});

test('service: concurrent dedupe, one generation', async () => {
  let calls = 0;
  class Counting extends FakeModel {
    async *stream(...args) {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      yield* super.stream(...args);
    }
  }
  app.model = new Counting();
  const fork = await connectKeyword('dedupe');
  const url = `/f/${fork.fork}/1999/deep/page.html`;
  const results = await Promise.all(
    Array.from({ length: 6 }, async () => {
      const res = await handle(req(url), ctx);
      return [res.status, await res.text()];
    }));
  expect(results.map((r) => r[0])).toEqual([200, 200, 200, 200, 200, 200]);
  expect(app.store.forkArtifactCount(fork.fork)).toBe(1);
  expect(calls).toBe(1);
});

test('service: truncated stream retries, canonizes complete only', async () => {
  class TruncateOnce extends FakeModel {
    constructor() { super(); this.calls = 0; }
    async *stream(...args) {
      this.calls++;
      if (this.calls === 1) {
        yield '<html><head><title>half</title></head>'
          + '<body><table><tr><td>cut off mid-row';
        return;
      }
      yield* super.stream(...args);
    }
  }
  const model = new TruncateOnce();
  app.model = model;
  const fork = await connectKeyword('trunc-retry');
  // depth-1 path: leak probability applies; either era, canon is 1
  const url = `/f/${fork.fork}/1999/deep/page.html`;
  const r1 = await handle(req(url), ctx);
  expect(r1.status).toBe(200);
  const b1 = await r1.text();
  expect(b1).toContain('cut off mid-row');
  expect(b1.trimEnd().endsWith('</html>')).toBe(true);
  expect(model.calls).toBe(2);
  expect(app.store.forkArtifactCount(fork.fork)).toBe(1);
  const r2 = await handle(req(url), ctx);
  // leak redirect or canon hit; follow manually if redirected
  let b2;
  if (r2.status === 302) {
    const r3 = await handle(req(r2.headers.get('location')), ctx);
    expect(r3.headers.get('x-aohell-canon')).toBe('hit');
    b2 = await r3.text();
  } else {
    expect(r2.headers.get('x-aohell-canon')).toBe('hit');
    b2 = await r2.text();
  }
  expect(b2).toContain('dreamed by the fake model');
  expect(b2).not.toContain('cut off mid-row');
});

test('service: always truncated canonizes nothing, regenerates', async () => {
  class AlwaysCut extends FakeModel {
    constructor() { super(); this.calls = 0; }
    async *stream() {
      this.calls++;
      yield '<html><head><title>x</title></head><body>half';
    }
  }
  const model = new AlwaysCut();
  app.model = model;
  const fork = await connectKeyword('always-cut');
  const url = `/f/${fork.fork}/1999/page.html`;
  const r1 = await handle(req(url), ctx);
  expect(r1.status).toBe(200);
  await r1.text();
  expect(app.store.forkArtifactCount(fork.fork)).toBe(0);
  const calls = model.calls;
  const r2 = await handle(req(url), ctx);
  expect(r2.status).toBe(200);
  await r2.text();
  expect(model.calls).toBeGreaterThan(calls);
  expect(app.store.forkArtifactCount(fork.fork)).toBe(0);
});

test('service: midstream error + css truncation retry', async () => {
  class CutOnce extends FakeModel {
    constructor() { super(); this.calls = 0; }
    async *stream(...args) {
      this.calls++;
      if (this.calls === 1) {
        yield 'body{background:#000080} #x{color:';
        throw new generate.GenerationError(
          'model stream cut mid-generation: IncompleteRead');
      }
      yield* super.stream(...args);
    }
  }
  app.model = new CutOnce();
  const fork = await connectKeyword('css-cut');
  const url = `/f/${fork.fork}/1999/style.css`;
  const r1 = await handle(req(url), ctx);
  expect(r1.status).toBe(200);
  expect((await r1.text()).trimEnd().endsWith('}')).toBe(true);
  const r2 = await handle(req(url), ctx);
  expect(r2.headers.get('x-aohell-canon')).toBe('hit');
  const b2 = await r2.text();
  expect(b2).toContain('font-family:serif');
  expect(b2).not.toContain('#x{color:');
});

test('service: generation off + caps + streaming progressive', async () => {
  const fork = await connectKeyword('caps');
  app.generationOff = true;
  const off = await handle(req(`/f/${fork.fork}/1999/x.html`), ctx);
  expect(off.status).toBe(503);
  expect(await off.text()).toContain('resting its modem');
  app.generationOff = false;
  app.caps.perDay = 0;
  const capped = await handle(req(`/f/${fork.fork}/1999/y.html`), ctx);
  expect(capped.status).toBe(429);
  await capped.text();

  // progressive: first chunk arrives before model finishes
  class Slow extends FakeModel {
    async *stream() {
      // > link-stream holdback (160) so first bytes flush live
      yield '<html><head><title>s</title></head><body>first '
        + 'x'.repeat(200);
      await new Promise((r) => setTimeout(r, 150));
      yield ' second</body></html>';
    }
  }
  app.caps.perDay = 2000;
  app.model = new Slow();
  const t0 = Date.now();
  const res = await handle(req(`/f/${fork.fork}/1999/slow.html`), ctx);
  const reader = res.body.getReader();
  const first = await reader.read();
  const firstMs = Date.now() - t0;
  expect(new TextDecoder().decode(first.value)).toContain('first');
  expect(firstMs).toBeLessThan(150);
  for (;;) { const { done } = await reader.read(); if (done) break; }
});

test('no process.env in tenant code', () => {
  for (const f of ['eras.js', 'urls.js', 'store.js', 'seed.js',
      'generate.js', 'handler.js', 'rng.js']) {
    const src = fs.readFileSync(
      path.join(import.meta.dir, '..', 'aohell', f), 'utf8');
    expect(src).not.toContain('process.env');
  }
});

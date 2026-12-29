// seed fetching, ssrf guard, source cleaning, link rewriting.
// bun port of seed.py (slice 5). the seed url is user input
// pointed at our server's network position; treat it that way.
// no private ips, no localhost, no metadata endpoints,
// redirect/size/time caps, every redirect hop re-checked.
// named limit, same as python: dns is checked, then fetch
// re-resolves — a rebinding race between check and connect
// exists in both implementations.
import { lookup } from 'node:dns/promises';
import net from 'node:net';

export const MAX_SEED_BYTES = 1500000;
export const SEED_TIMEOUT_MS = 12000;
export const MAX_REDIRECTS = 4;
const USER_AGENT = 'aohell/0.1 (+https://aohell.preview.casuconsulto.click)';

export class SeedError extends Error {}

// python ipaddress is_global, approximated for the ranges that
// matter: private, loopback, link-local (metadata), cgnat,
// documentation, benchmarking, multicast, reserved, unspecified.
export function ipIsGlobal(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 192 && b === 88 && c === 99) return false;
    if (a === 192 && b === 168) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return false;
    if (low.startsWith('::ffff:')) {
      const v4 = low.slice(7);
      if (net.isIPv4(v4)) return ipIsGlobal(v4);
      return false;
    }
    const head = parseInt(low.split(':')[0] || '0', 16);
    if ((head & 0xffc0) === 0xfe80) return false; // fe80::/10
    if ((head & 0xfe00) === 0xfc00) return false; // fc00::/7
    if ((head & 0xff00) === 0xff00) return false; // multicast
    if (low.startsWith('2001:db8:') || low === '2001:db8::') return false;
    if (low.startsWith('64:ff9b:')) return false; // nat64 embedding
    return true;
  }
  return false;
}

async function hostIsPublic(host) {
  if (!host || host.toLowerCase() === 'localhost') return false;
  let infos;
  try { infos = await lookup(host, { all: true }); }
  catch { return false; }
  if (!infos.length) return false;
  return infos.every((info) => ipIsGlobal(info.address));
}

export async function validateSeedUrl(url) {
  url = String(url).trim();
  if (!url.includes('://')) url = 'https://' + url;
  let parsed;
  try { parsed = new URL(url); }
  catch { throw new SeedError('aohell could not reach that address.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new SeedError('aohell can only dial http and https addresses.');
  if (parsed.username || parsed.password)
    throw new SeedError('aohell does not dial addresses with credentials in them.');
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (!ipIsGlobal(host))
      throw new SeedError('that address is not on the public web.');
  } else if (!(await hostIsPublic(host))) {
    throw new SeedError('aohell could not reach that address.');
  }
  return url;
}

// fetch the seed page. returns [finalUrl, htmlText].
// opts.fetch / opts.validate are test seams (python tests never
// fetched live either); defaults are the real guarded path.
export async function fetchSeed(url, opts = {}) {
  const fetchFn = opts.fetch || fetch;
  const validate = opts.validate || validateSeedUrl;
  let current = await validate(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let resp;
    try {
      resp = await fetchFn(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    } catch {
      throw new SeedError('aohell could not reach that address.');
    }
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('location') || '';
      await resp.body?.cancel().catch(() => {});
      if (!loc) throw new SeedError('the seed page redirected nowhere.');
      current = await validate(new URL(loc, current).href);
      continue;
    }
    if (resp.status >= 400) {
      await resp.body?.cancel().catch(() => {});
      throw new SeedError(`the seed page answered ${resp.status}.`);
    }
    const ctype = (resp.headers.get('content-type') || '')
      .split(';')[0].trim().toLowerCase();
    if (ctype !== 'text/html' && ctype !== 'application/xhtml+xml') {
      await resp.body?.cancel().catch(() => {});
      throw new SeedError('the seed address is not a web page.');
    }
    const charset = /charset=([^;]+)/i
      .exec(resp.headers.get('content-type') || '')?.[1]?.trim()
      .replace(/^"|"$/g, '') || 'utf-8';
    const chunks = [];
    let total = 0;
    const reader = resp.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_SEED_BYTES) {
        chunks.push(value.subarray(0, value.length - (total - MAX_SEED_BYTES)));
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    let text;
    try { text = new TextDecoder(charset).decode(raw); }
    catch { text = raw.toString('utf8'); }
    return [current, text];
  }
  throw new SeedError('the seed page redirected too many times.');
}

// ------------------------------------------------------------------
// html tokenizing, close enough to html.parser for cleaner +
// rewriter: start/end/startend tags with attrs, comments, text.
// entity refs stay in text verbatim (python convert_charrefs off
// re-emitted them as-is).
const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'wbr']);
const TAG_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?)*)\s*(\/?)>/g;
const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;

export function* tokenizeHtml(html) {
  let last = 0;
  for (const m of html.matchAll(TAG_RE)) {
    if (m.index > last) yield { type: 'text', data: html.slice(last, m.index) };
    last = m.index + m[0].length;
    if (m[0].startsWith('<!--')) {
      yield { type: 'comment', data: m[0].slice(4, -3) };
    } else if (m[2] === undefined) {
      yield { type: 'decl', data: m[0] };
    } else {
      const tag = m[2].toLowerCase();
      const attrs = [];
      for (const a of (m[3] || '').matchAll(ATTR_RE))
        attrs.push([a[1].toLowerCase(),
          a[2] ?? a[3] ?? a[4] ?? null]);
      if (m[1] === '/') yield { type: 'end', tag };
      else if (m[4] === '/') yield { type: 'startend', tag, attrs };
      else yield { type: 'start', tag, attrs };
    }
  }
  if (last < html.length) yield { type: 'text', data: html.slice(last) };
}

const DROP_BODY = new Set(['script', 'style', 'noscript', 'iframe',
  'object', 'embed', 'form', 'button', 'input', 'select', 'textarea',
  'link', 'base', 'frame', 'frameset']);

// cleaned source for generation context: keeps dom structure,
// text, hrefs, class/id names, inline styles, meta, data
// attributes, alt text, short comments. script/style bodies and
// form controls go; svg becomes a placeholder keeping class/title.
export function cleanSource(html, cap = 6000) {
  const out = [];
  let size = 0, skipDepth = 0, inSvg = 0;
  const emit = (s) => { if (size < cap) { out.push(s); size += s.length; } };
  for (const tok of tokenizeHtml(html)) {
    if (tok.type === 'start' || tok.type === 'startend') {
      const { tag, attrs } = tok;
      if (tag === 'svg') {
        if (inSvg === 0) {
          const keep = Object.fromEntries(
            attrs.filter(([k]) => ['class', 'id', 'title'].includes(k)));
          const attr = Object.entries(keep)
            .filter(([, v]) => v).map(([k, v]) => ` ${k}="${v}"`).join('');
          emit(`<svg${attr}>[svg]</svg>`);
        }
        if (tok.type === 'start') inSvg++;
        continue;
      }
      if (inSvg) continue;
      if (DROP_BODY.has(tag)) {
        if (!VOID.has(tag) && tok.type === 'start') skipDepth++;
        if (tag === 'script') {
          const src = Object.fromEntries(attrs).src;
          emit(src ? `<script src="${src}"></script>` : '<script></script>');
        }
        continue;
      }
      if (skipDepth) continue;
      const keep = [];
      for (const [k, v] of attrs) {
        if (v === null) keep.push(` ${k}`);
        else if (v.startsWith('data:') && v.length > 80)
          keep.push(` ${k}="data:[...]"`);
        else if (k.startsWith('on')) continue;
        else keep.push(` ${k}="${v.slice(0, 300)}"`);
      }
      emit(`<${tag}${keep.join('')}>`);
    } else if (tok.type === 'end') {
      const { tag } = tok;
      if (tag === 'svg') { inSvg = Math.max(0, inSvg - 1); continue; }
      if (inSvg) continue;
      if (DROP_BODY.has(tag)) {
        if (!VOID.has(tag) && skipDepth) skipDepth--;
        continue;
      }
      if (!skipDepth && !VOID.has(tag)) emit(`</${tag}>`);
    } else if (tok.type === 'text') {
      if (!skipDepth && !inSvg) {
        const text = tok.data.replace(/\s+/g, ' ');
        if (text.trim()) emit(text);
      }
    } else if (tok.type === 'comment') {
      if (tok.data.length < 200 && !skipDepth) emit(`<!--${tok.data}-->`);
    }
  }
  return out.join('').slice(0, cap);
}

export function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return '';
  return m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

const STRIP_TAGS = new Set(['script', 'iframe', 'object', 'embed',
  'base', 'frame', 'frameset', 'noscript']);

// rewrite a seed page for serving inside a fork: strips
// scripts/iframes/objects, removes password fields and form
// actions that leave aohell, rewrites same-host links/assets
// into the fork and external links to /_ext/<host>/... paths.
export function rewriteSeed(html, baseUrl, forkPrefix) {
  const host = new URL(baseUrl).hostname || '';
  const out = [];
  let skip = 0;
  const rewriteUrl = (url) => {
    if (!url || url.startsWith('#') || url.startsWith('mailto:')
        || url.startsWith('tel:') || url.startsWith('javascript:')
        || url.startsWith('data:')) return null;
    let p;
    try { p = new URL(url, baseUrl); } catch { return null; }
    if (p.protocol !== 'http:' && p.protocol !== 'https:') return null;
    const path = p.pathname || '/';
    const query = p.search || '';
    if ((p.hostname || '') === host) return `${forkPrefix}${path}${query}`;
    return `${forkPrefix}/_ext/${p.hostname}${path}${query}`;
  };
  for (const tok of tokenizeHtml(html)) {
    if (tok.type === 'start' || tok.type === 'startend') {
      const { tag } = tok;
      let attrs = tok.attrs;
      if (STRIP_TAGS.has(tag)) {
        if (!VOID.has(tag) && tok.type === 'start') skip++;
        continue;
      }
      if (skip) continue;
      const adict = Object.fromEntries(attrs);
      if (tag === 'input' && (adict.type || '').toLowerCase() === 'password')
        continue;
      if (tag === 'form') {
        const action = rewriteUrl(adict.action || baseUrl);
        attrs = attrs.filter(([k]) => k !== 'action');
        if (action) attrs.push(['action', action]);
      }
      const rendered = [];
      for (const [k, v] of attrs) {
        if (k.startsWith('on')) continue;
        let value = v;
        if (['href', 'src', 'poster'].includes(k) && value) {
          const next = rewriteUrl(value);
          if (next === null) {
            if (k === 'href' && value.startsWith('#'))
              rendered.push(` href="${value}"`);
            continue;
          }
          value = next;
        }
        rendered.push(value === null ? ` ${k}`
          : ` ${k}="${value.replace(/"/g, '&quot;')}"`);
      }
      out.push(`<${tag}${rendered.join('')}>`);
    } else if (tok.type === 'end') {
      if (STRIP_TAGS.has(tok.tag)) {
        if (!VOID.has(tok.tag) && skip) skip--;
        continue;
      }
      if (!skip && !VOID.has(tok.tag)) out.push(`</${tok.tag}>`);
    } else if (tok.type === 'text') {
      if (!skip) out.push(tok.data);
    } else if (tok.type === 'comment') {
      if (!skip) out.push(`<!--${tok.data}-->`);
    } else if (tok.type === 'decl') {
      if (!skip) out.push(tok.data);
    }
  }
  return out.join('');
}

const PASSWORD_RE = /<input[^>]*type\s*=\s*["']?password["']?[^>]*>/gi;
const EXTERNAL_FORM_RE = /(<form[^>]*action\s*=\s*["'])https?:\/\/[^"']*(["'])/gi;

// last-line defense on generated html: no credential fields,
// ever, and no form posts leaving aohell.
export function sanitizeGenerated(html) {
  return html.replace(PASSWORD_RE, '').replace(EXTERNAL_FORM_RE, '$1#$2');
}

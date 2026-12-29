// url normalization: artifact identity rules, decided once, tested.
// bun port of urls.py (slice 5): path percent-decoded once,
// duplicate slashes collapsed, dot segments resolved, trailing
// slash stripped except root, default documents folded to their
// directory. query sorted by (name, value); aohell-internal
// params (_a anchor hint) are context, never identity. query
// strings otherwise are identity: ?page=2 is a different place.
const INTERNAL_PARAMS = new Set(['_a']);
const DEFAULT_DOCS = new Set(
  ['index.html', 'index.htm', 'default.htm', 'index.php']);

export function normalizePath(path) {
  let p = path || '/';
  try { p = decodeURIComponent(p); } catch { /* keep raw, py unquote is lenient */ }
  if (!p.startsWith('/')) p = '/' + p;
  const parts = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  if (parts.length && DEFAULT_DOCS.has(parts.at(-1).toLowerCase()))
    parts.pop();
  return '/' + parts.join('/');
}

export function normalizeQuery(query) {
  const pairs = [...new URLSearchParams(query || '')]
    .filter(([k]) => !INTERNAL_PARAMS.has(k));
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1
    : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  // python urlencode: quote_plus — space as +, safe chars differ
  // slightly from URLSearchParams; identity only needs stability
  // within a canon, and existing keys were minted by python, so
  // match quote_plus: unreserved + '_.-~' stay, space -> +.
  const enc = (s) => encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, '+');
  return pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
}

export function artifactKey(fork, era, path, query = '') {
  const p = normalizePath(path);
  const q = normalizeQuery(query);
  return `${fork}|${era}|${p}` + (q ? `?${q}` : '');
}

export function forkUrl(fork, era, path, query = '') {
  const p = normalizePath(path);
  const q = normalizeQuery(query);
  // python quote(p): '/' safe by default
  const url = `/f/${fork}/${era}${encodeURI(p)}`;
  return url + (q ? `?${q}` : '');
}

export function parseForkUrl(path) {
  if (!path.startsWith('/f/')) return null;
  const rest = path.slice(3);
  const i1 = rest.indexOf('/');
  if (i1 <= 0) return null;
  const fork = rest.slice(0, i1);
  const tail = rest.slice(i1 + 1);
  const i2 = tail.indexOf('/');
  const era = i2 === -1 ? tail : tail.slice(0, i2);
  if (!fork || !era) return null;
  const sitePath = i2 === -1 ? '/' : '/' + tail.slice(i2 + 1);
  return [fork, era, sitePath];
}

export function contentTypeFor(path, accept = '') {
  const m = /\.([a-z0-9]+)$/i.exec(path.toLowerCase());
  const ext = m ? '.' + m[1] : '';
  const byExt = {
    '.html': 'text/html', '.htm': 'text/html', '.php': 'text/html',
    '.asp': 'text/html', '.aspx': 'text/html', '.jsp': 'text/html',
    '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.xml': 'application/xml', '.rss': 'application/rss+xml',
    '.txt': 'text/plain', '.md': 'text/plain',
    '.svg': 'image/svg+xml',
    '.png': 'image/svg+xml', '.gif': 'image/svg+xml',
    '.jpg': 'image/svg+xml', '.jpeg': 'image/svg+xml',
    '.ico': 'image/svg+xml', '.webp': 'image/svg+xml',
    '.bmp': 'image/svg+xml',
  };
  if (byExt[ext]) return byExt[ext];
  if (accept.includes('application/json')) return 'application/json';
  if (accept.includes('text/css')) return 'text/css';
  if (accept.includes('javascript')) return 'text/javascript';
  if (accept.includes('image/')) return 'image/svg+xml';
  return 'text/html';
}

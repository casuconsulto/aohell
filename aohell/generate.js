// generation: context assembly, model clients, validation/repair.
// bun port of generate.py (slice 5). the request itself is the
// prompt. context, in weight order: previous/requesting page
// cleaned source, ancestor path with anchor text, seed excerpt,
// era spec, anchor contract. real route is groq streaming chat
// completions; a deterministic fake model backs tests/offline.
// keys come from ctx.vars only — never process env (tenant rule).
import vm from 'node:vm';
import { getEra } from './eras.js';

export const MAX_TOKENS = {
  'text/html': 2600,
  'text/javascript': 1600,
  'text/css': 1200,
  'application/json': 900,
  'application/xml': 1200,
  'application/rss+xml': 1200,
  'text/plain': 900,
  'image/svg+xml': 900,
};

export class GenerationError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function buildPrompt({
  era_id, path, query, content_type, anchor, parent_cleaned,
  parent_title, ancestors, seed_title, seed_excerpt, seed_host,
  keyword, depth, post_fields = null, submissions = null,
}) {
  const era = getEra(era_id);
  const system = 'you are aohell, a dial-up internet service from an alternate '
    + `${era.year}. you generate the exact bytes of one requested web `
    + 'resource inside a hallucinated website. output only the resource '
    + 'bytes: no markdown fences, no explanation, no preamble, no meta '
    + 'commentary about being generated or hallucinated. '
    + `era style: ${era.style}. `
    + `visual direction (follow it concretely): ${era.visual}. `
    + `typography: ${era.typography}. use period casing in the fiction `
    + 'itself — headings, titles, and link text cased the way a real '
    + `${era.year} page cased them, not modern lowercase minimalism. `
    + `technology: ${era.tech}. voice: ${era.voice}. `
    + `never: ${era.anti}. `
    + 'specificity is mandatory: invent concrete facts and commit to '
    + 'them — named people or handles, towns, dates inside the era, '
    + 'prices, counts, file sizes, version numbers — plus one or two '
    + 'oddly specific details nobody would put in a template (a '
    + "maintenance window, a staff member's hobby, a rule about "
    + 'something trivial). generic filler is failure. '
    + 'never include password fields or credential forms. never link to '
    + 'real external sites; same-site links use absolute paths like '
    + '/about/team.html. the page must advance the content, never restate '
    + 'the previous page with a changed heading, and never contradict '
    + 'facts (names, prices, dates) established in the context. the '
    + 'context pages are ground truth for names and facts, not a style '
    + 'template to copy — if the previous page was sparse or plain, '
    + 'this one still gets the full era treatment.';
  const lines = [];
  if (keyword) lines.push(`the user dialed in with the keyword: ${keyword}`);
  if (seed_host)
    lines.push('this hallucinated site grew from the real site '
      + `${seed_host} (seed page title: ${seed_title || '?'})`);
  if (ancestors?.length) {
    const trail = ancestors.map(([t, a, p]) =>
      a ? `${t || p} (clicked: ${a})` : (t || p)).join(' -> ');
    lines.push(`navigation path so far: ${trail}`);
  }
  if (parent_cleaned)
    lines.push('previous/requesting page cleaned source (local ground truth '
      + `for names, tone, classes, link habits):\n${parent_cleaned}`);
  if (seed_excerpt && seed_excerpt !== parent_cleaned)
    lines.push(`seed page excerpt (the anchor):\n${seed_excerpt.slice(0, 1500)}`);
  if (submissions?.length)
    lines.push('existing guestbook/submission entries, newest first:\n'
      + submissions.slice(0, 10).join('\n'));
  if (post_fields && Object.keys(post_fields).length)
    lines.push('the user just submitted this form: '
      + JSON.stringify(post_fields).slice(0, 1500));
  const target = path + (query ? `?${query}` : '');
  const contract = anchor
    ? `the link that promised this resource said: "${anchor}"`
    : 'this resource was requested directly by the browser';
  lines.push(`generate the resource at ${target} with content type `
    + `${content_type}, depth ${depth} from the seed. ${contract}. `
    + 'that promise is a contract: this must be the thing it promised.');
  if (content_type === 'text/html') {
    lines.push('complete html document, dense and lived-in: several screens '
      + 'of real content, not a stub. include a <title> in period '
      + 'casing. style it inline in the document itself (bgcolor / '
      + '<font> / table attributes and a small <style> block as the '
      + 'era allows) so the first paint is already in-fiction; an '
      + 'external stylesheet/script reference is optional and only '
      + 'if the era would, never required for the page to look '
      + 'right. layout and palette follow the era visual direction '
      + 'exactly — a bare white page with one table is wrong. '
      + 'include navigation links to plausible sibling/child pages '
      + 'of this site (absolute paths, period link text), a link '
      + 'back toward the home page, and era furniture that fits '
      + `THIS site specifically, chosen from: ${era.furniture}. `
      + 'vary the furniture — do not put a guestbook and counter on '
      + 'every page; a corporate sign-in page and a fan page wear '
      + 'different clothes. include a footer with period copyright '
      + `year (${era.year}), a 'last updated' date inside the era, `
      + "and a contact email address on this site's domain where "
      + 'plausible. fill lists and tables with many specific '
      + 'entries, not three placeholders.');
  } else if (content_type === 'text/javascript') {
    lines.push("javascript that works against the requesting page's dom ids "
      + 'and classes. it may fetch same-site /api/... paths. no '
      + 'external requests, no eval of remote code, no credential '
      + 'handling. must parse cleanly.');
  } else if (content_type === 'application/json') {
    lines.push('valid json only, schema matching what the requesting '
      + 'script would expect to read.');
  } else if (content_type === 'image/svg+xml') {
    lines.push('a complete standalone svg image, era-appropriate, '
      + 'viewBox set, no external references, no scripts.');
  } else if (content_type === 'application/xml'
      || content_type === 'application/rss+xml') {
    lines.push('valid xml. if this is a sitemap, invent the url '
      + 'universe of this site as absolute paths.');
  }
  void parent_title;
  return [system, lines.join('\n\n')];
}

// ------------------------------------------------------------------
// model clients: async iterator of text chunks
export class GroqModel {
  constructor(apiKey, model, opts = {}) {
    this.name = 'groq';
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = opts.fetch || fetch;
    this.sleep = opts.sleep || sleep;
    this.timeoutMs = opts.timeoutMs ?? 90000;
  }

  async *stream(system, user, maxTokens) {
    const body = JSON.stringify({
      model: this.model, stream: true,
      max_tokens: maxTokens, temperature: 0.9,
      messages: [{ role: 'system', content: system },
        { role: 'user', content: user }],
    });
    let resp = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      try {
        resp = await this.fetch(
          'https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST', body, signal: ctl.signal,
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              'Content-Type': 'application/json',
              'User-Agent': 'Mozilla/5.0 (aohell)',
            },
          });
      } catch (e) {
        clearTimeout(timer);
        throw new GenerationError(`model unreachable: ${e.name}`);
      }
      clearTimeout(timer);
      if (resp.ok) break;
      const code = resp.status;
      await resp.body?.cancel().catch(() => {});
      if ([429, 500, 502, 503].includes(code) && attempt < 3) {
        await this.sleep([3000, 8000, 20000][attempt]);
        continue;
      }
      throw new GenerationError(`model http ${code}`);
    }
    // stream integrity: complete only if terminal [DONE] arrives
    // and finish_reason is not "length". mid-stream errors raise,
    // so the caller never canonizes a truncation as final.
    let sawDone = false;
    let finishReason = null;
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        let timer = null;
        const read = reader.read();
        const { done, value } = await Promise.race([read,
          new Promise((_, rej) => {
            timer = setTimeout(
              () => rej(new GenerationError('model stream inactivity timeout')),
              this.timeoutMs);
          })]).finally(() => clearTimeout(timer));
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const raw = buf.slice(0, nl).replace(/\r$/, '');
          buf = buf.slice(nl + 1);
          if (!raw.startsWith('data:')) continue;
          const payload = raw.slice(5).trim();
          if (payload === '[DONE]') { sawDone = true; break; }
          let choice;
          try { choice = JSON.parse(payload).choices[0]; }
          catch { continue; }
          if (choice.finish_reason) finishReason = choice.finish_reason;
          const text = choice.delta?.content || '';
          if (text) yield text;
        }
        if (sawDone) break;
      }
    } catch (e) {
      if (e instanceof GenerationError) throw e;
      throw new GenerationError(
        `model stream cut mid-generation: ${e.name}`);
    } finally {
      reader.cancel().catch(() => {});
    }
    if (finishReason === 'length')
      throw new GenerationError('model stream truncated: finish_reason=length');
    if (!sawDone)
      throw new GenerationError('model stream ended without terminal marker');
  }
}

export class FakeModel {
  constructor() { this.name = 'fake'; this.model = 'fake-1'; }

  async *stream(system, user, maxTokens) {
    void system; void maxTokens;
    let target = 'page';
    const m = /generate the resource at (\S+)/.exec(user);
    if (m) target = m[1];
    let ctype = 'text/html';
    const cm = /content type ([\w/+.-]+)/.exec(user);
    if (cm) ctype = cm[1];
    let body;
    if (ctype === 'application/json') {
      body = JSON.stringify({ aohell: true, path: target,
        items: [{ name: 'fake entry' }] });
    } else if (ctype === 'text/javascript') {
      body = '// aohell fake script for ' + target + '\n'
        + "document.addEventListener('DOMContentLoaded',"
        + "function(){var el=document.getElementById('counter');"
        + "if(el){el.textContent='000042';}});\n";
    } else if (ctype === 'text/css') {
      body = 'body{background:#000080;color:#ffff00;font-family:serif}\n';
    } else if (ctype === 'image/svg+xml') {
      body = '<svg xmlns="http://www.w3.org/2000/svg" '
        + 'viewBox="0 0 100 40"><rect width="100" height="40" '
        + 'fill="#000080"/><text x="50" y="25" fill="#ffff00" '
        + 'text-anchor="middle">aohell</text></svg>';
    } else if (ctype.includes('xml')) {
      body = '<?xml version="1.0"?><urlset>'
        + '<url><loc>/</loc></url>'
        + '<url><loc>/zones/</loc></url></urlset>';
    } else if (ctype === 'text/plain') {
      body = 'aohell fake text resource: ' + target + '\n';
    } else {
      body = '<html><head><title>aohell fake: ' + target
        + '</title></head><body bgcolor="#000080" '
        + 'text="#ffff00"><h1>welcome to ' + target + '</h1>'
        + '<p>this page was dreamed by the fake model.</p>'
        + '<p id="counter">000000</p>'
        + '<a href="/zones/">zones</a> '
        + '<a href="/guestbook.html">sign the guestbook</a>'
        + '</body></html>';
    }
    for (let i = 0; i < body.length; i += 48)
      yield body.slice(i, i + 48);
  }
}

export function modelFromVars(vars) {
  if (vars.AOHELL_FAKE_MODEL === '1') return new FakeModel();
  const key = vars.GROQ_API_KEY || vars.AOHELL_GROQ_KEY;
  if (!key) throw new GenerationError('no model key configured');
  return new GroqModel(key, vars.AOHELL_MODEL || 'openai/gpt-oss-20b');
}

// ------------------------------------------------------------------
// validation / repair
export function stripFences(text) {
  return text.replace(/^```[\w-]*\n|```\s*$/gm, '').trim() + '\n';
}

export function incompleteReason(contentType, text) {
  const stripped = text.trimEnd();
  if (!stripped.trim()) return 'empty output';
  const low = stripped.toLowerCase();
  if (contentType === 'text/html') {
    if (!low.endsWith('</html>'))
      return 'html missing closing </html> (cut mid-page)';
  } else if (contentType === 'text/css') {
    let depth = 0;
    for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (depth > 0) return 'css missing closing braces (cut mid-rule)';
    if (text.includes('/*') && !text.split('/*').at(-1).includes('*/'))
      return 'css unterminated comment (cut mid-rule)';
  } else if (['application/xml', 'application/rss+xml',
      'image/svg+xml'].includes(contentType)) {
    const root = /<([\w:.-]+)[\s>]/.exec(
      stripped.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, ''));
    if (!root || !(low.endsWith(`</${root[1].toLowerCase()}>`)
        || stripped.endsWith('/>')))
      return 'xml missing closing root tag (cut mid-document)';
  }
  return null;
}

// deterministic close for a truncated artifact being *served*.
// canon only ever stores a complete generation, never this repair.
export function repairClose(contentType, text) {
  if (contentType === 'text/html'
      && !text.trimEnd().toLowerCase().endsWith('</html>')) {
    let suffix = '';
    if (!text.toLowerCase().includes('</body>')) suffix += '</body>';
    return text + suffix + '</html>\n';
  }
  if (contentType === 'text/css') {
    const depth = (text.match(/\{/g) || []).length
      - (text.match(/\}/g) || []).length;
    if (depth > 0) return text + '\n' + '}'.repeat(depth) + '\n';
  }
  return text;
}

export function validate(contentType, text) {
  if (!text.trim()) return 'empty output';
  if (contentType === 'application/json') {
    try { JSON.parse(text); }
    catch (e) { return `invalid json: ${e.message}`; }
  } else if (contentType === 'text/javascript') {
    // python shelled to node --check; vm.Script is the same parse
    try { new vm.Script(text); }
    catch (e) {
      return 'javascript syntax error: '
        + String(e.message).split('\n').at(-1).slice(0, 300);
    }
  } else if (contentType === 'image/svg+xml') {
    if (!text.includes('<svg')) return 'not an svg document';
    if (text.toLowerCase().includes('<script'))
      return 'svg must not contain scripts';
  } else if (contentType === 'text/html') {
    if (!text.includes('<')) return 'not html';
  }
  return incompleteReason(contentType, text);
}

async function collect(iter) {
  let out = '';
  for await (const chunk of iter) out += chunk;
  return out;
}

// generate fully, validate, repair up to maxRepairs times. used
// for js/json/svg. still invalid after repairs raises: a
// truncation never canonizes, the next visit regenerates.
export async function generateBuffered(model, system, user,
    contentType, maxRepairs = 2) {
  const maxTokens = MAX_TOKENS[contentType] ?? 1200;
  let text = stripFences(await collect(model.stream(system, user, maxTokens)));
  let repairs = 0;
  let error = validate(contentType, text);
  while (error && repairs < maxRepairs) {
    repairs++;
    const repairUser = user + `\n\nyour previous attempt was invalid: `
      + `${error}\nprevious attempt:\n${text.slice(0, 4000)}\n`
      + 'output the corrected resource only.';
    const candidate = stripFences(
      await collect(model.stream(system, repairUser, maxTokens)));
    if (validate(contentType, candidate) === null)
      return [candidate, repairs];
    text = candidate;
    error = validate(contentType, candidate);
  }
  if (error)
    throw new GenerationError(
      `generation incomplete after ${repairs} repairs: ${error}`);
  return [text, repairs];
}

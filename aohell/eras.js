// era registry: declarative definitions of aohell's eras.
// bun port of eras.py (one-process bun estate slice 5): same data,
// same leak math. an era is a bundle — shell chrome, generation
// style, allowed technology, asset types, baud range, sound
// palette, corporate voice. slice 0+1 ships 1997 / 1999 / 2003;
// the rest of the ladder is declared locked.
export const ERAS = [
 {
  "id": "1994",
  "year": 1994,
  "label": "1994 — documents",
  "unlocked": false,
  "style": "grey background, blue underlined links, inline images, everything is a document with headings and horizontal rules",
  "tech": "html 2.0 only. no tables for layout, no css, no javascript",
  "voice": "academic, terse",
  "baud": [14400, 28800],
  "chrome": "era-1994",
  "visual": "default grey (#c0c0c0) page, black Times text, blue unvisited / purple visited links, sparse document flow, small inline images with alt text, horizontal rules",
  "typography": "Times New Roman default, Title Case headings, no font tags yet",
  "furniture": "document headings, lists of links, author email footer, 'last modified' line",
  "anti": "no tables for layout, no css, no color backgrounds, no marketing voice, no emoji"
 },
 {
  "id": "1997",
  "year": 1997,
  "label": "1997 — guestbooks",
  "unlocked": true,
  "style": "frames-era amateur web: tiled starfield or textured backgrounds, animated gif dividers, hit counters, webrings, guestbooks, under-construction signs, visitor counters, midi autoplay references, earnest personal pages with handles, rainbow horizontal rules, centered table layouts",
  "tech": "html 3.2/4.0 tables and <font> tags, bgcolor attributes, tiny inline javascript rollovers at most. no flexbox, no grid, no css frameworks, no rounded corners",
  "voice": "earnest amateur, exclamation points, sign my guestbook",
  "baud": [14400, 28800, 56000],
  "chrome": "era-1997",
  "visual": "loud personal-page palette: black or navy starfield / tiled texture background (bgcolor + repeating pattern feel), neon text (lime, cyan, magenta, yellow), centered 640px table column, rainbow rules, animated-gif divider bars, beveled table borders, dense cluttered layout, badges and award ribbons, under-construction signs",
  "typography": "Comic Sans MS / Arial / Times mixed freely via <font> tags, Title Case And Random Capitalization, ~*~decorated~*~ headings, exclamation points, handles like xX_ShadowFox_Xx",
  "furniture": "hit counter (000042), guestbook, webring nav (prev/random/next), email-me link, midi mention, awards, 'best viewed at 800x600', last updated date",
  "anti": "no clean white minimalism, no rounded cards, no hero sections, no sans-serif corporate voice, no emoji, no flex/grid, no modern marketing copy"
 },
 {
  "id": "1999",
  "year": 1999,
  "label": "1999 — aohell",
  "unlocked": true,
  "style": "corporate portal web: channels and keywords, directory pages, zone navigation, cheerful sanitized corporate layer with a weird underbelly leaking through, table layouts with beveled buttons, search boxes, buddy lists, welcome screens",
  "tech": "html 4.0 tables, early css for fonts and colors, small inline javascript. no flexbox, no grid, no modern frameworks",
  "voice": "cheerful 1999 service provider that does not acknowledge anything is wrong",
  "baud": [28800, 56000, 128000],
  "chrome": "era-1999",
  "visual": "portal palette: deep navy (#000080) and teal header bands, silver/grey (#c0c0c0) beveled chrome, pale yellow (#ffffcc) content cells, red/yellow accent bursts, dense three-column table layout (nav rail, content, promo rail), channel tabs, keyword boxes, small dense link lists everywhere, beveled buttons, ticker/news strip; never a bare white page",
  "typography": "Verdana/Geneva 10-11px body, Arial Black or Verdana bold Title Case headings, ALL-CAPS channel labels (SPORTS, MONEY, ZONES), keyword: GO WORDS callouts, copyright 1999 footer",
  "furniture": "channel/zone nav, keyword search box, buddy-list promo, member counts, 'you've got mail' style notices, stock ticker, weather box, poll of the day, member spotlight with a name and town",
  "anti": "no clean white minimalism, no rounded cards, no hero sections, no generous whitespace, no emoji, no flex/grid, no modern marketing voice ('seamless', 'empower', 'journey'), no lorem ipsum"
 },
 {
  "id": "2003",
  "year": 2003,
  "label": "2003 — broadband",
  "unlocked": true,
  "style": "early broadband web: forums with avatars and signatures, blogs with sidebars and blogrolls, phpbb-style boards, flash intro references, popups, download pages with mirrors, guestbook replaced by comments",
  "tech": "xhtml-ish tables and css floats, javascript for menus and popups, iframes. no flexbox, no grid, no responsive design",
  "voice": "forum casual, signatures, lol, edit: fixed typo",
  "baud": [56000, 128000, 1500000],
  "chrome": "era-2003",
  "visual": "phpbb/blog palette: steel blue (#006699) and light grey-blue (#dee3e7) table rows alternating, white content cells with thin borders, sidebar blogroll, avatar blocks, dense thread tables with post counts and last-post columns, download mirror tables",
  "typography": "Verdana 11px, lowercase forum handles, signatures with quotes and rig specs, 'edit:' notes, timestamps like 'Posted: Tue Dec 09, 2003 4:12 pm', Title Case board names",
  "furniture": "thread lists, memberlist, who's online box, blogroll, archive by month, download mirrors with file sizes, popup/download counters",
  "anti": "no rounded cards, no hero sections, no emoji (emoticon text like :) is fine), no flex/grid, no responsive design, no modern marketing voice"
 },
 {
  "id": "2007",
  "year": 2007,
  "label": "2007 — web 2.0",
  "unlocked": false,
  "style": "rounded corners, gradients, ajax, rss, social profiles, beta badges",
  "tech": "css floats, jquery-era javascript",
  "voice": "startup cheerful",
  "baud": [128000, 1500000],
  "chrome": "era-2007",
  "visual": "glossy gradients, rounded tabs, beta badges, two-column blog layout",
  "typography": "Lucida Grande/Arial, lowercase logo type",
  "furniture": "rss icons, tag clouds, friend lists",
  "anti": "no flat design, no emoji"
 },
 {
  "id": "2013",
  "year": 2013,
  "label": "2013 — flat",
  "unlocked": false,
  "style": "flat design, responsive, app-like, infinite scroll, cookie banners",
  "tech": "html5, css3, frameworks",
  "voice": "product-manager neutral",
  "baud": [1500000],
  "chrome": "era-2013",
  "visual": "flat color blocks, big type, card grids",
  "typography": "Helvetica Neue light, sentence case",
  "furniture": "cookie banner, app badges",
  "anti": "no skeuomorphism"
 },
 {
  "id": "2026",
  "year": 2026,
  "label": "2026 — modern",
  "unlocked": false,
  "style": "dark mode, chat widgets, ai slop, everything is a subscription",
  "tech": "modern frameworks, hydration",
  "voice": "growth-optimized",
  "baud": [1500000],
  "chrome": "era-2026",
  "visual": "dark mode, chat widget, paywalls",
  "typography": "Inter-like sans, sentence case",
  "furniture": "subscription prompts, ai chat bubble",
  "anti": "nothing; this era is the cautionary tale"
 },
 {
  "id": "beyond",
  "year": 2035,
  "label": "beyond — ???",
  "unlocked": false,
  "style": "agent-native pages, spatial interfaces, the future plausibly",
  "tech": "unknown",
  "voice": "unknown",
  "baud": [1500000],
  "chrome": "era-beyond",
  "visual": "unsettling, sparse, agent-addressed",
  "typography": "unknown",
  "furniture": "unknown",
  "anti": "unknown"
 }
];
export const ERA_SPEC_VERSION = 2;
export const HOME_ERA = '1999';
const BY_ID = new Map(ERAS.map((e) => [e.id, e]));
const LADDER = ERAS.filter((e) => e.unlocked).map((e) => e.id);

export function getEra(eraId) {
  const era = BY_ID.get(eraId);
  if (!era) throw new Error(`unknown era ${eraId}`);
  return era;
}
export function isUnlocked(eraId) { return LADDER.includes(eraId); }
export function adjacent(eraId) {
  const i = LADDER.indexOf(eraId);
  return [i > 0 ? LADDER[i - 1] : null,
    i >= 0 && i + 1 < LADDER.length ? LADDER[i + 1] : null];
}
export function leakProbability(depth) {
  if (depth < 1) return 0;
  return Math.min(0.08 + 0.04 * depth, 0.35);
}
// rng: () => [0,1). direction asymmetric per oz: mostly older eras
// leaking into newer ones. adjacent only, never a jump.
export function decideLeak(eraId, depth, rng, olderWeight = 0.85) {
  if (rng() >= leakProbability(depth)) return null;
  const [older, newer] = adjacent(eraId);
  if (older && newer) return rng() < olderWeight ? older : newer;
  const only = older || newer;
  if (only && rng() < 1 - olderWeight) return only;
  return null;
}

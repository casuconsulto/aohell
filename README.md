# aohell

a dial-up browser for a web that does not exist: hallucination as a
service. give it a url and the first page is real; every request after
that — pages, scripts, stylesheets, api responses, sitemaps, favicons,
whatever gets asked for — is invented by a language model, stored, and
served identically forever after. the site grows by being browsed.
nobody writes it; it accretes. inspired by Hypnospace Outlaw.

live at https://aohell.casuconsulto.click (preview build at
https://aohell.preview.casuconsulto.click).

## what it does

- fetches a real seed page (with an ssrf guard, so the seed fetch can't
  be pointed at internal addresses), cleans it, and rewrites its links
  into the hallucinated copy.
- generates everything beyond the seed on demand: html, js, css, json,
  xml, txt, and svg, streamed progressively where the type allows.
  js/json/svg are validated and repaired before serving, so a syntax
  error doesn't get stored.
- "canon" is the stored copy: once an artifact is generated for a given
  fork (one visitor's copy of a site), era, and path, revisits get the
  same bytes back. only complete generations become canon — a stream
  that cuts off mid-page is retried, and if the retry also fails,
  nothing is stored and the next visit regenerates.
- three eras are live — 1997, 1999, and 2003 — each with its own visual
  style, allowed technology, page furniture, and modem speed. older
  eras mostly leak into newer ones; the future only rarely splinters
  through. the rest of the era ladder (1994 and later years) is declared
  in code but locked.
- a dial-up shell around the hallucinated web: synthesized modem
  handshake on connect, baud-rate throttling while pages load, and the
  hallucinated pages sandboxed in an iframe. slow is the texture.
- cost and abuse caps, all env-configurable: generations per ip per
  hour (`AOHELL_GEN_PER_IP_HOUR`, default 120), per day globally
  (`AOHELL_GEN_PER_DAY`, default 2000), and artifacts per fork
  (`AOHELL_ARTIFACTS_PER_FORK`, default 500).

## how it works

python standard library only: a threaded http server with a sqlite
artifact store. generation calls a streaming chat-completions model
(Groq by default, `openai/gpt-oss-20b`; `AOHELL_MODEL` overrides).
production and preview are separate service instances (ports 8078
and 8079) with separate databases, so preview experiments never
pollute the production canon. the canonical hostname (the main
public address) is served by a shell on the box that proxies to
whichever instance the project's prod/preview switch currently
selects (preview is the staging build, prod is the public one),
preserving method, body, and streaming; visitors can override with
`?env=preview|prod|clear`. (`middleware.js` and `vercel.json` in
this repo are the retired pre-box routing artifacts, kept for
reference; nothing deploys them.)

details, including the routing shape and completion-integrity rules:
[docs/architecture.md](docs/architecture.md). the original design
spec: [SPEC.md](SPEC.md).

bun module: a
javascript port lives beside the python package
(`aohell/handler.js` + `eras/urls/store/seed/generate/rng.js`),
native handler `(req, ctx)`, config from `ctx.vars` only, same
sqlite canon schema (canon minted by either side serves from
both), era-leak rng byte-compatible with python's
`random.Random(key)`. declared isolation `worker` in
deploy-budget `router/modules/aohell/manifest.js` — long
generation streams, baud throttle, and per-env state
(dedupe/caps/semaphore/canon) run in a worker thread off the
router loop; process isolation would pay a second bun base
against the 15mb cap. not deployed/flipped by the slice; the
python tenant is the rollback until the flip proves. parity
tests: `bun test tests/aohell-js.test.mjs`.

## structure

- `aohell/service.py` — http routes, streaming, link rewriting, caps
- `aohell/generate.py` — prompt/context assembly and the model client
  (plus a deterministic fake model for tests and offline work)
- `aohell/seed.py` — guarded seed fetch, cleaning, sanitizing
- `aohell/eras.py` — the era registry (style, tech, baud, sound)
- `aohell/urls.py` — artifact identity: fork + era + normalized path
- `aohell/store.py` — sqlite canon store
- `aohell/static/` — the dial-up shell and bridge page (real code; the
  web inside the iframe is the hallucinated part)
- `middleware.js`, `vercel.json` — retired canonical-routing
  artifacts from before the box shell (reference only)
- `aohell.service`, `aohell-preview.service` — systemd units
- `samples/` — prompt comparison samples
- `aohell/*.js` — bun module port (handler/eras/urls/store/seed/generate/rng)
- `tests/` — python, node, and bun (`aohell-js.test.mjs`) test suites

## run it

prerequisites: python 3. no third-party packages.

```sh
AOHELL_FAKE_MODEL=1 python3 -m aohell.run   # offline, deterministic fake model
```

that listens on `127.0.0.1:8078` (`AOHELL_PORT` to change) with the
canon database at `data/aohell.db` (`AOHELL_DB` to change). for real
generation, set `GROQ_API_KEY` in the environment instead of the fake
model flag. `AOHELL_GENERATION=off` is a kill switch that stops new
generation while still serving canon.

tests:

```sh
python3 -m unittest discover -s tests
bun test tests/aohell-js.test.mjs
node tests/shell_check.mjs
node tests/middleware_check.mjs
```

## scope

what's live: seed fetch, catch-all generation, the three unlocked
eras (1997/1999/2003; the rest of the ladder is declared in
`aohell/eras.py` and locked), and the dial-up shell. image
requests generate svg — there is no binary-asset generation. the
"known seams" section of [docs/architecture.md](docs/architecture.md)
records the edges of the current build.

history: [docs/history.md](docs/history.md)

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
- cost and abuse caps: generations per ip per hour, per day globally,
  and artifacts per fork (all configurable, see below).

## how it works

python standard library only: a threaded http server with a sqlite
artifact store. generation calls a streaming chat-completions model
(Groq by default, `openai/gpt-oss-20b`; `AOHELL_MODEL` overrides).
production and preview are separate service instances with separate
databases, so preview experiments never pollute the production canon.
a small middleware layer routes the canonical hostname (the main public address) to whichever
instance the project's prod/preview switch currently selects (preview
is the staging build, prod is the public one); visitors can override
with `?env=preview|prod|clear`.

details, including the routing shape and completion-integrity rules:
[docs/architecture.md](docs/architecture.md). the original design spec
(much of it not built yet): [SPEC.md](SPEC.md).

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
- `middleware.js` — prod/preview routing for the canonical hostname
- `aohell.service`, `aohell-preview.service` — systemd units
- `samples/` — prompt comparison samples
- `tests/` — python and node test suites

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
node tests/shell_check.mjs
node tests/middleware_check.mjs
```

## status

the first slice is built and live: seed fetch, catch-all generation,
the three eras, and the dial-up shell. not yet built: binary assets
(image requests currently generate svg), the full era ladder,
prefetching, and the gamification tables that exist in the schema but
are unused. see the "known seams" section of
[docs/architecture.md](docs/architecture.md).

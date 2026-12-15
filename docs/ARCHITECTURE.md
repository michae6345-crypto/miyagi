# Architecture

A map of miyagi for new people and new agents: the parts, how they talk, where state lives and who owns what.
It links to the detailed docs and doesn't repeat them. How changes land is in [WORKFLOW.md](WORKFLOW.md).

## The parts

miyagi is a macOS overlay tutor. You pick a lesson, and miyagi watches your screen and the apps you work in, checks
each step, and coaches you from a pill in the notch.

| Part | Where | What it is | Read first |
|---|---|---|---|
| App | `app/` | Electron + React. The overlay (pill, cards, spotlight), the launcher and the app windows. Starts the engine. | [app/README.md](../app/README.md), [app/CLAUDE.md](../app/CLAUDE.md) |
| Engine | `server/` | Python, FastAPI. Builds lessons, reads the screen and the apps, runs the checks, coaches. Ships inside the app. | [engine-internal.md](../shared/contracts/engine-internal.md) |
| Contract | `shared/contracts/` | The app-engine protocol: `events.ts` and its Python mirror `events.py`. | the header of [events.ts](../shared/contracts/events.ts) |
| Cloud | `cloud/` on `claude/eng-proxy` | miyagi-cloud on Render: the AI key proxy, install tokens, caps, sign-in link, social. | `cloud/README.md` and `cloud/DEPLOY.md` on that branch |
| VS Code companion | `vscode-ext/` | A small extension that tells the engine exactly what VS Code has open. | [vscode-ext/README.md](../vscode-ext/README.md) |
| Blender bridge | `blender-addon/` | An add-on that tells the engine the live Blender scene. A typed ("Just teach me") lesson for a GUI app like Blender builds with scene checks, no code steps. | [blender-addon/README.md](../blender-addon/README.md) |
| `tut` CLI | `cli/` | `tut run <cmd>`: runs a training command and streams its metrics to the engine. | [cli/README.md](../cli/README.md) |
| Web pages | `web/` | Privacy, terms and the download page text. | |
| Evals, demo | `evals/`, `demo/` | Replay evals of scripted learners; cached demo lessons. | |

`main` holds everything except the cloud. The cloud lives on its own branches (see WORKFLOW.md, "Cloud").

## How the parts talk

```
                         miyagi-cloud (Render)  ── Anthropic / Gemini APIs (our keys)
                            ▲            ▲
       /v1/install, /link,  │            │  /v1/anthropic, /v1/gemini
       /session, /social    │            │  (install token, never a provider key)
                            │            │
  ┌─────────── App (Electron) ──────┐   ┌┴──────────── Engine (Python) ───────────────┐
  │ overlay, launcher, windows      │◀─▶│ ws://127.0.0.1:8787  (events.ts / events.py)│
  │ starts the engine (localEngine) │   │ POST /ingest ◀── tut run (cli/)              │
  └─────────────────────────────────┘   │ HTTP clients ──▶ VS Code companion :8791-8799│
                                        │              ──▶ Blender bridge   :8801-8809 │
                                        │ screen: ScreenCaptureKit + Apple Vision OCR  │
                                        │ files, Jupyter API, shell hook, Docker socket│
                                        └──────────────────────────────────────────────┘
```

- **App to engine.** One WebSocket on `127.0.0.1:8787`. Every message is `{type, payload}`, both ways. The app starts
  the engine bundled inside it, or uses one already running on 8787 (dev mode). [SHIP.md, "Which engine"](../app/SHIP.md).
- **Engine to cloud.** Every model call goes through miyagi-cloud. Nobody brings their own key. The app mints an
  anonymous install token (`POST /v1/install`, kept in `install.bin` with safeStorage) and hands it to the engine in
  `config.keys`. The engine calls `<cloud>/v1/anthropic` and `<cloud>/v1/gemini` with it. The host allowlist is in
  `server/config.py`, and the token flow in `app/src/main/features/cloud.ts`.
- **App to cloud.** Sign-in (Supabase, `features/auth.ts`) linked to the install (`/v1/link`), sessions, the funnel,
  social and account delete. [docs/SOCIAL.md](SOCIAL.md), [docs/BETA-FUNNEL.md](BETA-FUNNEL.md).
- **Engine to the learner's apps.** The VS Code companion and the Blender bridge serve HTTP on 127.0.0.1 only. The
  engine's clients (`server/workspace/vscode_ext.py`, `blender_ext.py`) return `None` when nothing answers, and the
  engine falls back to the screen. The companion also posts events back to the engine (`/vscode/event`). Other apps
  are read from saved files, local APIs or the screen. [docs/INTEGRATIONS.md](INTEGRATIONS.md) has the depth of each.
- **App to GitHub Releases.** The update check reads the `mac` release on `adrian-erlikhman/miyagi` and offers a
  newer version. A notarized copy can install it itself (`app/src/main/features/updates.ts`).

## The contract

`shared/contracts/events.ts` is the source of truth for the WebSocket. `events.py` mirrors it for the engine.
- Add fields freely. Never rename or remove one without a `contract:` PR and a heads-up to everyone.
- CI checks both files list the same events, and that every event, card kind and action has a handler or a label in
  `app/src` (`ci.yml` job `contract`, `scripts/check_contract.py`).
- Other contracts in the same folder: the step graph (`step-graph.schema.json`), checks (`check.schema.json`), the
  metric lines `tut` parses (`metric-protocol.md`), and specs for bigger features (`UI-V4.md`, `ANY-LINK.md`).

## Where state lives

| What | Where | Owner |
|---|---|---|
| App settings, install token, update staging | `~/Library/Application Support/miyagi/` (`prefs.json`, `install.bin`, `engine.json`, `updates/`) | app |
| The engine the app installed | `~/miyagi/engine/` (`src/`, `venv/`, `logs/engine.log`, `run/app-engine.json`) | app installs, engine runs |
| Lesson state, activity | `~/miyagi/state/` | engine |
| The learner's lesson work | `~/miyagi/lessons/<lesson>/` (the folder checks read) | learner |
| Engine tokens, connections, shell hook | `~/.miyagi/` | engine |
| Tokens, usage, caps, lesson cache, social | SQLite on the Render disk (`/var/data/`, `DB_PATH`) | cloud |
| Accounts | Supabase Auth | cloud (verifies), app (signs in) |
| Shipped builds | `mac` release on `adrian-erlikhman/miyagi`; `ship/<version>` tags; saved DMGs in `~/miyagi/app-backups.noindex/dmg/` on Michael's Mac | Michael |

Nothing about a learner goes to GitHub. Screenshots are read on the Mac. What goes to the cloud is in
[web/privacy.md](../web/privacy.md).

## Who owns what

[`.github/CODEOWNERS`](../.github/CODEOWNERS) says the same thing as this table, path by path. Owners review. Michael
merges everything.

| Area | Owner |
|---|---|
| App UI: `app/src/renderer/`, `app/brand/`, `app/mock/`, `app/agents/`, the screenshot baselines | Adrian (adrian-erlikhman) |
| App plumbing: `app/src/main/`, `app/src/preload/`, `app/src/common/`, `app/scripts/` (build, sign, ship), dependencies | Michael (michae6345-crypto) |
| Engine `server/`, contracts `shared/`, `cli/`, `evals/`, `demo/` | Michael |
| Integrations: `vscode-ext/`, `blender-addon/` | Michael |
| Cloud (`claude/eng-proxy*` branches, Render) | Michael |
| CI `.github/`, `tools/`, `scripts/`, the docs in `docs/` | Michael |

Rules inside `app/` (one feature per folder, core files you must not edit, brand rules) are in
[app/CLAUDE.md](../app/CLAUDE.md). Core changes go in your brief as a Core request.

## Tests and checks

| Suite | Command | Runs in CI |
|---|---|---|
| App unit tests | `cd app && npm run typecheck && node --import tsx --import ./test/setup.mjs --test --test-force-exit test/*.test.ts` | every PR (`ci.yml` `app`) |
| Engine | `env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY python -m pytest server -q` | every PR (`ci.yml` `server`) |
| Cloud | `cd cloud && python -m pytest tests -q` | PRs touching `cloud/` (`engine-ci` here, `cloud-ci` on the cloud branches) |
| App e2e and screenshots | `app/e2e/` (Playwright: the real Electron app, and screenshots of the browser stage) | nightly on macOS, or the `run-ui-tests` label |

`tools/test-pr.sh <PR>` runs the app, engine and vscode-ext suites on your PR merged onto the latest `main`. CI
details and the minute budget are in [.github/CI.md](../.github/CI.md). Everything is offline: no test calls a paid
API, and CI points every request at a dead proxy.

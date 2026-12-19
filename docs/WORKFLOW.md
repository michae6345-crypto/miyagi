# Workflow

How a change gets from an idea to a user's Mac. The short rules are in the root [CLAUDE.md](../CLAUDE.md). This page
explains them. The map of the system is [ARCHITECTURE.md](ARCHITECTURE.md).

## Branches

- Branch off the latest `origin/main`. One feature, one branch, one PR.
- Names:
  - `adrian/<feature>`: Adrian and his Claude sessions.
  - `michael/app-<feature>`: Michael's app work. `michael/<topic>` for anything else (`michael/dev-process`).
  - `claude/eng-<name>`: a Claude lane on the engine or the cloud (`claude/eng-proxy-ratelimit`).
- Never push to `main`. Never push to `claude/eng-proxy`: every push there deploys the production cloud.

## Pull requests

- One feature per PR. Aim for under 400 hand-written lines; tests, screenshots and lockfiles don't count.
- Bigger work goes in a stack: the second PR is based on the first, and each one is reviewed on its own.
- Open it as a draft while you work. Mark it ready when `tools/test-pr.sh` passes.
- Fill in the template ([.github/pull_request_template.md](../.github/pull_request_template.md)): what changed, how
  you tested it, the test-pr.sh result, and before/after screenshots for anything visible.
- Renaming or removing anything in `shared/contracts/` needs its own `contract:` PR. Adding fields doesn't.

## Testing: `tools/test-pr.sh <PR or branch>`

It merges your PR onto the latest `origin/main` in a fresh worktree, then runs, one at a time, with no model keys:

| Suite | What runs |
|---|---|
| typecheck | `npm run typecheck` in `app/` |
| app tests | every `app/test/*.test.ts` (the same command as CI and the hourly ship) |
| engine tests | `pytest server` on Python 3.12, as `engine-ci.yml` runs it |
| vscode-ext tests | `npm test` in `vscode-ext/` |

It writes the result to `~/miyagi/state/pr-tests/<id>.md`, and `--comment` posts it on the PR. Exit 0 means every
suite passed, 1 a suite failed, 2 the PR doesn't merge onto `main`. A failure blocks the merge: fix it, push, run it
again. UI changes: add the `run-ui-tests` label to run the e2e and screenshot suites on macOS (they cost Mac minutes).

### The first-lesson harness: `tools/test-first-lesson.sh`

The path a new learner takes once onboarding and permissions are done: start a saved lesson, `lesson.ready`, the
setup card for VS Code / Blender / Excel, the app opens, step 1 runs, the learner's work passes it. It runs on Linux
and in a container: no Mac, no real apps, no model keys. `--engine` or `--app` runs one layer.

**Engine layer** (`server/orchestrator/tests/test_first_lesson_e2e.py`, ~20 s, part of `pytest server`). The real
WebSocket, command queue, Engine, session, library, setup check (its offline fallback), setup cards, `open_in_app` and
checks. Only the Mac's edges are fake, all in one `Machine`: installed apps (`apps.APP_ROOTS`, `setup.find_app`,
`editor._app_path`, `shutil.which`), the Python / package probes, every launch, the Blender bridge
(`blender_ext.instances`), the lesson `.venv` build (a sleep) and Claude (a canned answer or offline). Each test
asserts what the learner sees, in order, and a time budget.

| Scenario | What it covers |
|---|---|
| a. VS Code lesson | `library.start` of the saved calculator lesson: `lesson.ready`, step 1, `code <folder> -g calculator.py`, Start, a wrong save stays not yet, the right one passes within 0.8 s |
| b. no VS Code | "VS Code not found" (Get VS Code), nothing opened; VS Code installed: the tick opens the lesson, the save passes step 1 |
| c. Blender | "Blender is ready" / Open in Blender, `donut.blend` made from the factory scene, Blender launched once, the bridge answers, the coach looks at step 1 again |
| d. Excel | "Excel is ready" / Open in Excel, a real empty `budget.xlsx` opened, the empty book is not yet, the saved cells pass step 1 |
| e. fresh `.venv` | a fresh Mac (miyagi's own Python only): today step 1 runs only once the `.venv` is built |
| f. Stop mid-setup | `end_lesson` while the `.venv` builds: `lesson.ended` within 1 s, nothing of that lesson after it |

Known gaps are `xfail(strict=True)`, so each one turns into a failure the day it is fixed and the mark must go:
Blender never connects (fixed on `claude/project-thread-xlox69-openapp`), step 1 before the `.venv`
(`claude/project-thread-xlox69-startwait`), and three found by the harness: the not-found sheet never comes down after
VS Code is installed in a lesson-mode lesson, offline Excel lessons get no Open in Excel, and an Excel lesson opens VS
Code on `budget.xlsx`.

**App layer** (`app/e2e/tests/first-lesson.spec.ts` + `app/mock/scenarios/first-lesson.json`). The browser stage with
the mock engine: the Library's Start lesson sends `library.start`, "Before you start" and Start the lesson (VS Code),
or the setup card and Open in Blender, then step 1 in the drawer. The scenario's payloads are the real engine's,
recorded from the engine layer. Behavior only, at 1280. Set `FIRST_LESSON_CHROMIUM` to use a Chromium other than the
pinned one (the script picks `/opt/pw-browsers/chromium` when it exists); `STAGE_PORT` moves the stage's port.

## Review and merge

- [CODEOWNERS](../.github/CODEOWNERS) names the reviewer: Adrian for the app's UI, Michael for everything else.
  GitHub requests them by itself only once the repo has Pro. Until then, add them by hand:
  `gh pr edit <n> --add-reviewer <login>`.
- Michael merges. Nobody merges their own PR.
- To merge: the test-pr.sh result is in the PR, the required checks are green (`server`, `cloud`, `app`, `gitleaks`,
  `contract` in `ci.yml`), and the code owner approved.
- On Pro, `tools/rulesets/main-prs.json` enforces this on GitHub. Until then it's on us.

## Release channels

Today `~/miyagi/tools/hourly-ship.sh`, on Michael's Mac, ships `origin/main` every hour when `engine-ci` is green.
It runs the typecheck and the app tests, then builds, signs with Developer ID, notarizes, uploads `Miyagi-Mac.dmg`
to the `mac` release on `adrian-erlikhman/miyagi`, and installs that build on Michael's Mac. Each build is
`0.1.<commit count>`, gets a `ship/<version>` tag, and its DMG is saved in `~/miyagi/app-backups.noindex/dmg/`.
So every merge reaches every new download within the hour, with no one checking it first.

Proposed: two channels.

| Channel | Release | Who gets it | Changes when |
|---|---|---|---|
| beta | `mac-beta` (a pre-release) | Adrian and the testers, from `…/releases/download/mac-beta/Miyagi-Mac.dmg` | every hourly ship |
| stable | `mac` | the public download link and the app's update check | only by promotion |

- The hourly ship publishes to beta: `npm run ship:mac -- --publish --channel beta` (`app/scripts/ship-mac.sh`).
- **Promotion** puts one beta build on stable, the same notarized DMG, never a rebuild:
  `tools/rollback-mac.sh <version>` (a dry run with every check), then again with `--yes`. That script publishes any
  saved DMG to `mac`, older or newer.
- Promote a build that Adrian has used for a day with no new bug, and that passes the smoke list below.

**Smoke list** (about 15 minutes, on the beta DMG, as a new user; [SHIP.md, "Test before you
publish"](../app/SHIP.md) has the details):
1. Install from the DMG. Gatekeeper lets it open, and the pill sits in the notch.
2. The engine starts: "ask miyagi" shows. Settings › About shows the same version as the release title.
3. Screen Recording, once granted, stays granted after a restart.
4. Sign in, or skip as a guest. Settings shows the cloud as connected.
5. Build a lesson from the launcher and pass one step. A VS Code lesson reads the file.
6. Quit with ⌥Q. Nothing listens on 8787 any more.
7. `app-e2e` is green on the build's commit (Actions › app-e2e › Run workflow, `ref` = the `ship/<version>` tag).

To make channels real: create `mac-beta` once, switch the hourly ship to `--channel beta`, and keep about 30 saved
DMGs, not 5, so yesterday's beta is still there to promote. The app reads only `mac` today. So beta users aren't
offered newer betas in the app; they download them. A "Beta builds" switch that reads `mac-beta` is an app follow-up.

## Hotfix and rollback

1. **Roll back first.** `tools/rollback-mac.sh <last good version>`, check the dry run, then `--yes`. New downloads
   get the good build at once. Installed copies newer than it are not downgraded: they wait for the fix.
2. **Fix.** Branch `<you>/hotfix-<what>` off `main`. Make the smallest change, run test-pr.sh, open a PR. Michael
   merges.
3. **Ship it.** The next hourly beta has the fix. Run the smoke list and promote it; a hotfix skips the one-day wait.

A bad merge that hasn't reached stable: revert it with a PR (`git revert -m 1 <merge commit>`). Never force-push
`main`.

## Cloud

`claude/eng-proxy-next` → staging → `claude/eng-proxy` (production; Render deploys every push).
- Cloud lanes branch off `claude/eng-proxy-next` as `claude/eng-proxy-<name>` and open PRs into it.
- Only Michael promotes next to production, after the checks on staging.
- There is no staging service yet, so "on staging" checks run against production today.
- The steps are in `cloud/DEPLOY.md` and `cloud/PROMOTE.md` on
  [`claude/eng-proxy`](https://github.com/michae6345-crypto/miyagi/tree/claude/eng-proxy/cloud).

## Agents (Claude sessions)

- **One lane = one branch = one worktree = one PR.** A worktree lives in `.claude/worktrees/<name>`.
- Link `app/node_modules` to the shared one (`.claude/worktrees/adrian-ui/app/node_modules`). Don't `npm install`
  unless the PR is about dependencies.
- Stay in your lane's files. Two lanes never edit the same file: stack them instead. In `app/`, follow
  [app/CLAUDE.md](../app/CLAUDE.md) (core files are off limits; ask for a core change in your brief).
- Tests run offline: no paid API calls, and never read `.env`.
- Push your branch, open a draft PR, run test-pr.sh, paste the result, mark it ready. Then stop. Never merge, never
  push `main` or `claude/eng-proxy`.
- Notes for the next session go in the PR body or the lane's brief, not in a new file on `main`.

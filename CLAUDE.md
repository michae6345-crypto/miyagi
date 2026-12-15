# How changes land

`main` ships. Every Mac build users download is built from it. So every change reaches `main` through a tested PR.

## Branches and PRs
- Never push to `main`. Not a fix, not a merge, not a one-line change.
- Every change goes on its own branch, with a PR into `main`.
- One feature per PR. Unrelated changes go in separate PRs.
- Branch off the latest `origin/main`.
- Delete your branch once its PR merges. Close a draft you've abandoned, with a one-line reason. Never delete someone else's branch without asking. See `docs/WORKFLOW.md`, "Keeping branches and PRs tidy".

## Test before review
- Run `tools/test-pr.sh <PR number>`. It merges your PR onto the latest `main` in a fresh worktree, then runs the typecheck and the app, engine and vscode-ext tests.
- Paste its result in the PR. `tools/test-pr.sh <PR number> --comment` posts it for you.
- A failing suite blocks the merge. Fix it on your branch, push, and run it again.

## Merging
- Michael merges into `main`.
- Nobody merges their own PR into `main`.

## Cloud
- Never push `claude/eng-proxy`. Every push there auto-deploys the production cloud on Render.
- Cloud work goes into `claude/eng-proxy-next`. Michael deploys.

## Shipping and rollback
- Builds ship only from `main`, through the ship script (`app/scripts/ship-mac.sh`).
- Every shipped build gets a `ship/<version>` tag and a saved DMG in `~/miyagi/app-backups.noindex/dmg/`.
- `tools/rollback-mac.sh <version>` puts a saved DMG back on the public download. It uploads only with `--yes`.

## The app
- Working in `app/`? Read `app/CLAUDE.md` too. It has the app's own rules.

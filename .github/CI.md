# CI: what runs when

macOS runner minutes count 10x Linux ones, so the slow Mac suites run nightly, not on every push.

| Workflow | Runner | When |
| --- | --- | --- |
| `ci.yml` (`server`, `app`, `cloud`, `gitleaks`, `contract`: the required five) | Linux | every PR (a suite runs only when its paths changed; drafts run only `gitleaks` and `contract`), weekly (Sunday 09:30 UTC), manual. Not on pushes to `main` |
| `ci.yml` `replay-mac` | macOS | weekly and manual only |
| `engine-ci.yml` (`engine`, `engine-cloud`) | Linux | `main` pushes touching `server/`, `shared/`, `cloud/` (hourly-ship.sh waits for it), manual. Not on PRs: `ci.yml` runs the same tests |
| `app-ci.yml` `mac` | macOS | weekly (Sunday), manual, PRs labeled `run-ui-tests`: only the four test files whose tests skip off darwin |
| `app-e2e.yml` | macOS | weekly (Sunday 09:00 UTC) on `main`; manual; PRs labeled `run-ui-tests` that touch `app/` |
| `app-visual.yml` | macOS | manual; PRs labeled `run-ui-tests` that touch `app/` (no schedule: ~19 Mac minutes a run) |

**Dec 8 trim** (Actions stopped on a billing block at ~08:09 UTC): most of the Dec 6 proposal below is now applied.
`ci.yml` took over what `engine-ci` and `app-ci` repeated on PRs (the `[tiger]` extra, the screencapture deselect,
`cloud/tests`, the per-test timeout and the report guard), `mac-build` is gone (the hourly ship builds the notarized
app), and uploads keep 3 days. Not applied: `engine-ci` still runs on `main` pushes, because `hourly-ship.sh` waits
for it. Measured Nov 26 to Dec 8: ~5,100 Linux and ~1,170 Mac minutes (~$100 in 12 days). Going public to get free
minutes: see docs/PUBLIC-WINDOW.md first.

**Lane branches get no CI on push** (Nov 27 trim, before the repo goes private). A lane branch pushed without a PR
runs nothing; run its checks locally before merging (engine: `env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest
server -q`; app: `npm run typecheck` and the unit tests), or open a PR to get CI. `trunk-guards.yml` is gone: `ci.yml`
runs gitleaks and contract parity on every PR. Don't add a macOS job that runs on every push.

Every workflow has one concurrency group per workflow and branch/PR: a newer commit cancels the older run, on `main`
too. Nightly runs get their own group, so they are never cancelled mid-way. A failed nightly run just shows red in
the Actions tab (no extra alerts).

**The unit-test report guard** (`app/scripts/check-test-report.mjs`): `ci.yml` `app` and the app-ci `mac` slice write a TAP report and fail
when any suite started without a result line, or when `# tests` is below a floor (1,410 on Linux, 36 on the Mac
slice). `node --test` counts only what each file's child process reports, so a report cut short used to pass green
with fewer tests (1,385 to 1,417 on the same commit). The cause was async pipe writes dropped when
`--test-force-exit` calls `process.exit()`; `app/test/setup.mjs` now makes those writes blocking. Raise the floor in
`app-ci.yml` as the suite grows; lower it only when deleting tests on purpose.

Adding a test that only runs on macOS (`{ skip: process.platform !== 'darwin' }`)? Add its file to the `mac` job in
`app-ci.yml`, or the Linux job will skip it and nothing else runs it.

## Running the UI tests (e2e + visual) before merge

- On a PR: add the label `run-ui-tests`. Both suites run once on the label, then again on each new commit while the
  label stays. Remove the label to stop.
- By hand: Actions -> app-e2e (or app-visual) -> Run workflow, pick the branch, optionally a `ref` (branch, tag or
  SHA). CLI: `gh workflow run app-e2e.yml --ref <branch>` / `gh workflow run app-visual.yml --ref <branch> -f update=true`
  (the latter uploads fresh baselines as an artifact).

## Rough Mac minutes per month

Measured over Nov 24-26: about 1,000 Mac minutes in 2 days (app-visual 538, app-ci 272, app-e2e 191), which is
about 15,000 a month.

| | Before | After |
| --- | --- | --- |
| app-visual (~15 min a run) | ~8,100 (every push to main and every PR push) | ~450 (nightly) + labeled PRs |
| app-e2e (~4 min a run) | ~2,900 | ~120 (nightly) + labeled PRs |
| app-ci (Mac) | ~4,100 (whole suite + typecheck) | ~1,500-2,000 (four files, ~2 min a run) |
| ci `replay-mac` | 0 (macos-14 retired: cancelled before it started) | 0 (unchanged here) |
| Total | ~15,000 | ~2,100-2,600 (about -85%) |

app-ci's Linux job adds roughly 3,000 Linux minutes a month (equal to ~300 Mac minutes in cost). Not counted
above and unchanged here: `ci.yml`'s `mac-build` (main pushes, a full Electron build). Reviving `replay-mac` (for example
on `macos-latest`, main pushes only, ~700 Mac min a month) is a separate decision.

## Proposal (Dec 6): fit the free plan's 2,000 minutes and 500 MB

Only the two job renames below are applied (in the PR that added this section). Every other change is for Michael to
approve, and the deletes need his yes.

**Measured, Nov 29 to Dec 6** (8 days, from the Actions API: each job's start and end, rounded up to the minute as
GitHub bills it): 1,489 Linux minutes and 250 macOS minutes, about **4,000 billed minutes**, or about **15,000 a
month**. The free plan includes 2,000 (Pro: 3,000). Billing itself isn't readable with our `gh` token (it needs the
`user` scope), so check Settings › Billing for what has actually been charged.

| Where the minutes go (8 days) | Billed |
| --- | --- |
| `app-visual` nightly: ~19 Mac minutes a run, x10 | 1,350 |
| The engine tests twice per PR: `ci.yml` `server` and `engine-ci.yml` `engine`, ~8 min each | 870 |
| `app-ci.yml` `mac` slice on every app PR push: 1 Mac minute, x10 | 730 |
| `ci.yml` nightly Mac jobs (`mac-build` 4, `replay-mac` 1, x10) | 320 |
| The app tests twice per PR: `ci.yml` `app` and `app-ci.yml` `app-unit` | 320 |
| Everything else: `app-e2e` nightly (100), and Linux jobs of ~1 billed minute each | 400 |

**Required on every PR, Linux only.** The same five as `tools/rulesets/main-prs.json`: `ci.yml`'s `server`, `app`,
`cloud`, `gitleaks` and `contract`. The other workflows' jobs now have names of their own (`app-unit`,
`engine-cloud`), so only these five can satisfy those checks.

**Changes that keep them inside 2,000 a month:**
1. `ci.yml` is the only workflow on `pull_request`. `engine-ci.yml` and `app-ci.yml` stop running on PRs: they repeat
   `server` and `app`. Move what only they have into `ci.yml` first: the per-test timeout and the report guard
   (`app-ci`), the `[tiger]` extra, the screencapture deselect and `cloud/tests` (`engine-ci`).
2. `server` and `app` skip what the PR doesn't touch. The first step reads the PR's files (`gh pr view --json
   files`, which needs `pull-requests: read`), and the later steps run only when `server/`, `cli/`, `evals/`, `shared/` (for `server`) or `app/`,
   `vscode-ext/`, `shared/` (for `app`) changed. The job still finishes green, so it can stay required. That saves ~7
   minutes on an app-only PR.
3. Draft PRs run only `gitleaks` and `contract`. The full set runs when the PR is marked ready (add
   `ready_for_review` to the PR event types; a job skipped by `if:` counts as passed). At least a quarter of the
   PR runs above were on drafts.
4. Nothing runs on a push to `main`: each push is a PR that was already tested. `hourly-ship.sh` waits for
   `engine-ci` on `main` today. It could run the engine tests on the Mac instead, for example `tools/test-pr.sh main`
   (it already runs the app tests there).
5. Mac jobs run weekly (Sunday), by hand, or with the `run-ui-tests` label, never nightly: `app-e2e`, `replay-mac`
   and the `mac` slice. `app-visual` (~190 billed minutes a run) runs by label or by hand only. `mac-build` stops:
   the hourly ship already builds the notarized app every hour.

Estimate at this week's pace (~240 PR pushes and ~70 merges a month), with half the pushes on drafts:

| | Billed minutes a month |
| --- | --- |
| Draft pushes (`gitleaks`, `contract`, ~2 each) | ~240 |
| Ready pushes (~6 app-only, ~13 with engine changes, ~9 on average) | ~1,080 |
| Weekly Mac jobs (`app-e2e` 14, `replay-mac` 10, `mac` slice 10) | ~150 |
| `app-visual` twice a month | ~380 |
| Total | ~1,850 |

Twice the pushes and it no longer fits. Then Pro (3,000 minutes), or a spending limit, is the answer, not fewer
checks.

**Artifact storage.** The free plan holds 500 MB of artifacts; live artifacts take **20.3 GB**. Since Dec 4, every
upload fails with "Artifact storage quota has been hit": `mac-build` fails, and `app-visual` can't upload its report
or new baselines, so stale baselines can't be refreshed either.

| Artifact | Live | Size | Kept |
| --- | --- | --- | --- |
| `mac-app` (the raw .app, unusable once downloaded, per its own comment) | 38 | 14.9 GB | 90 days (default) |
| `mac-zip` | 27 | 4.5 GB | 90 days (default) |
| `app-visual-baselines` | 38 | 0.8 GB | 14 days |
| `app-visual-report` | 40 | 0.5 GB | 14 days |
| `app-e2e-report` | 47 | 0.07 GB | 14 days |

To free it (Michael's yes first; deleting can't be undone):
1. Stop uploading `mac-app` and `mac-zip` (`mac-build` goes away in change 5), or give them `retention-days: 3`.
   The public download is the notarized DMG on the `mac` release, not this zip.
2. `retention-days: 3` on the `app-visual` and `app-e2e` uploads, and 3 days as the repo default (Settings › Actions
   › General › Artifact and log retention).
3. Delete every `mac-app` and `mac-zip` artifact (19.4 GB), and every UI artifact except the newest of each (52 MB
   left):

```bash
gh api --paginate 'repos/michae6345-crypto/miyagi/actions/artifacts?per_page=100' \
  --jq '.artifacts[] | select(.expired | not) | select(.name == "mac-app" or .name == "mac-zip") | .id' \
  | xargs -I{} gh api -X DELETE 'repos/michae6345-crypto/miyagi/actions/artifacts/{}'
```

GitHub recounts storage every 6 to 12 hours, so uploads work again after that.

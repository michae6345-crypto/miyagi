# Repository rulesets

`main-prs.json` makes `main` PR-only. It isn't applied yet: rulesets on a private repo need GitHub Pro, and on the free plan the API answers 403. Once the plan allows it, apply it from the repo root:

```bash
gh api --method POST repos/michae6345-crypto/miyagi/rulesets --input tools/rulesets/main-prs.json
```

## What it does on `main`
- No deletion and no force-push.
- Changes land only through a PR, with 1 approval. A new push dismisses earlier approvals. Squash or merge commit.
- The required checks below must pass. The branch doesn't have to be up to date with `main` first: `tools/test-pr.sh` already tests the PR merged onto the latest `main`.
- Repository admins (role 5, Michael) can bypass, but only through a PR (`bypass_mode: pull_request`). Nobody pushes straight to `main`. Adrian has write access, so the rules apply to him in full.

## Required checks
The `ci.yml` jobs that run on every pull request (`pull_request: {}`, no path filter, no `if:` on the job): `server`, `cloud`, `app`, `gitleaks`, `contract`. `integration_id` 15368 is GitHub Actions, so no other app can post a check with the same name.

Left out, because they don't run on every PR. A required check that never runs leaves the PR waiting forever.
- `engine-ci.yml` (`engine`, `cloud`) and `app-ci.yml` (`app`, `mac`): path filters.
- `app-e2e.yml` (`electron`) and `app-visual.yml` (`visual`): path filters, and they run only with the `run-ui-tests` label.
- `ci.yml` `mac-build` and `replay-mac`: nightly and manual runs only.

Two names are shared: `engine-ci.yml` has a `cloud` job and `app-ci.yml` an `app` job, next to `ci.yml`'s. GitHub matches required checks by name, so on a PR that touches `cloud/` or `app/`, the other workflow's job with the same name can count toward the check. Giving the path-filtered jobs their own names (for example `engine-cloud`, `app-unit`) makes each required check point at one job.

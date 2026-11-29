# Beta numbers in one command

```sh
scripts/beta-funnel.sh            # one text block
scripts/beta-funnel.sh --json     # the same numbers as JSON
scripts/beta-funnel.sh --fixture scripts/tests/fixtures/beta-funnel/full   # canned data, no network
scripts/tests/test_beta_funnel.sh # offline tests (fake curl/gh on PATH)
```

Needs `bash`, `curl`, `jq`; `gh` for downloads. Read-only: no model calls, nothing is written or deployed. Any line whose source is missing prints `n/a` and a note under "Skipped" at the bottom.

## Where each number comes from

| Line | Source |
| --- | --- |
| Downloads (DMG) | `gh release view mac -R adrian-erlikhman/miyagi --json assets`, sum of `downloadCount` over `*.dmg` assets |
| Sign-ins | Supabase auth admin users, count only (`X-Total-Count` header; no emails are read or printed). Needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the environment. Also shows `installs_linked` from the cloud funnel (installs tied to an account) |
| Waitlist | PostgREST `HEAD /rest/v1/waitlist` with `Prefer: count=exact`, number after `/` in `Content-Range`. `n/a` if there is no `waitlist` table |
| Funnel 1d / 7d / all | `GET /admin/funnel?days=1`, `?days=7`, no `days` (miyagi-cloud, `cloud/app.py` `admin_funnel`). Steps: first_launch, signed_in, permissions_granted, lesson_started, step_passed, lesson_finished |
| Finished lessons | the `lesson_finished` step of the same three windows |
| $ spent | `GET /admin/usage?days=365`: `total.usd` (all-time, capped at 365 days), `by_day[].usd` summed for the last 7 days, `usd_today` |
| $ per finished lesson | `$` over the last 365 days divided by finished lessons still in the live funnel (installs pruned from it are excluded here; they are included in the all-time funnel counts) |
| Week over week | last 7 days vs the 7 days before: new installs and finished lessons (from the 7d and 14d funnel windows), and `$` from `by_day` |

Read the numbers with these limits in mind:

- The funnel counts only installs where the learner turned on "Share crash reports and usage" and signed in. Download counts and Supabase accounts are the whole population, so the funnel is a slice, not a share of downloads.
- `usd` is the proxy's cost estimate for every install, not billing. `$ / finished lesson` therefore overstates the cost of an opted-in lesson.
- The cloud's admin limit is 20 requests per hour per IP, and 5 wrong tokens lock the IP out for an hour. A run makes 5 admin calls and stops at the first 401, 403, 429 or 503.

## Admin token

The script reads `MIYAGI_ADMIN_TOKEN` from the environment, else the macOS keychain item `miyagi-cloud-admin`. It is sent as the `X-Admin-Token` header through curl's stdin config, so it never appears in `ps` or in the output.

Store it once. Run this and paste the token at the prompt (it is read from the terminal, so it does not land in shell history or on a command line):

```sh
security add-generic-password -a "$USER" -s miyagi-cloud-admin -U -w
```

`-U` updates an existing item. Check that it is stored without printing it: `security find-generic-password -s miyagi-cloud-admin >/dev/null && echo stored`.

Only `beta-funnel.sh` itself keeps secrets out of argv (it hands them to curl on stdin); it cannot protect a token you pass some other way, such as `MIYAGI_ADMIN_TOKEN=... scripts/beta-funnel.sh` typed inline, which stays in shell history.

For Supabase, export `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the shell that runs the script. Never commit them; the service-role key bypasses row security.

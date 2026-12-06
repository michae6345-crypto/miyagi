# How cloud changes reach production

`claude/eng-proxy` **is** production: Render's `miyagi-cloud` (`srv-dc0fbemk1f9s738vq2r0`) deploys every push to it. On
Dec 5 a direct push (`013f84f9`, `/v1/social`) went live with no review and no staging run. Nothing reaches
`claude/eng-proxy` that way again: every cloud change runs on staging first, and only Michael's "yes, deploy" promotes it.

| Branch | Deploys to | Who moves it |
|---|---|---|
| a lane branch (`claude/eng-<topic>`) | nothing | the lane |
| `claude/eng-proxy-next` | **staging**: `miyagi-cloud-staging` (to create, below) | Michael, by merging a lane's PR |
| `claude/eng-proxy` | **production**: `miyagi-cloud` | Michael only, by fast-forwarding it to `-next` |

## The flow

1. **Lane.** Branch from `origin/claude/eng-proxy-next`. Open a PR into `claude/eng-proxy-next`, tested in a fresh
   worktree. `cloud-ci` (`.github/workflows/cloud-ci.yml`: the offline pytest suite and gitleaks) must be green.
   Michael merges it. Nobody pushes to `-next` or `claude/eng-proxy` directly.
2. **Staging deploys.** `miyagi-cloud-staging` auto-deploys `claude/eng-proxy-next` on every merge.
3. **Smoke test against staging.** Free: no model calls, no real learners. `cloud/scripts/smoke_staging.py` runs it
   (secrets from the environment only; it refuses production, and any server that reports an upstream key):
   ```
   STAGING_ADMIN_TOKEN=... STAGING_JWT_SECRET=... python cloud/scripts/smoke_staging.py --expect-commit <-next head sha>
   ```
   Every item must pass for the SHA you mean to promote:
   - `GET /healthz`: `ok`, `db_ok: true`, `commit` = the `-next` head SHA, `keys_configured.anthropic: false`.
   - `POST /v1/install`, then a model call with that token: 503 `upstream_not_configured`. Staging can't spend.
   - Social, with two test users signed by the staging-only JWT secret (below): `/me`, a friend by code, chat send
     and read, the boards. A learner with no band is refused `global: true`; `18+` joins the leagues.
   - Admin, with the staging `ADMIN_TOKEN`: `GET /admin/proxy`, `GET /v1/social/admin/reports`, suspend and lift a
     test user (no chat or friend requests meanwhile), and an account ban that refuses social until it is lifted.
   - By hand: the deploy's Render log shows the `miyagi-cloud ... up:` line and no tracebacks.
4. **Promote: Michael's "yes, deploy".** It is a fast-forward of `claude/eng-proxy` to the tested `-next` commit,
   never a new merge, so production runs exactly what staging ran. Take the database snapshot first when the change
   migrates the SQLite file (`PROMOTE.md` §4.1).
   ```
   git fetch origin
   git merge-base --is-ancestor origin/claude/eng-proxy origin/claude/eng-proxy-next && echo fast-forward-ok
   git push origin <tested sha>:claude/eng-proxy
   ```
   No `--force`. If the check doesn't print `fast-forward-ok`, stop: production has a commit staging never ran.
5. **Watch** the deploy in Render (Events, Logs), then `GET /healthz` on production: `commit` = the promoted SHA.
6. **Rollback.** Render › `miyagi-cloud` › Events › the previous successful deploy › **Rollback**. That restores the
   code, not the SQLite file: a migration that ran stays, so each change must leave a file the previous code still
   reads (added columns and tables are fine). The branch still holds the bad commit, so the next push redeploys
   it: fix forward through `-next`. See `PROMOTE.md` §6 for the snapshot restore.

## The staging service (Michael creates it; no one else creates Render services)

Same repo and `rootDir: cloud`, branch `claude/eng-proxy-next`, auto-deploy on, the start command and
`healthCheckPath: /healthz` from `render.yaml`. Environment: production's values, except:

- `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` **unset**: staging can never spend.
- `SUPABASE_SERVICE_ROLE_KEY` **unset**: staging must never delete a real Supabase user.
- Its own `ADMIN_TOKEN` and `NET_HASH_KEY` (32+ random characters each). No `ALERT_WEBHOOK_URL`, or a separate channel.
- `SUPABASE_ALLOW_HS256=1` with a staging-only random `SUPABASE_JWT_SECRET`, so the smoke test can sign test users
  (`iss` = `${SUPABASE_URL}/auth/v1`, `aud` `authenticated`, `role` `authenticated`, `app_metadata.provider`
  `google`). Real Google sign-ins still verify through the JWKS. Production keeps HS256 off.
- `DB_PATH`: `/var/data/miyagi.db` with a disk (starter), or `/tmp/miyagi.db` without one (free; reset on every deploy).
  Never a copy of production's file: it holds learners' data.

**Question for Michael (cost):** which plan for `miyagi-cloud-staging`? Render list prices, to confirm on
render.com/pricing before choosing:
- **Free, $0/month.** No disk, so the database starts empty on every deploy; sleeps after 15 minutes idle (the first
  smoke request waits about a minute); counts against the workspace's free instance hours.
- **Starter, about $7.25/month** ($7 for the instance plus about $0.25 for a 1 GB disk). Always on, and the disk keeps
  the file between deploys, so each deploy migrates the previous deploy's file the way production does. That's the
  only way staging catches a migration that breaks an existing file.

## First run

- `claude/eng-proxy-next` (`a66908ea`) is one commit behind production: the direct `013f84f9` push. Before the first
  lane merges into it, Michael fast-forwards it: `git push origin origin/claude/eng-proxy:claude/eng-proxy-next`.
- Follow-ups, not done yet: once the staging service exists, a workflow that runs `smoke_staging.py` on every push
  to `-next` after staging's `/healthz` shows the pushed SHA (`STAGING_ADMIN_TOKEN` and `STAGING_JWT_SECRET` as
  repository secrets). If the repo's GitHub plan allows it, also a branch rule that only Michael can push to
  `claude/eng-proxy`.

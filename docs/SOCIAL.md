# Social: friends, friend chat, leaderboards

**Off for launch (Dec 6 ship review):** behind `SOCIAL_ENABLED = false` in `app/src/common/flags.ts`. With it off the
app shows no Friends or Leaderboards page and never calls `/v1/social` (no step counts, no profile, no polling); the
stage URLs below need the flag set to true locally. Before it can be turned on: the app must send the learner's age band
(13-17 are treated as adults today), the privacy policy needs a social section, and teen chat needs a lawyer's review.

Status: plan + first pass (Dec 6). UI in `app/src/renderer/src/features/social/` (clickable in the browser stage:
`?scenario=social&window=library&size=1440x900&clean&auth=signedin&page=friends`, or `&page=leaderboards`; add
`&social=joined|teen|empty|signedout|off`, `&appearance=dark`). Backend in `cloud/social.py` + `cloud/tests/test_social.py`
(20 tests, offline; not deployed). Not wired yet: main's `social:*` IPC (so Electron shows "almost here") and step
activity posting. Screenshots: `app/agents/shots/social-*.png`. Questions for the founder are at the end.

**Product change to note:** `app/agents/dashboard.md` said "No leaderboards". The founder now wants them. They are built
here with the dashboard's tone kept: no loss copy, no shaming, no XP boosts, no streak-loss, no rank-change arrows, no
confetti. A leaderboard here says "who practiced this week", never "who fell behind".

## 1. What it is, and where it lives

| Thing | What | Where |
|---|---|---|
| **Friends** | People you added by invite code or link. Mutual: both sides agree. | Sidebar page **Friends** (after Progress). |
| **Friend chat** | One-to-one text with a friend. Nothing else: no groups, no images, no links that open. | Inside the Friends page: pick a friend, the chat opens in the right pane. |
| **Leaderboard: Friends** | You and your friends, ranked by steps passed this week. Always on (you chose these people). | Sidebar page **Leaderboards**, tab **Friends** (default). |
| **Leaderboard: Global** | Everyone who opted in, ranked the same way. Top 50, then where you are. | Same page, tab **Global**. Opt-in: until you join, the tab shows the top list and a quiet "Join" switch. |

**Home (after launch):** one rail section "Friends this week" with the top 3 of the friends board and a link to
Leaderboards. Not in this pass: Home belongs to the library lane (see Core requests).

**The island (after launch):** a new message shows as a pill-sized notice ("Maya sent a message"), the way `notify()`
works, and only when no lesson step is running. Never a card that grows during a lesson: the island is for the lesson.
Clicking it opens Friends on that chat. Off by default during focus (Settings > Notifications). Not in this pass.

## 2. Adding a friend

**At launch: an invite code and an invite link. No Google contacts.**

- Every account has one invite code, 8 characters from an alphabet without look-alikes (`K7QM-4ZXP`: no 0/O, 1/I/L).
  Shown on the Friends page with Copy code. **Invite links** (`https://miyagi.study/f/K7QM4ZXP`, opening
  `miyagi://friend/K7QM4ZXP` or the download page) need that page on the site first: the app's link test (R06) rightly
  refuses a link to a page that 404s, so this pass copies codes only. The Add box already accepts a pasted link.
- Entering a code (or opening a link) sends a **request**. The code's owner sees it under "Requests" and accepts or
  declines. Declining is silent: the sender only ever sees "Requested".
- "New code" rotates the code: old links stop working, existing friends stay.
- Why not Google contacts: it needs the `contacts.readonly` scope (Google's sensitive-scope review, weeks), a contacts
  upload is a privacy story we don't want at launch, and it would find people who never chose miyagi. Possible later as
  "find friends who already use miyagi" with hashed emails, opt-in on both sides.
- Why not search by name: it lets strangers find teenagers. Codes mean you only reach people who gave you theirs.

Limits: 200 friends; 20 requests sent per day; a code tried wrong 10 times in an hour locks the sender out for an hour.

## 3. What a leaderboard ranks

**Steps passed with your own work, this week (Monday 00:00 to Sunday 24:00 UTC).**

- One step = one "rep" (the dashboard's unit): a lesson step the engine judged passed, not skipped, not shown-me.
  Hints don't subtract. This is the real learning signal we already have, and it is auto-graded.
- Not minutes (rewards leaving the app open), not lessons finished (punishes long lessons), not streaks (loss-framed).
- **Weekly, not all-time.** Everyone starts at zero on Monday, so a new learner can be near the top in their first week
  and nobody is buried under a year of someone else's lead. The page also shows "last week" for the friends board.
- Ties share a rank. A friend with 0 this week is listed under the others with "Not yet this week", never hidden or
  greyed into shame.
- A per-day cap counts at most 60 steps a day (no lesson has that many in a day of honest work); above it the day
  simply stops counting. This also blunts scripting.
- Copy is calm: "You passed 14 steps this week." / "3rd of 6 friends." / Global: "You're in the top 20%" when outside
  the top 50 (a rank like #3,412 tells you nothing kind). No "you dropped", no arrows, no red, no medals in gold.
  The top rank gets no crown. Green is not used (green means passed only).

## 4. Privacy and safety

**Display names.** Your name on miyagi is your Google first name plus last initial ("Sam R."), editable once a day,
1 to 24 characters, letters, numbers, spaces and `.-'`. No photos at launch: an initial in a neutral circle. Email is
never shown to anyone, ever.

**Global is opt-in.** Off by default. Settings and the Global tab both have the switch. On it, others see your display
name and this week's steps, nothing else. Leaving removes you at once.

**Under 18** (the age gate's `13-17` band, `features/agegate`):
- Never on the Global board (the switch is not shown; the cloud refuses `global: true` for a teen record).
- Friends and chat work, because they only reach people who were given your code.
- Display name is first name only by default.
- Recommended, founder to confirm: teen chats are with friends only (always true) and keep the same report and block.
- Under 13 never gets an account (the age gate blocks before sign-in).

**Signed out.** Social needs an account: the pages show a calm sign-in card ("Sign in to add friends"). Guests keep
everything else.

**Blocking.** From a friend's chat menu: Block. Removes the friendship both ways, hides the chat, stops requests from
them and hides them from your friends board. They are not told. Unblock from Settings > Privacy > Blocked.

**Reporting.** From the chat menu or on a single message (hover > Report): a reason (Spam, Harassment, Something
else + optional note). The report carries the last 20 messages of that chat so a person can review it; the reporter is
not revealed. Reports go to an admin queue (`GET /v1/social/admin/reports`). Reporting also offers Block.

**Messages.** Text only, 1 to 1000 characters, newlines kept, no markdown, links shown as plain text (never clickable:
no phishing through a trusted app). 30 messages a minute per sender. Kept 90 days, then deleted. Deleted with the
account (`/v1/account/delete` also deletes social rows). Not end-to-end encrypted at launch: say so in the privacy
policy (`web/privacy.md` needs a Social section).

## 5. Backend

The only server is miyagi-cloud (FastAPI + SQLite, `cloud/`). Accounts already exist there on `claude/eng-proxy`:
Google sign-in through Supabase Auth, the app sends the Supabase access token (JWT), `supabase_auth.SupabaseVerifier`
checks it, `sub` is the account id. Social builds on that and nothing else.

`cloud/social.py` is one self-contained module: its own tables in the same database and a FastAPI router under
`/v1/social`. `app.py` mounts it with a verifier: `supabase_auth.SupabaseVerifier` when that module is there (eng-proxy),
otherwise every social route answers 503 `social_unavailable`. Tests inject a fake verifier, so nothing reaches Supabase.

**Auth:** `Authorization: Bearer <Supabase access token>`. The account id (`sub`) never leaves the server: other users
see a random public id (`u_` + 10 characters). No install token needed (social is per account, not per Mac).

### Tables

```
social_profiles  account TEXT PK, pid TEXT UNIQUE, name TEXT, band TEXT ('13-17'|'18+'|''), global INTEGER,
                 code TEXT UNIQUE, created_at REAL, name_at REAL
social_edges     a TEXT, b TEXT, state TEXT ('pending'|'friends'), by TEXT, at REAL, PK (a, b)   -- a < b
social_blocks    blocker TEXT, blocked TEXT, at REAL, PK (blocker, blocked)
social_messages  id INTEGER PK, a TEXT, b TEXT, sender TEXT, text TEXT, at REAL, client_id TEXT
social_activity  account TEXT, day TEXT, reps INTEGER, PK (account, day)
social_reports   id INTEGER PK, reporter TEXT, target TEXT, reason TEXT, note TEXT, context TEXT (JSON), at REAL
```

### Endpoints (all `/v1/social`, JSON)

| Route | Body / query | Answer |
|---|---|---|
| `GET /me` | | `{id, name, initial, code, global, band}`; creates the profile on first call (name from the JWT's `user_metadata.full_name` as "First L.", code minted) |
| `PATCH /me` | `{name?, global?, band?, bon?: {skin, level}}` | the profile. `global: true` with band `13-17` → 403 `teen_global`. Name rules as in section 4 → 400 `bad_name`; more than once a day → 429 `name_wait` |
| `POST /me/code` | | `{code}`: a new invite code |
| `GET /friends` | | `{friends: [{id, name, initial, week, since}], incoming: [{id, name, initial, at}], outgoing: [{id, name, initial, at}]}` |
| `POST /friends` | `{code}` | `{state: 'requested'\|'friends'}` ('friends' when they had already asked you). 404 `no_code`, 409 `self`, 429 `slow_down`. Blocked either way → the same 404 as a wrong code |
| `POST /friends/{id}/accept` | | `{state: 'friends'}` |
| `DELETE /friends/{id}` | | `{ok}`: decline, cancel or remove (silent) |
| `POST /blocks/{id}` | | `{ok}`: block (also removes the friendship) |
| `DELETE /blocks/{id}` | | `{ok}` |
| `GET /blocks` | | `{blocked: [{id, name, initial}]}` |
| `GET /chats/{id}` | `?after=<message id>&limit=50` | `{messages: [{id, from: 'me'\|'them', text, at}]}`; 403 `not_friends` |
| `POST /chats/{id}` | `{text, client_id?}` | the message; repeat `client_id` → the same message (safe retry). 400 `bad_text`, 403 `not_friends`, 429 `slow_down` |
| `GET /chats` | | `{chats: [{id, last: {text, at, from}, unread}]}` |
| `POST /chats/{id}/read` | `{upto}` | `{ok}` |
| `GET /export` | | everything social kept about you (section 9) |
| `POST /reports` | `{id, reason: 'spam'\|'harassment'\|'other', note?, message_id?}` | `{ok}` (snapshot of the last 20 messages kept with it) |
| `POST /activity` | `{days: [{day: 'YYYY-MM-DD', reps}]}` (at most 14 days back) | `{ok}`: per day, keeps the larger of stored and sent, capped at 60 |
| `GET /leaderboard` | `?board=friends\|global&week=this\|last` | `{week: {start, end}, entries: [{rank, id, name, initial, reps, you}], you: {rank, reps, of, top_pct?}}`. Global: top 50 + you; a teen or non-joined account gets the list and `you: null` |
| `GET /admin/reports` | `X-Admin-Token` | the open reports with their message snapshot |
| `POST /admin/hide/{id}` | `X-Admin-Token` | off the global board |

Polling at launch (no websockets): the app asks `GET /chats` every 20 s while the Friends page is open, every 2 min
otherwise while signed in, and `GET /chats/{id}?after=` every 4 s while a chat is open. Fine for launch numbers on one
Render instance; move to SSE when it isn't.

**Where activity comes from.** Main already sees every `step.passed` from the engine. A small main feature
(`main/features/social.ts`, after launch, see below) adds 1 to today's count for a judged, unassisted pass and posts
`/activity` (batched, at most once a minute, retried). It is client-reported, so the cloud caps per day and the admin
can hide an account from Global (`POST /v1/social/admin/hide/{id}`). For a friends board that's fine; for Global, a later version can
count passes the cloud judged itself (`/v1/lessons/.../judge` already goes through the proxy).

## 6. Launch versus after

**Ship at launch (in a week), if the founder says go:**
1. `cloud/social.py` mounted on eng-proxy with the real verifier (written and tested here against this branch's older
   `cloud/app.py`; on eng-proxy it picks up `supabase_auth.py` by itself; needs a merge + deploy). Also call
   `social_store.delete_account(user_id)` from `/v1/account/delete`, and add `pytest tests` to the cloud CI job.
2. `main/features/social.ts`: the IPC bridge (`social:*` → cloud with the access token), and activity posting.
   Not written in this pass (main's auth/cloud files belong to other lanes; it is about 200 lines on their exports).
3. The Friends page with codes, requests and chat; the Leaderboards page (Friends tab; Global behind opt-in).
4. Report + block and the 90-day expiry (done in the API); a small admin page for reports (JSON route exists).
5b. The site's invite page `miyagi.study/f/<code>` if links should ship at launch (else codes only).
5. Privacy policy section; the account-delete path removing social rows.

**After launch:**
- The island notice for new messages; the Home rail section.
- `miyagi://friend/` deep links (needs the protocol handler in main core).
- SSE instead of polling; unread badge on the sidebar row.
- Cloud-judged reps for Global; leagues (boards of ~30 similar-level learners) if Global gets big.
- "Find friends who use miyagi" from Google contacts (hashed, opt-in).
- Friend nudges ("Maya passed 'Train it'"), always opt-in and never "you're behind".

## 7. Core requests (things this pass did not edit)

- **shell lane** (`features/shell/store.ts`, `Shell.tsx`, `Sidebar.tsx`): this pass adds two pages, Friends and
  Leaderboards, at the end of `PAGES` (⌘7 and ⌘8, so ⌘1..⌘6 don't move) and after Progress in the sidebar. Small,
  listed edits, like the dashboard lane's. Please keep or move them.
- **main** (`main/features/social.ts`): IPC handlers `social:get|send|...` calling the cloud with `auth.accessToken()`;
  until then the renderer's store answers from the browser-stage fixtures only and shows "Friends are coming soon" in
  Electron (a `social:me` that throws).
- **library lane**: Home rail "Friends this week" (after launch).
- **core**: a `miyagi://` protocol handler for invite links (after launch).
- **settings lane**: Settings > Privacy > "Show me on the global leaderboard" and "Blocked people" (the pages carry
  the switch today).

## 8. Decided (founder, Dec 6)

The founder said yes to every recommendation:
1. **Teens chat**, with friends only (friends only come from a code), with report and block.
2. **Friends board at launch; Global** once there are enough learners (built, opt-in, off by default).
3. **Steps passed** with your own work, capped at 60 a day.
4. **Week = Monday 00:00 UTC** for everyone.
5. **Names: first name + last initial**; teens first name only (enforced by the cloud, whatever they type).
6. **Messages kept 90 days**; reports kept a year.
7. **Two sidebar rows**: Friends and Leaderboards.

Then (Dec 6, later): "choose an app that has a leaderboard and emulate it", "not each person's bon colors", "too many
words". So:
- **Leaderboards follow Duolingo's leagues** (mechanics and layout only, none of its art or names): six leagues, Seed,
  Sprout, Leaf, Blossom, Grove, Bonsai, shown as a badge row; each week you're grouped with up to 30 learners in your
  league; the top 7 with at least one step move up next Monday ("Promotion zone" line under the 7th); your row washed in
  the league's color; "You moved up to Sprout" the week after; days left. **Unlike Duolingo, nobody moves down**
  (calm). Leagues are the opt-in global board: off by default, never for 13-17. Friends is the second tab, same list.
- **Each bon wears the color its owner picked** ("they all look the same" with one color), grown to their level. Only
  the bon is colored: rows, chat and cards stay neutral, and the leagues color the page (badges, promotion line, your row).
- **Few words**: no ledes, no explainers; "Sprout League", "Top 7 move up · 3 days", "23 steps".

Cloud: `GET /leaderboard?board=league` → `{leagues, league: {tier, name, next}, promote, size, entries, you, last:
{league, rank, moved_up}}`. Tables `social_league` (tier, how last week ended) and `social_cohort` (week, tier, group).
You get a seat when you join or pass a step; last week settles lazily on your first touch of the new week. Tests in
`cloud/tests/test_social.py` (groups of 30, top 7 up, no demotion, opt-in, teens out).

## 9. Privacy checklist

| Risk | What we do |
|---|---|
| Strangers finding people (teens above all) | No search, no directory, no contacts upload. Only someone you gave your 8-character code can ask. Codes rotate ("New code"). Wrong codes lock out after 10 an hour (31^8 codes). |
| Identity leaking | Others see a display name, a bon and this week's steps. Never email, photo, Google id, Supabase id (a random public id instead), screen, code or lessons. Teens: first name only, server-enforced. |
| Global exposure | Global board opt-in, off by default, never for 13-17 (cloud refuses), leave any time, admin can hide anyone. |
| Unwanted contact | Messages only between mutual friends. Block removes the friendship both ways, hides the chat and stops requests; a blocked person's code entry looks exactly like a wrong code. Decline is silent. |
| Harmful messages | Report (with a 20-message snapshot only of that chat) to an admin queue; also-block on by default. Links never clickable. Control and bidi characters stripped. 30 messages a minute. |
| Tracking | No online status, no last seen, no read receipts sent to the other side, no typing indicator. |
| Logs | Request logs never carry message text, names or tokens; public ids in paths are scrubbed (`redact_path`). |
| Keeping data | Messages 90 days, reports a year, then deleted. Account delete removes every social row (`delete_account`). |
| Seeing your data | `GET /v1/social/export`: profile, friends, both sides of your chats, blocks, activity, reports you filed. |
| Under 13 | Never reaches sign-in (the age gate). |
| Still to do for launch | Privacy policy section (what's above, and that chats aren't end-to-end encrypted); a "Download my data" row in Settings (settings lane); counsel's look at teen chat for the launch regions. |

## 11. Going live (Dec 6)

- **App:** `app/src/main/features/social.ts` is the bridge: every `social:*` call goes to `<cloud>/v1/social` with the
  signed-in learner's access token (one refresh on a 401), answers `{error}` when signed out / offline / on an older
  cloud. It counts each `step.passed` that `counted` and wasn't `assisted`, `skipped` or `already` per local day
  (userData/social-activity.json, 14 days) and posts the changed days to `/activity` at most once a minute while signed
  in. Tests: `app/test/socialMain.test.ts`.
- **Cloud:** branch `claude/social-cloud` = `claude/eng-proxy` (what Render runs: `/healthz` reports its commit) + social.
  Merging it into `claude/eng-proxy` deploys it. Full proxy suite: 659 passed. Adds `SOCIAL_RATE_LIMIT_PER_IP_PER_HOUR`
  (6000) because chat polling would hit the 100/h per-IP limit.
- **Podium:** 1st to 3rd are little rosette medals in gold, silver and bronze (their own colors, not the theme's; flat): ribbon tails, a small leaf on top for bon, the number on white, a pop on the spring when they appear (still with reduced motion), a wiggle on hover, and a soft wash of the medal's color on the row. Every other rank number sits on a white disc.
- **Still for launch:** the privacy policy's Social section; Settings rows (global/leagues, blocked, download my data).

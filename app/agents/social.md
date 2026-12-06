# social: friends, friend chat, weekly leaderboards

**Status:** pass 1: plan (`docs/SOCIAL.md`), Friends + chat + Leaderboards pages in the browser stage, `cloud/social.py`
with 20 offline tests; typecheck and `npm test` green. Not wired: main's `social:*` IPC, activity posting. · **Port:** 5390

## Product note
`agents/dashboard.md` said "No leaderboards". The founder now wants them. They are built calm: weekly (everyone starts at
zero on Monday), steps passed with your own work, ties share a rank, 0 reads "Not yet this week", no arrows, medals,
crowns, loss copy or green. Global is opt-in and never for a 13-17 learner.

## Founder, Dec 6
Yes to every recommendation (docs/SOCIAL.md section 8). "Hella colorful": each person is their own bon in their
color (features/buddy Character with their skin and level) on every social surface. Privacy checklist: section 9.

## Owns
- `app/src/renderer/src/features/social/**` (index, model, store, web, parts, FriendsPage, Chat, LeaderboardsPage)
- `app/mock/scenarios/social.json`, `app/test/social.test.ts`, `app/agents/shots/social-*.png`
- `cloud/social.py`, `cloud/tests/test_social.py`, the mount in `cloud/app.py`, `docs/SOCIAL.md`
- Small listed edits in the shell lane: `features/shell/store.ts` (PAGES + Friends, Leaderboards at the end: ⌘7 / ⌘8),
  `Shell.tsx` (Body, SELF_SCROLL, pageWidth), `Sidebar.tsx` (MAIN: after Progress).

## See it
`npx vite --config vite.web.config.ts --port 5390 --strictPort`, then
`http://localhost:5390/?scenario=social&window=library&size=1440x900&clean&auth=signedin&page=friends` (or `&page=leaderboards`).
Variants: `&social=joined|teen|empty|signedout|off`, `&appearance=dark`. Click Maya to chat (she answers your first
message); the ... menu has Report / Block / Remove; paste `kab2-xp7m` in Add a friend; Global tab has the opt-in switch.

## Core requests
1. **main** `main/features/social.ts`: `social:me|patch|code|friends|add|accept|remove|block|blocks|chats|history|send|read|report|board`
   → `<cloud>/v1/social/...` with `Authorization: Bearer <auth.accessToken()>`, answering the cloud's JSON (errors as
   `{error}`). Plus activity: +1 for each judged, unassisted `step.passed`, POST `/activity` at most once a minute.
2. **settings lane**: Privacy > "Show me on the global board" and "Blocked people" (`social:blocks`, unblock).
3. **library lane** (after launch): Home rail "Friends this week".
4. **core** (after launch): `miyagi://friend/<code>` protocol handler; a pill notice for new messages outside lessons.
5. **site**: `miyagi.study/f/<code>` before the app hands out invite links (consent test R06 blocks it until then).
6. **cloud**: merge onto eng-proxy, call `social_store.delete_account` from `/v1/account/delete`, run `pytest tests` in CI.

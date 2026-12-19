# prebuild (MIC-197)

**Status:** first pass · **Branch:** `claude/project-thread-xlox69-prebuild`

## Goal
The learner's first real lesson ("Start here", from the quick questions) is built while they finish setup, so it is
waiting on Home with no ~50 s build.

## How
- `features/prebuild/model.ts` (pure) + `store.ts`: once the questions are left with something answered, the overlay
  window sends `learn {query: <Start here's goal>, mode: "lesson", prepare: true}`, only when engine.hello lists
  `learn.prepare`, connected and online. Once per goal (localStorage `miyagi.prebuild`; a relaunch never resends a
  saved or failed goal, a build the app quit during gets one more try). A changed answer prepares the new goal.
- The engine answers on `library` with `prepared {query, state: building | ready | failed, id?}`.
- Home (`library/Home.tsx` featuredFor): "Ready for you" once saved, a spinner line "Getting your lesson ready" while
  building, today's card when it failed. Start lesson still sends today's learn: the engine starts the saved lesson
  from its cache, or waits for the running build (Home-Building's progress), or builds as before.
- Engine: `server/orchestrator/prebuild.py`, `main.Engine._start_prepared`.

## Privacy
Only the goal text Start lesson sends anyway. The answers stay on the Mac (MIC-135 open).

## Test
`app/test/prebuild.test.ts`, `server/orchestrator/tests/test_prebuild.py`.

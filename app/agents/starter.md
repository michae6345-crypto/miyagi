# starter: the 60-second first lesson after setup (MIC-196)

**Status:** pass 1 done, waiting on Adrian's visual review · **Port:** 5824 (not in ports.json yet) · **Branch:** `claude/project-thread-xlox69-starter`

## Goal
A new learner finishes setup and passes a real step within a minute, before Home. You're ready's primary is now
"Try your first lesson" (until it was passed or skipped on this Mac). It opens two practice steps on the same setup
page, then Home:
1. **Click the button bon points at.** A small practice app (Open, Share, Run). Run is ringed in bon's color and bon
   stands beside it with its arm out. A wrong button says "Not yet. Try the one bon points at." Run passes.
2. **Now hold the talk keys.** Hold the push-to-talk keycap (`ptt` from the platform, ⌃⌥ on a Mac) for 600 ms; a
   meter fills while held. The hold itself is the pass, so no microphone, speech, helper or engine is needed. If main's
   helper does hear the hold (`ptt:state` listening or sending), that passes it too, and its live words show.
3. **That's your first lesson.** "Hold ⌃⌥ in any app to ask bon." Go to Home.
Each pass shows "Good. Now the next one." in green for about a second, then moves on. Skip is on every step.

## Why a sandbox and not a curated engine lesson
`library.start` on a saved graph (main.py `_load_library`) skips the build, but it still needs the engine, a VS Code
folder and the lesson venv, and the only curated lesson (the NumPy network) is far longer than a minute. MIC-196's
point is a first win that can't fail. So this one needs no engine round trip, no cloud and no other app: it works when
any of those are slow or down.

## Owns
- `app/src/renderer/src/features/starter/` (flow.ts pure rules, store.ts, Starter.tsx, index.tsx)
- `app/mock/scenarios/starter.json` (idle only: the starter sends nothing to the engine)
- `app/test/starter.test.ts`
- One small hook in `features/onboarding/Ready.tsx`: the primary, the page switch, and Skip for now marks it skipped.

## Shown once
`localStorage['miyagi.starter']` = `{outcome: passed|skipped, startedAt, firstPassAt, endedAt}`, the same store
features/buddy skin.ts uses, shared by every miyagi window and kept across restarts. Setup opened again (`again`) never
offers it. Finishing or skipping it also declines the sample tour (`declineTour`, main's tourSeen), so main's auto tour
never pops over Home after it. Settings and the menu bar still have Show me around.

## Test
`npm run dev:web -- --port 5824` → `http://localhost:5824/?scenario=starter&onb=ready&skin=sand`, press
Try your first lesson, click Run, hold Control+Alt (the stage's stand-in for ⌃⌥), Go to Home.
`&starter=click|hold|done` opens on that step. `&appearance=light` for light.
Shots: `agents/shots/starter-*-{dark,light}.png`.
Unit: `node --import tsx --import ./test/setup.mjs --test test/starter.test.ts` (16 tests).

## Core requests
1. **Funnel milestone** `starter_passed` (main/features/funnel, cloud contract), so "a real step within a minute of
   setup" can be measured. The record above already keeps startedAt and firstPassAt; main could read it once.
2. **A prefs field** for "starter seen" (common/prefs.ts) instead of localStorage, like the buddy skin's request.
3. **Talk to bon off by default:** if a learner speaks during the hold with the helper running, the overlay routes the
   final as usual (launcher prefilled when no lesson). A claimer (ptt `claimFinals`) only runs in the overlay, so the
   setup window can't take the words. Low risk today (PTT_ENABLED is false, Talk to bon is opt-in).

## Notes
- The tour (tips TourLayer, MIC-124) stays for Settings and the menu bar; Ready no longer starts it on a first run.
- Windows: the hold reads Ctrl with Alt or Win, both, so a keyboard mapping never blocks the pass.

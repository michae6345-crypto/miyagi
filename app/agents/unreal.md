# unreal

**Status:** pass 1 done (Dec 7) · **Issue:** MIC-144 · **Branch:** `adrian/unreal` (app), `adrian/unreal-engine` (engine, stacked)

## Goal
Unreal Engine is a supported app: an "Intro to Unreal" plan (9 lessons, a small room with a Blueprint door as the
project), Unreal in the sidebar, picker and app page with a Get link to unrealengine.com, a quiz tile with its logo,
its own colored picture, and a row in Settings › Apps and in the privacy list.

## Owns (this pass)
- `features/plans/catalog.json` (+ the engine's copies `server/plans/data/catalog.json`, `server/skilltree/catalog.json`)
- `features/apps/model.ts` (APPS, depth line), `features/apps/web.ts` (stage install state), `main/features/apps.ts`
- `features/onboarding-quiz/answers.ts` + `model.ts` (tile moved up from "add next", Games topic)
- `features/plans/Thumb.tsx` (the `level` picture), `PlanPage.tsx`
- `features/settings/v4/facts.ts`, `features/settings/privacy/facts.ts`, `web/privacy.md`
- `mock/scenarios/unreal.json`
- `main/safeOpen.ts` SETUP_PAGES: `unrealengine.com` `/download` (one line, like unity.com before it)

## Test
`npm run dev:web -- --port 5871` then:
- plan: `/?window=library&page=lessons&plan=intro-unreal&scenario=unreal`
- app page with Get: `/?window=library&page=lessons&app=unreal&scenario=unreal&apps=mixed`
- quiz: `/?scenario=onboarding&window=library&flow=1&step=quiz&quizStep=2`

Shots: `shots/unreal-plan.png`, `unreal-app.png`, `unreal-quiz.png`, `unreal-settings-apps.png`,
`unreal-settings-privacy.png`.

## Core requests
_None._ `PlanToolId` in shared/contracts has no `"unreal"`; the settings row widens its own local type instead.

## Notes
- The quiz's apps screen has 17 tiles now (the test allowed 16): the cap is 20 for that screen only, and Onshape
  sits alone on the fifth row. Founder decision: keep, or drop a tile.
- The depth line ("Reading your level through the miyagi script in Unreal") shows in Settings › Apps; the v4 plan
  page computes `checkedBy` but does not render it today (true of every app).
- "Installed" means the Epic Games Launcher is in /Applications: the editor itself lives in
  /Users/Shared/Epic Games/UE_5.x.

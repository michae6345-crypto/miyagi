# onboarding-quiz

**Status:** second pass done (Dec 6: real logos, disk save, loading step, tighter spacing, app registry) · **Branch:** `claude/onboarding-quiz`

## Goal
The founder: "a questionnaire at the beginning, like what do you want to learn, what are you familiar with ... so then
it can set up a better thing for you." A first-time learner answers a few quick questions, one per screen, with big
pastel tiles (Duolingo's opening questions as the model). Nothing is required. The answers set up Home, the sidebar
and setup for them.

## Owns
- `app/src/renderer/src/features/onboarding-quiz/`: answers.ts (the questions, the QUIZ_APPS registry, the answers'
  shape; no imports), model.ts (answers → recommendations), store.ts (saving), Quiz.tsx (the screens), Logo.tsx +
  logos/ (the apps' real logos, SOURCES.md)
- `app/src/main/features/onboarding-quiz.ts`: userData/quiz.json (quiz:get, quiz:set, broadcast quiz:changed)
- `app/src/renderer/src/features/onboarding/LoadingStep.tsx`: a reusable "getting things ready" screen with a minimum delay
- `app/test/onboardingQuiz.test.ts`

Small hooks in other features (all feature folders, no core):
- `shell/flow/` phases.ts, store.ts, FlowLayer.tsx, Strip.tsx: the new `quiz` phase and its dot ("About you")
- `onboarding/` web.ts (`step=quiz`), steps.ts + Guided.tsx + rows.ts + rowsDerive.ts (no VS Code step when the
  answers need no code), Ready.tsx (one line)
- `library/` Home.tsx + home/Top.tsx (Start here, short lessons, ask chips), Library.tsx (Start a plan order)
- `settings/v4/Panels.tsx` (General › Help as you learn: "What you're learning · Change")

## How the answers are saved
Two copies on the Mac, never sent anywhere:
1. localStorage `miyagi.quiz` `{v, answers, seen, at}`: read synchronously so every window's first paint knows them;
   other windows follow through the `storage` event.
2. `userData/quiz.json`, written by main (write-then-rename, so a crash never leaves half a file); every write is
   broadcast as `quiz:changed`. It survives cleared web storage and is where the engine can read them later.
Each save carries `at`; on start the newer copy wins and the older one is brought up to date, and an older write never
rolls a newer one back. The flow waits for that (at most 500 ms) before deciding whether to ask. Contents: topic ids,
app ids, a level, a reason, `seen`, a timestamp; no names and nothing typed.

## Adding an integration
A test keeps the questionnaire in step with the app: it fails when catalog.json or apps/model.ts gains an app the quiz
doesn't offer, and when an UPCOMING_APPS app gets plans (move it up). One entry in `answers.ts` QUIZ_APPS (id, label, tone, the catalog tool ids it means, `code: true` if it needs VS Code
setup) plus its logo at `logos/<id>.svg`. Tests check every entry has its catalog tools and logo file.

## Loading steps
`onboarding/LoadingStep.tsx`: `<LoadingStep title lines minMs until onDone />` stays up for at least `minMs` (default
1600) and until `until` settles, lines appearing one by one. The quiz uses it after the last answer ("Setting up miyagi
for you": the plan it starts them on, the apps it pins, VS Code skipped) while the disk save finishes. Use it anywhere
a screen would otherwise snap in.

## The questions
1. What do you want to learn? (multi) Coding, Data and charts, AI, 3D, CAD and 3D printing, Spreadsheets, Design, Games
2. Which apps do you use? (multi, real logos, four per row, 16) every app the catalog teaches: VS Code, Jupyter,
   Blender, FreeCAD, Fusion, Excel, Sheets, Figma, Unity, Godot, Xcode, Arduino, Terminal, Docker, RStudio, Onshape
3. How new are you to this? Brand new, I've dabbled, I know the basics
   + on the same screen, a row of chips: It's for School, Work, A project, For fun (Dec 6: four screens, five at most)
4. What should we add next? (multi, a vote) Photoshop, Illustrator, Premiere Pro, DaVinci, Canva, PowerPoint, Word,
   Notion, Chrome, Unreal Engine, AutoCAD, SolidWorks (UPCOMING_APPS). Saved as `wish`; changes nothing on Home.

Each screen: a progress bar, the title and one line, the tiles, Continue (white, the one primary), quiet Back and
Skip. Skip leaves that question unanswered. Enter = Continue, 1–8 taps a tile.

## Where it sits, and why
Intro → Sign in → consent → **questions** → Screen Recording → Accessibility → VS Code → Getting ready → Meet bon →
You're ready. After consent because consent must come before anything else (R05/R06); before the permission steps so
the answers can trim them: a learner whose answers need no code (Blender, CAD, spreadsheets) gets **no VS Code step**
and no VS Code dot, and isn't held on Review setup for it. Asked once per Mac (answered or skipped); a relaunch that
resumes mid-setup never re-asks.

## What the answers change
- Home (first run): "Start here" = the first lesson of the top plan; "Or try a short one" = first lessons of the next
  plans; the ask chips follow. A beginner (or no level given) only gets the catalog's `start` plans: a `next` plan
  picked by topic leads to the start plan it needs (AI → Intro to Python, never "A neural net from scratch").
  Dabbled reaches one step further (numpy, pandas), "I know the basics" any plan.
- Library: "Start a plan" leads with their plans.
- Sidebar: pins the supported apps the answers mean (prefs.pinnedApps; added to the learner's own pins, never replacing).
- You're ready: one line, "First up: Intro to Blender."
- Nothing answered: everything stays exactly as before.
- Settings › General › "What you're learning": the answers in a few words, Change reopens the questions over home
  (Back to home / Esc leaves).

## Test
`npm run dev:web -- --port <port>` →
- `/?scenario=onboarding&window=library&flow=1&step=quiz` (the questions, then setup; `&quizStep=3` opens on question 3)
- `/?scenario=onboarding&window=library&flow=1&step=consent` (the whole walk through it)
- `/?scenario=onboarding&window=library&homeSample=first&quizTopics=3d,cad&quizApps=blender&quizLevel=new` (Home with answers)
Add `&clean&size=1000x760` for a bare window. Shots: `agents/shots/quiz-*.png`.

## Core requests
0. Terminal has no logo (Apple doesn't publish Terminal's icon): its tile shows a terminal glyph.
1. **The "add next" votes are only on the learner's Mac.** To rank integrations by them, send counts (no identity)
   through the funnel/telemetry path, behind the existing consent.
2. **The engine should know the answers** (so a lesson's explanations match the level, and `learn` can rank sources by
   the learner's apps). Suggest a contract field, e.g. `prefs.profile {topics, apps, level, why}` sent on connect, or
   a `learner.profile` command. Main already has them (userData/quiz.json); it only needs to send them.
2. **`openOnboarding({quiz: true})`** in core/surfaces.ts, so Settings in another window can reopen the questions
   through the same path as setup. Workaround now: Settings sets `miyagi.quiz.ask` in localStorage and opens the home
   window, whose flow listens (storage event, or on open within 15 s).
3. (Done locally: main's quiz.json now holds `seen`, so cleared web storage doesn't ask again.)

## Notes
- Decisions for the founder: four questions or three (the "why" answer is stored but changes nothing yet; it's one
  line to drop in model.ts QUESTIONS); a learner who skips everything still gets the neural-net featured lesson (kept
  as before: say if a skipped quiz should start them on Intro to Python instead).
- Tiles use the brand pastels (options); picked = ink ring and ink check, never green.
- Real app logos break BRAND.md's "no app logos" rule and apps/model's "names only"; the founder asked for them
  (Dec 6). Brand guidelines per maker still to check before launch (logos/SOURCES.md).

- Skipped every question: Home starts them on Intro to Python (a beginner plan, never the neural net), nothing pinned
  (model.ts recommendOrStart). A learner who was never asked keeps today's Home.
- A daily scheduled check ("Keep miyagi quiz apps in sync", 03:23 UTC) adds apps that appear in catalog.json /
  apps/model.ts to QUIZ_APPS and the mock on claude/quiz-apps-<date> branches.

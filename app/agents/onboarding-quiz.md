# onboarding-quiz

**Status:** first pass done (Dec 6) · **Branch:** `claude/onboarding-quiz`

## Goal
The founder: "a questionnaire at the beginning, like what do you want to learn, what are you familiar with ... so then
it can set up a better thing for you." A first-time learner answers a few quick questions, one per screen, with big
pastel tiles (Duolingo's opening questions as the model). Nothing is required. The answers set up Home, the sidebar
and setup for them.

## Owns
- `app/src/renderer/src/features/onboarding-quiz/` (model.ts: questions and the pure answer → recommendation logic;
  store.ts: answers in localStorage; Quiz.tsx: the screens)
- `app/test/onboardingQuiz.test.ts`

Small hooks in other features (all feature folders, no core):
- `shell/flow/` phases.ts, store.ts, FlowLayer.tsx, Strip.tsx: the new `quiz` phase and its dot ("About you")
- `onboarding/` web.ts (`step=quiz`), steps.ts + Guided.tsx + rows.ts + rowsDerive.ts (no VS Code step when the
  answers need no code), Ready.tsx (one line)
- `library/` Home.tsx + home/Top.tsx (Start here, short lessons, ask chips), Library.tsx (Start a plan order)
- `settings/v4/Panels.tsx` (General › Help as you learn: "What you're learning · Change")

## The questions
1. What do you want to learn? (multi) Coding, Data and charts, AI, 3D, CAD and 3D printing, Spreadsheets, Design, Games
2. Which apps do you use? (multi, names only) VS Code, Jupyter, Blender, FreeCAD, Fusion, Excel, Google Sheets, Figma
3. How new are you to this? Brand new, I've dabbled, I know the basics
4. What's it for? School, Work, A project, For fun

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
1. **The engine should know the answers** (so a lesson's explanations match the level, and `learn` can rank sources by
   the learner's apps). Suggest a contract field, e.g. `prefs.profile {topics, apps, level, why}` sent on connect, or
   a `learner.profile` command. Today the answers stay in the renderer's localStorage (`miyagi.quiz`).
2. **`openOnboarding({quiz: true})`** in core/surfaces.ts, so Settings in another window can reopen the questions
   through the same path as setup. Workaround now: Settings sets `miyagi.quiz.ask` in localStorage and opens the home
   window, whose flow listens (storage event, or on open within 15 s).
3. **Main's onboarding:get could carry `quizSeen`**, so a second Mac account / cleared storage behaves the same as
   setup. Today "asked once" is per renderer storage.

## Notes
- Decisions for the founder: four questions or three (the "why" answer is stored but changes nothing yet; it's one
  line to drop in model.ts QUESTIONS); a learner who skips everything still gets the neural-net featured lesson (kept
  as before: say if a skipped quiz should start them on Intro to Python instead).
- Tiles use the brand pastels (options); picked = ink ring and ink check, never green.

# app-lesson-card

**Status:** review round 3 fixed (Nov 29: M1, S1, S2, N1) · **Port:** 5823 · **Branch:** `michael/app-lesson-card` (PR #349)

## Goal
Michael (Nov 28, 10:43pm, Library > Browse plans > Intro to C): clicking a lesson row only expanded a thin strip
("Start lesson · 6 steps · 20 min · in VS Code"). Clicking a lesson (plan tables, Library rows, Home's Up next, Skills)
now opens a small card centered over the home window that tells you everything about the lesson, with one way to
start it.

## What shipped
- **The card** (`features/lesson-card/Card.tsx`), on the plan dialogs' dim (`scrim.spotlight`), 560 wide:
  - head: the plan it belongs to ("Intro to C · lesson 6 of 10", a link to the plan when you're not on its page) or
    where a saved lesson came from; the title; one line of what you'll build.
  - facts: Passes when (the plan table's sentence) · Grows (skill chips, open Skills) · Needs (each done with the green
    tick, or a hollow ring and "not yet") · Works in (the app's own glyph, `apps/ui` AppIcon) · Source (video title ·
    channel, the page's site, or "written by miyagi" with the bonsai) · Length ("6 steps · 20 min") · Progress (Not
    started / a bar and "Step 3 of 6" / the green tick and "Finished on Nov 26") · Up next (the next plan lesson: opens
    its card in place; at the end, the plan's project).
  - steps: the built lesson's step names, folded to the first three with "All 6 steps" / "Fewer steps".
  - actions: ONE primary (white on dark, ink on light): the row's own label (`plans/lessonRow` lessonGate: Start
    lesson / Continue lesson / Start again) or why it can't start yet. Quiet: **Open video** (only with a checked
    YouTube id; `open:external`, the browser, never played here; "Open page" for a web lesson, as the Library preview),
    **Reset lesson** (#317's `menuModel.resetLesson`, two taps by `menuOptions.tapOutcome` with the click's count
    as LessonMenu passes it, only for a started or finished lesson the engine can find, and only when it lists
    `library.reset`). `AddToPlaylistSlot` renders nothing until #318's playlists land.
  - A fact with no data is left out, never guessed: a catalog lesson not built has no step names (only the count), a
    saved lesson no plan claims has no Passes when / Needs / Up next, "best run" isn't in the contract (left out).
- **View model** (`model.ts`, pure, tested): `cardFor(ref, sources)` for a plan ref `{kind: 'plan', planId, index}` or a
  library ref `{kind: 'library', id}`, from the catalog, the learner's PlanState, the LibraryItem and its `library.item`
  preview, the dashboard's finished lessons and the skill graph (mastered by id only). "What you'll build" is the
  catalog goal's last clause when it builds one thing ("... by writing a palindrome checker" -> "You'll write a
  palindrome checker."), else a one-sentence engine overview, else nothing.
- **Store** (`store.ts`): `openLessonCard(ref, {start?, opener?, fallback?})`, `closeLessonCard()`. One card at a time.
  Start: a plan lesson through the row's own `onStart` (PlanPage passes it), else `plans/store` startLesson / startPlan
  (plan `{id, index}`, the same code); a saved lesson through `library/store` `start(id, cont)` with `cont` only when
  it is in progress (the Home Continue rule; `test/libraryStart.test.ts` checks the call). Closes on lesson.ready, a
  page change (the page keys, a skill chip), a plan view change, the Library preview opening, a sheet or the setup flow.
- **Keys and focus** (`focus.ts` + `Host.tsx`): `role="dialog"`, `aria-modal`, labelled by its title. Focus lands on
  the primary (Close when it can't start); Tab and Shift+Tab wrap inside (window capture listener, as the plan
  dialogs); Esc closes; a press on the dim closes, a press in the card doesn't; focus goes back to the row that opened
  it (or its stand-in selector when a re-render replaced it, never into an inert page).
- **Motion**: rises 10 px from .97 and fades in on the house spring (`enter()`), out in 120 ms; with Reduce Motion
  only the fade (`cardMotion(reduced)`). The dim fades on `fade.slow` / `fade.out`. Theme and motion tokens only, so
  MIC-116 restyles it in `core/theme.ts` / `motionTokens.ts`.
- **A saved lesson the list doesn't have** (a Skills link by `pick.libraryId`, a click before `library.list`
  answers): the card asks `library:get` by its id (`model.cardPhase`), shows a skeleton in the same frame (the
  Library's placeholder rows, Close, no primary, no spinner) and then the card, which takes its place without a
  second rise. "That lesson isn't here any more." only once that answer failed or was empty and the list is back.
- **Mount**: `<LessonCardHost/>` once, last child of the shell root (`features/shell/Shell.tsx`, two lines).

## Entry points (each a small hook)
| Where | Before | Now |
|---|---|---|
| Plan page lesson table (`plans/PlanPage.tsx`) | row toggled the inline strip (LessonPreview) | row opens the card; LessonPreview and its state are gone; `aria-haspopup="dialog"` |
| App page, start plan's first lessons (`apps/AppPage.tsx`) | row opened the plan | row opens the card; the card's plan line still opens the plan, "The whole plan" stays |
| App page, Yours in <app> lessons | opened the Library preview | open the card (plan rows unchanged) |
| Library tables (`library/Library.tsx`, one line) | opened the preview pane (Detail) | open the card; row label "<title>. Lesson details." |
| Home Up next (`library/home/Page.tsx`) | plan lesson: filled the ask field; saved lesson: preview | both open the card |
| Skills table Lesson cell, peek lessons (`skills/flat/views.tsx`) | plain text | a link (`LessonCardLink`, stops at itself so the row's peek doesn't open) |

Left as they are on purpose: Home's Continue card, first-run Start here, short lessons and ask chips, the launcher, the
notch home (the Dec 1 NN demo path: `test/lessonCard.test.ts` checks none of them imports the card), the Library's
first-run "Or one short lesson" rows (they start in one click), Skills' Start / Continue / Open lesson buttons, the
plan page's Start plan, and the Detail pane for Sidebar Recent, Progress overview and window args.

## Decisions to confirm (Michael)
- Home Up next plan rows now start from the card with `plan: {id, index}` (startLesson), where the old click only put
  the goal in the ask field (its Enter sent `learn` without the plan ref).
- A saved lesson in progress shows **Continue lesson** and sends `continue: true`; the Detail pane's Start lesson was
  always fresh.
- The Library rows lose the full-pane preview (Detail): the card replaces that inspect click. Detail stays for the
  sidebar's Recent, Progress and window args (follow-up if you want the card there too).

## Contract
None changed. Optional later, each its own `contract:` commit: `library.item.build?: LessonBuild` (a real "what you'll
build" for built lessons), `library.item.prerequisites?` (Needs for saved lessons), `Progress.completed[].best?` (best
run), `PlanState.channel?` (the channel for pasted playlists).

## Core requests
_None._ (Shell.tsx is shell, not core: one import and one line.)

## Test
- `cd app && node --import tsx --import ./test/setup.mjs --test --test-force-exit test/lessonCard.test.ts test/planRowsClick.test.ts test/libraryStart.test.ts`
- Stage: `npm run dev:web -- --port 5823 --strictPort`, then
  `http://localhost:5823/?window=library&page=lessons&plan=intro-c&size=1440x900&appearance=light&clean`, click row 6
  (Strings). In progress (Arrays passed, step 3 of 6, built steps, Reset): add `&scenario=lesson-card`.
- Shots (headless Chromium only): `node app/agents/lesson-card-shots.mjs http://localhost:5823 app/agents/shots`
  (`before` as a third argument re-takes the old inline strip, `loading` only the skeleton card). It logs centering, Tab / Shift+Tab, Esc, focus back
  on the row, click inside / outside, and the Reduce Motion transform. Kill the server after (`lsof -i :5823`).
- Shots: `lesson-card-before-light-1440` (the old strip), `lesson-card-{light,dark}-{1280,1440,1728}`,
  `lesson-card-progress-{light,dark}-1440`, `lesson-card-all-steps-{light,dark}-1440`, `lesson-card-reduced-light-1440`,
  `lesson-card-library-light-1440`, `lesson-card-closed-light-1440`, `lesson-card-loading-light-1440` (the skeleton).

## Follow-ups
- After #343 lands: export `ARM_MS` from `library/menuOptions.ts` and use it in `lesson-card/Card.tsx` (today a copy
  of `library/LessonMenu.tsx` ARM_MS; LessonMenu.tsx and menuOptions.ts are left alone while #343 rewrites them).

## Notes
- Review round 1 (Nov 29): the Skills tests now assert the concrete lesson each link opens (a plan ref, a library id)
  and that the row still opens its peek and the peek's Continue still starts in one click; Host asks `library:get`
  for a library id the list lacks (skeleton, then card; gone only after a failed or empty answer); Reset passes the
  click count to `tapOutcome`; the Library row label says "Lesson details."; the text controls' hover fill comes from
  `surface.rowHover` (a `<style>` like `plans/ui` RowStyle; the old inline `background: none` also hid it); the
  lesson.ready test sends a payload core accepts, so the log stays clean. Only the skeleton shot is new; the other
  shots are unchanged (hover isn't in them).
- Review round 3 (Nov 29): the App page tests check the full plan ref (Start here plan, index, the row's own title) and
  a "Yours in" row opening its saved lesson card; the key listener lets go once the card is closed (no Tab pulled into
  the fading card, no Esc swallowed); the text controls' radius (`radius2.control`) and hover fade (`fade.tint`) are
  tokens; "Works in" names the app its glyph draws ("VS Code · Jupyter"), and a tool with no app gets no glyph. Only
  `lesson-card-library-light-1440` was re-shot (`node app/agents/lesson-card-shots.mjs <base> <out> library`).
- The headless shots' dim is real (pixels under it read 84,84,83 on the cream paper), even where a preview of the PNG
  looks undimmed.
- Rebase: #343 edits `Library.tsx` line 354 (the row this lane changes) and the store imports: a one-line conflict.
  #318 edits Library.tsx too. Use `capsFrom()` / `MENU_COPY` (never literals): #343 widens MenuCaps and renames the
  reset copy, and the card follows.

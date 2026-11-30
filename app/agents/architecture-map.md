# architecture-map

**Status:** built, in review round 1, Nov 29 (four lanes on the final design, `agents/architecture-map-design.md`, all
merged; round 1's findings fixed, see Notes) ·
**Branch:** `michael/app-architecture-map` (lanes: `arch/lane-a` .. `arch/lane-d`, merged by the integrator) ·
**Stage port:** 5824 (`?scenario=architecture-map`)
**Design review:** Adrian (UI/UX). **Do not merge** without Michael's yes (demo code freeze Mon Nov 30, noon PT).

| Lane | What | State |
|---|---|---|
| A: state | `arch-map/store.ts` (action bodies), `model.ts`, `wire.ts`, `bon.ts`, `test/archMap.test.ts` (model, store) | done, merged |
| B: drawing | `arch-map/index.tsx`, `ArchLayer.tsx`, `Board.tsx`, `Branch.tsx`, `geometry.ts`, geometry tests (the `Stroke.tsx` fallback went once `buddy/Reach.tsx` exported `Stroke`) | done, merged |
| C: hooks, data, stage | `diagrams/Firing.tsx` (`parts`), `drawer/LiveNet.tsx`, `drawer/Flyout.tsx`, `arch-map/FlyoutRow.tsx`, `test/firingParts.test.ts`, `mock/scenarios/architecture-map.json`, `~/miyagi/tools/playwright/arch-map-shots.mjs`, this brief | done, merged |
| D: engine and keys | `server/orchestrator/main.py` (code.locate beside the queue) + test, the NN-JSON anchor test, `src/main/features/arch-map.ts` (global Escape), `arch-map/keys.ts` | done, merged |

## Goal (Michael's words, condensed)
On the lesson's architecture diagram (the NN lesson's live network in the Diagram flyout), bon comes out onto the
diagram and circles one part at a time: the input x, hidden layer 1, the weights, hidden layer 2, the output. From each
part it draws a branch to where that part is made in nn.py, circles those lines and says what they do (<= 12 words).
Today the learner sees the diagram but can't tell which code makes which part. The diagram can also open larger, and on
a step about one topic (weights, the forward pass, backprop) it opens with only the related parts and code marked.

## Done looks like (part 1)
1. "Explain the diagram" on a step whose diagram has parts: a short tour, Next / Back, Esc ends. Clicking a part of the
   diagram shows just that part's branch.
2. The diagram opens larger (the board, its own layer at z 44, over the lesson panel's column), every part labelled,
   branches to the code.
3. Step-aware: a step names the parts it is about; the diagram opens with only those marked.
4. Data-driven: a step carries its diagram parts (id, label, where on the diagram, a code anchor by file + text or
   pattern, never a line number, and a one-line note). Hand-written for the NN lesson; no model calls. No parts data, or
   no VS Code: the diagram behaves exactly as today.
5. Reuse: bon's circle and branch (features/buddy), the engine's line-to-screen mapping (workspace.anchor_line +
   line_location, Accessibility / the VS Code companion), the lesson panel's Diagram flyout.

## Part 2 (own PR, after part 1 is ready)
A "Background" expander next to "Lesson overview": key ideas and terms, a short history, verified links only. Data per lesson.

## Owns
- `app/src/renderer/src/features/arch-map/**` (new feature: store, model, wire, bon, keys, layer, board, branch,
  geometry, FlyoutRow).
- Hooks, additive and byte-identical without parts: `features/diagrams/Firing.tsx` (`parts` prop),
  `features/drawer/LiveNet.tsx` (NetBody passes `useFiringParts(where)`), `features/drawer/Flyout.tsx` (ArchExpand,
  ArchExplain, null while the board is up).
- `app/src/main/features/arch-map.ts` (the global Escape while the board is open).
- `app/mock/scenarios/architecture-map.json`, `test/firingParts.test.ts`, `test/archMap.test.ts`.
- Engine: `server/orchestrator/code_locate.py` (built), the side-task routing fix in `main.py`, the NN lesson's parts in
  `demo/cache/lessons/text-nn-from-scratch.json` / `scripts/make_nn_demo.py` (nn3's focus, in the order shown: weights,
  update, loss), offline tests.
- Contract (already committed, cc867b77): `step.started` `diagramParts` / `diagramFocus`, `code.locate` -> `code.located`.

## Core requests
- **Adrian, `features/buddy/Reach.tsx` (made on this branch, needs your OK):** `export` on `type Drawn` and
  `function Stroke`, and an optional `keep` prop on `Stroke`: a kept stroke's tail never follows its head (the
  `follow` animation is skipped, and reduced motion doesn't start it at 1), so the branch stays drawn from the part to
  the code while the stop is up. Without `keep` (every one of bon's own marks) nothing changes. About 10 lines.
- **Adrian, brand call ("The buddy stroke", needs your sign-off in BRAND.md):** the rule today is ONE stroke from the
  island that holds a few seconds and fades. The map adds a second stroke (the branch) from the part's loop to the
  code (not from the island or bon), a note of up to 12 words beside the code loop (precedent: annotate's coach text,
  `COACH_TEXT_WORDS = 12`), and the loop, the branch and the note are held while the stop is shown (until Next, Back,
  a click, Done, Smaller view or Esc), not faded after a few seconds.
- **Adrian, design call:** the board covers the lesson panel while it is open (Done, Smaller view and Esc bring it back
  at once).
- **Michael, global Escape:** while the board is open, main binds `globalShortcut('Escape')` (the overlay window is not
  focusable, so `keyReaches()` never routes Esc to it). It is released on close, on `lesson.ended`, after 10 min and on
  quit; if Escape is taken it only warns. Esc does not reach VS Code (or any app) while the board is open. When main
  lets go on its own (the cap, `lesson.ended`) it broadcasts `arch-map:esc-released`, and the overlay asks it to let go
  once when it loads (a reload while the board was open).
- Post-demo, optional (`buddy/marks.ts`, `pointing.ts`, `Reach.tsx`, about 8 lines): a `Mark.held` flag, so the
  hidden duplicate loop at z 30 and the resting-pointer flight home go away.
- Already landed, acknowledge only: `common/wire.ts` KNOWN `code.located` + V2_COMMANDS `code.locate`,
  `main/engine.ts` NOT_REPLAYED `code.located` (5a381a1a).

## Notes
**DOM names every lane uses.** Firing: one transparent `<rect data-arch-el="layer:k|weights:k|weights">` per element,
on top of the drawing, and `data-arch-drawing` on its svg (only when `parts` is given). Board: `data-part="arch-board"`
(data-hit) with `arch-back`, `arch-next` (Next / Done), `arch-explain`, `arch-smaller`, `arch-close`, and the strip
`data-part="arch-strip"` carrying `data-arch-stop` / `data-arch-why`. Small flyout: `arch-explain-small`,
`arch-expand`. Strokes: `data-part="arch-strokes"` (click-through, not data-ui), one `data-arch-branch="<partId>"` per
branch, the note chip `data-part="arch-note"` (data-ui).

**Lane C (Nov 29):**
- `Firing` `parts` (`arch-map/types.ts` FiringParts). Without it the markup is byte-identical to before (hash in
  `test/firingParts.test.ts`). With it:
  - every band's edges and pulses (`weights:k`) and every column's neurons and x / y names (`layer:k`) sit in a
    `<g data-arch-g>` whose opacity is 1 when lit, `DIM` (0.3) when not, 0.6 while the pointer (or keyboard focus) is
    on it; lit undefined = all lit; `weights` lights every band.
  - `hot` (and the element under the pointer): rings in ink text at 1.75, band edges 30% stronger, its label 600.
  - Rects: `layer:k` = the column padded R+6 (the input / output column reaching its x / y name, clamped to the
    drawing); `weights:k` = the band, inset R+6 from each column, over both columns' height; **`weights` = the middle
    band's rect (it rings the middle band, design "Geometry")**, measure only. Drawn last, left to right (the tab
    order). Only with `onPart`: pointer cursor, role=button, tabIndex 0, aria-label from the labels (a band without its
    own label is named after `weights`), click / Enter / Space -> `onPart(el)`; `weights` never takes the mouse, so a
    click on band k is always `weights:k`. The svg's role becomes `group` then.
  - `wide`: no 588 cap; columns 168 apart (146 small) so "Hidden layer 1 / Weights / Hidden layer 2" fit on one row;
    each layer's label over its column, each band's (`weights:k`, else `weights` on the middle band) over the middle of
    its band, raised a row only if it would touch another; 12 px, ink label (ink text and 600 when hot); the "hidden k"
    caption goes only for a column that has a label. Row 0 sits 6 px above the highest point bon's loop round ANY
    element can reach (buddy `ringBox` plus its wobble and drift), so no loop runs through a label; the row check counts
    widths as if bold (a hot label). With `parts` the black card pins `data-theme="dark"` (the island's inks), so the
    labels and the hot ring stay light in the light appearance.
- `NetBody({ d, where = 'flyout' })`: the board can reuse it with `where="board"`.
- `FlyoutRow.tsx`: `ArchExplain` (sky OptionButton "Explain the diagram" + the hint) and `ArchExpand` (22 px round
  icon, Maximize2, "Larger view") render only while `connected`, `useArchAvailable()` and the flyout shows the live
  network drawn by Firing. Explain calls `openBoard(flyoutRect())` then `startTour()`; the icon `openBoard(flyoutRect())`.
  One `flyoutRect()`, the store's (the flyout's offset box: no stage scale, no slide-in transform).
- `Flyout.tsx`: returns null while `view === 'board'`; back from the board it fades in where it was (no slide).
- Scenario: lesson.ready carries `replay: true` so the stage opens on the lesson panel (no "Before you start" sheet).
  nn3 starts with the loop not yet pasted: `am-located-3` answers `update` and `loss` `not_in_file`, and the stage
  editor for nn3 has no loop. The mock replays the whole located answer for every `code.locate` (it can't see `reveal`),
  so there is no `off_screen` stop on the stage; that case is covered by lane A's model tests.
- Shots: `node ~/miyagi/tools/playwright/arch-map-shots.mjs 5824 app/agents/shots` (headless only) writes
  `architecture-map-{light,dark}-{1-flyout,2-tour-input,3-tour-weights,4-tour-output,5-click-hidden1,6-closed,7-step3-focus}.png`
  and `arch-map-shots.json` (data-parts present, strip stop / why, branches, store state, page errors per shot).

## Rules
Offline only, never Opus. lowercase miyagi; green only means passed; no red / yellow / blue, gradients, glows, emoji.
Calm copy. No visible windows on Michael's screen while testing (headless shots only). VS Code only.

**Review round 1 (Nov 29), fixed:**
- Focus follows `diagramFocus` ORDER (the order to show), in `focusIds` and in which part a click means. The step's
  focus view (`model.focusStops`) includes focus parts not in the file yet as stops with no branch (the strip shows
  "You write this in this step." and the step's lines), as long as one focus part is on screen with a rect (that
  decides the auto-open). nn3 "Write the training loop": weights, update, loss.
- A new stop needs a fresh read of its part (`store.unsettle`): a prefetch read before a scroll can't land the branch
  on Next, and answers to asks sent before the stop started no longer apply to it.
- The stop poll is capped (`model.pollDelay`): every 1.5 s for 20 s, then every 5 s, none after 2 min; a part not in
  the file only the first 20 s; a new stop or a click on a part starts it again.
- The probe no longer gives up while the flyout is open and not connected: every 3 s for 5 asks, then every 10 s; a
  `check.updated` for the step on screen probes too (1 s after the last), so code pasted with the flyout open shows
  the controls.
- The note below / above the code loop starts at the code's left (not the loop's, which reaches over the gutter); the
  code loop goes round the lines 3 px shorter than their pitch (`geometry.codeLoopRect`), so it stays off the next
  lines.

**Known limits:**
- Region-only parts (a `region` and no `element`) are not drawn yet: only element parts on the live network (Firing).
- The reveal (a stop whose lines aren't on screen) moves the VS Code caret to the anchor line: the companion's `/open`
  selects it. The learner's own scrolling is never undone after that (polls never reveal).

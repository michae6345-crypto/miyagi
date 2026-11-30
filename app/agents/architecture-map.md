# architecture-map

**Status:** building, Nov 29 (four parallel lanes on the final design, `agents/architecture-map-design.md`) ·
**Branch:** `michael/app-architecture-map` (lanes: `arch/lane-a` .. `arch/lane-d`, merged by the integrator) ·
**Stage port:** 5824 (`?scenario=architecture-map`)
**Design review:** Adrian (UI/UX). **Do not merge** without Michael's yes (demo code freeze Mon Nov 30, noon PT).

| Lane | What | State |
|---|---|---|
| A: state | `arch-map/store.ts` (action bodies), `model.ts`, `wire.ts`, `bon.ts`, `test/archMap.test.ts` (model, store) | in progress |
| B: drawing | `arch-map/index.tsx`, `ArchLayer.tsx`, `Board.tsx`, `Branch.tsx`, `Stroke.tsx` (fallback), `geometry.ts`, geometry tests | in progress |
| C: hooks, data, stage | `diagrams/Firing.tsx` (`parts`), `drawer/LiveNet.tsx`, `drawer/Flyout.tsx`, `arch-map/FlyoutRow.tsx`, `test/firingParts.test.ts`, `mock/scenarios/architecture-map.json`, `~/miyagi/tools/playwright/arch-map-shots.mjs`, this brief | done (see Notes) |
| D: engine and keys | `server/orchestrator/main.py` (code.locate beside the queue) + test, the NN-JSON anchor test, `src/main/features/arch-map.ts` (global Escape), `arch-map/keys.ts` | in progress |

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
  `demo/cache/lessons/text-nn-from-scratch.json` / `scripts/make_nn_demo.py` (no data change needed), offline tests.
- Contract (already committed, cc867b77): `step.started` `diagramParts` / `diagramFocus`, `code.locate` -> `code.located`.

## Core requests
- **Adrian, `features/buddy/Reach.tsx`:** `export` on `function Stroke` (one word), so the board's strokes are exactly
  bon's. Until then lane B draws with a local copy (`arch-map/Stroke.tsx`), which can drift.
- **Adrian, brand call ("The buddy stroke"):** a second stroke from the part's loop to the code (not from the island
  or bon); a note of up to 12 words beside the code loop (precedent: annotate's coach text, `COACH_TEXT_WORDS = 12`).
- **Adrian, design call:** the board covers the lesson panel while it is open (Done, Smaller view and Esc bring it back
  at once).
- **Michael, global Escape:** while the board is open, main binds `globalShortcut('Escape')` (the overlay window is not
  focusable, so `keyReaches()` never routes Esc to it). It is released on close, on `lesson.ended`, after 10 min and on
  quit; if Escape is taken it only warns. Esc does not reach VS Code while the board is open.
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
    caption goes only for a column that has a label. Labels sit 10 px above the rects so a ring clears them.
- `NetBody({ d, where = 'flyout' })`: the board can reuse it with `where="board"`.
- `FlyoutRow.tsx`: `ArchExplain` (sky OptionButton "Explain the diagram" + the hint) and `ArchExpand` (22 px round
  icon, Maximize2, "Larger view") render only while `connected`, `useArchAvailable()` and the flyout shows the live
  network drawn by Firing. Explain calls `openBoard(flyoutRect(..))` then `startTour()`; the icon `openBoard(rect)`.
  `flyoutRect(el?)` (exported) measures the flyout in overlay-window coordinates (buddy `frame()`).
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

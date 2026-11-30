# Architecture map: scores and final design

The three designs were checked against the worktree at `/Users/tripi/sand hacks/sandhacks-tutor/.claude/worktrees/michael-app-architecture-map` (HEAD 4cee1879).

**What I confirmed in the code**
- The engine side is already committed:
  - cc867b77: the contract.
  - 9d9056e1: `code_locate.py`, `step_fields`, and `diagram_parts` / `diagram_focus` in the lesson JSON. Every anchor matches the step code exactly.
  - 5a381a1a: `wire.ts` KNOWN / V2_COMMANDS and `engine.ts` NOT_REPLAYED.
  - 4cee1879: the capability test.
  - (a) is wrong to call the wire lines "uncommitted".
- **Engine gap is real.** In `server/orchestrator/main.py:2050-2052`, the side-task branch lists V2/SKILL/PLAN/ASSIST/AMBIENT/SELECTION but not `CODE_INSTANT`. So `code.locate` waits in the queue behind builds and checks.
- **Esc never reaches the Electron overlay.** `core/keys.ts:50` `keyReaches()` returns false for `dismiss` on route `overlay`, because the overlay window is `focusable: false`. Both (a) and (c) rely on "today's Esc", which only works in the browser stage. Only (b) handles this, with a global Escape bound in `src/main/features` (same pattern as `presenter.ts`). Main features are auto-discovered by the glob at `main/index.ts:554`.
- **The flyout is about opaque.** `Flyout.tsx` uses `glass.bg` plus an inset shadow of the same colour, so bon's own loop at `buddy-reach` z30 is hidden under the flyout or board. Layers: drawer z40, annotate z48, explain-select z49, buddy body z55.
- **Buddy exports:** `buddy/Reach.tsx` `Stroke` is not exported. `frame()` is. `buddy/index.tsx` exports `annotate`, `pointAt` and `usePointing`. `show` and `fade` are imported directly from `buddy/pointing`, as `ambient/point.ts` already does.
- **When a mark counts as reached:** a pointer resting on a mark only counts if it was first seen outside it (`createReach`). A mousedown inside the current mark does count.
- **The mock answers `reqId: "mock"`.** It can't echo the app's reqIds.
- **`Firing.tsx`:** COL 146, ROW 54, R 17, `maxWidth: 588`, columns labelled "hidden k".
- **Diagram store:** `diagrams/store.ts` closes the diagram on `step.started`, on `dismiss` and on any island card.

---

## Scores

Weights: Demo 35%, Degrade 25%, Build 25%, Brand and reuse 15%.

| Design | Demo | Degrade | Build | Brand/reuse | Weighted |
|---|---|---|---|---|---|
| **(a) Overlay connectors** | 8 | 7 | 7 | 8 | **7.50** |
| (b) Center card | 6.5 | 9 | 5 | 7 | 6.85 |
| (c) Mix (board plus real branches) | 7.5 | 8.5 | 5.5 | 6.5 | 7.10 |

- **(a) wins.** Branches land on the real nn.py lines. It keeps the flyout path learners already use. Its clip rules are honest, its tour slots are generic, and it found the routing gap. It loses points because Esc is broken in Electron, it puts the expanded card inside `Flyout.tsx` (a bigger diff on the demo path), and its 1.5 s poll draws without checking that two reads agree.
- **(b)** degrades best and caught the Esc problem. But the branch ends at a copy of the code inside a card that covers VS Code. That misses the acceptance wording "matching code lines in VS Code". It also adds a contract change (`text` / `sources`), a JS port of `anchor_line`, and a code-well renderer, which is the most to build.
- **(c)** has the best safety rule: draw only after two reads agree, and wait at least 1.1 s after a reveal. It also places the board in its own layer. Against it:
  - It moves `buddy-reach` from z30 to z46 globally, which changes every bon loop days before the freeze.
  - Its passive branches don't start from bon, which strains the brand rule for the stroke.
  - It also gets Esc wrong.

---

## Final design

Start from (a), and take from the others:
- from (c): the board in its own arch-map layer, the two-reads-agree rule, the board's left edge placed from the code rects, and the "You write this in this step." snippet taken from `step.code`;
- from (b): the global Escape while open, step-focus dimming inside the small flyout, and a fallback where the board draws the part loop itself if bon doesn't land.

### UX flow

1. **Probe.** On `step.started` with `diagramParts`, and again on every flyout open (then every 3 s while open, at most 5 times), arch-map sends one `code.locate` for all parts that have `code`, without reveal.
   - The step counts as **connected** when at least one part has a `line` and also has either a `rect` or a reason of `off_screen` / `file_not_active`.
   - If it isn't connected, there are no parts, the capability is missing, or the tab shown isn't the live network, nothing below happens. Firing receives no props, so the flyout renders exactly as today.
2. **Small flyout, connected.** Three additions:
   - A sky OptionButton "Explain the diagram" under the drawing.
   - A neutral round icon button (Maximize2, aria "Larger view") left of the close button.
   - Clickable columns and edge bands with a pointer cursor; hover lifts the element.
   - If the step has `diagramFocus`, elements outside the focus draw at 30%.
   - No strokes are drawn in the small flyout. Any tour, part click or expand opens the board first, because bon's 54 px body is about the width of the gap between columns in the small view.
3. **Board (larger view).**
   - The flyout gives way to a board drawn in arch-map's own layer. The board grows from the flyout's measured rect with one spring (transform only; with reduced motion it fades in place).
   - It uses the same glass, header, `DiagramTabs` and NetBody as the flyout, with Firing in `wide` mode: every column and the middle band carries its label from the data.
   - The flyout returns null while the board is up. `useDiagram.open` stays true, so every existing close rule still applies.
4. **Tour ("Explain the diagram").**
   - Stops: the first part for each element slot, in data order (`layer:k`; `weights` and `weights:k` share one slot). For the NN lesson that is Input x, Hidden layer 1, Weights, Hidden layer 2, Output y.
   - At each stop:
     1. The other elements dim to 30%.
     2. bon flies to the part, through buddy `show()` with mark id `arch:<step>:<part>:<n>`, a fresh askId and a 30 s hold.
     3. **Stroke 1:** bon's loop round the part. arch-map draws it from bon's perch point using exactly the inputs `ReachLayer` uses, so the hidden z30 duplicate lines up underneath it.
     4. **Stroke 2:** the branch. It starts at 0.85 of stroke 1's draw time, from the part's loop out of the board's left edge into VS Code, and loops the exact lines.
     5. The note (12 words or fewer) fades in beside those lines.
   - Strip at the bottom of the board: label, "2 of 5", Back (QuietButton), Next (the one PrimaryButton; it reads "Done" on the last stop).
   - Next prefetches the following stop's locate.
5. **Locate per stop.**
   - The stop sends `code.locate {parts:[that part], reveal: partId}`. If the lines are off screen, the engine scrolls VS Code through the companion (preserveFocus) and measures again.
   - Stroke 2 is drawn only when two reads agree within 6 pt per edge, and the later read was requested at least 1.1 s after any reveal. The probe counts as the first read, so the first branch usually lands while bon is still flying.
   - While a part is shown, a poll every 1.5 s (no reveal, this part only) follows the lines. If they move more than 6 pt or lose their rect, the branch comes off (the tail runs up to the head) and redraws once two reads agree again.
6. **Click a part** (on the board, or in the small flyout, which opens the board first): just that part's bon, loop, branch and note. If several parts share the element (`layer:3` is output, error, loss and test-out), the focus part wins, otherwise the first in data order. During a tour the click jumps to that stop.
7. **Step-aware first open.**
   - On the first open of a step with `diagramFocus` where at least one focus part is connected and on screen, the board opens at once with only the focus elements lit.
   - bon shows the found focus parts: one part is a single view, several make a short tour of just those. Focus parts not yet in the file are skipped.
   - If no focus part is found yet (nn2 and nn5 before pasting), the flyout opens small with focus dimming only.
   - Later opens of the same step open small.
8. **Ending.**
   - **Done:** the tour ends, bon flies home, and the board stays.
   - **Smaller view:** everything drawn comes off and the flyout comes back.
   - **Esc** (global while the board is open; a window keydown on the stage), the close button, the Diagram toggle, a step change, `step.passed`, an island card, `lesson.ended`, `reset`: everything ends. arch-map fades only marks whose ids start with `arch:`, then calls `closeDiagram()`.
9. **No branch.** If a stop can't place its lines honestly, bon and the part loop still show. The strip carries the note plus one reason line, and for `not_in_file`, the lines from this step's own code when the anchor is in `step.code`.

### Geometry (1440x900, VS Code with the Explorer closed, panel docked right)

- **Lesson panel:** x 1064-1424, top 52.
- **VS Code:** x 0-1048. With the Explorer closed, code text starts about x 112; the longest nn1 line ends about x 592.
- **Small flyout (unchanged):** fallback place about x 664-1084, top = max(52, islandBottom + 12).
- **Board** (`geometry.boardRect`), fixed at open and never resized while open:
  - right = panel right (1424);
  - left = clamp(codeRight + 72, flyout.x, 1424 − 480), where codeRight is the right edge of the probe's located rects (with no rects, left = flyout.x);
  - top = the flyout's top; height hugs the content, capped at workArea bottom − 16;
  - at the demo this is x 664-1424 (760 wide). It covers the lesson panel, never the code.
- **Firing in the board:** wide (no 588 cap), about 1.2× the natural size. Hit and measure rects with `data-arch-el`:
  - `layer:k`: the column's bbox, including its x / y name;
  - `weights:k`: the band between columns k and k+1, inset by R + 6 at each end;
  - `weights`: rings the middle band and lights all bands.
  - Rects are read with `getBoundingClientRect`, mapped with `buddy/Reach.frame()` (undoes the stage's scale), plus `layout.origin` for bon's screen-point mark. They are read on rAF only while the board animates (and for 400 ms after), then on a ResizeObserver.
- **Stroke 1:** `reach(from = trip.body, ringRect, markKey, heading = center − body, screen)`. If bon hasn't perched within 1.2 s, it starts 18 px above the ring's top center, heading down.
- **Stroke 2:** `reach(from, codeRect, 'arch-code:'+id, heading, screen)`.
  - The input column (nothing lit to its left) leaves from the ring's left-middle, heading (−1, 0).
  - Every other part leaves from the ring's top center, heading (−0.85, −0.5), arcs over the dimmed columns, crosses the board's left edge near y 120-200, and drops into the code.
- **Code rect check** (`clipCode`); every rule must pass:
  - at least 50% on this display;
  - inside the VS Code window rect (`useEditorLayout`);
  - not within 8 pt of the board;
  - w ≥ 20;
  - h / lines between 14 and 40 (otherwise only part of the span is visible: treat it as off_screen).
- **Note chip:** the annotate TextBox look (island black, 13 px, 2 lines, `data-ui`, width min(260, room)).
  - Right of the code loop when at least 200 px is free before board.x − 8 (the h1, h2 and return lines).
  - Otherwise `annotate/geometry.textSpot` below or above the loop, clear of the branch spine (the X/y and W1..b3 lines).
  - Never over the gutter.
- **z-order:**

  | Layer | z |
  |---|---|
  | spotlight | 10 |
  | buddy-reach (hidden under the board, path coincident with ours) | 30 |
  | drawer: panel, small flyout | 40 |
  | **arch-map: board, then one svg of strokes, then note chips** | **44** |
  | annotate | 48 |
  | explain-select | 49 |
  | island | 50 |
  | bon's body | 55 |

  Strokes are click-through and not `data-ui`, so the engine still reads the code under them. The board is `data-hit`.

### Copy

- Explain the diagram
- Larger view / Smaller view (aria and title of the icon button)
- Click a part to see its code. (small and board, when not touring)
- Back · Next · Done · {n} of {total}
- {file} · line {n} / {file} · lines {a}–{b}
- Not in {file} yet.
- You write this in this step. (plus up to 6 lines from `step.code`)
- Scrolled out of view in {file}.
- Open {file} in VS Code to see it.
- Can't see VS Code right now.
- Part labels and notes come from the lesson data only.

---

## Contract (unchanged: already committed in cc867b77; no new fields)

```ts
// shared/contracts/events.ts
export interface CodeAnchor { file: string; match: string; lines?: number; until?: string }   // match: literal, then regex (anchor_line); span ≤ CODE_SPAN_MAX 20
export interface DiagramPart { id: string; label: string; note: string; element?: string; region?: { x: number; y: number; w: number; h: number }; code?: CodeAnchor }
  // element: 'layer:<k>' | 'weights:<k>' | 'weights'; region 0..1 on the drawing; label ≤ 3 words; note ≤ 12 words
step.started += { diagramParts?: DiagramPart[]; diagramFocus?: string[] }
AppCommands["code.locate"] = { reqId: string; parts: { id: string; code: CodeAnchor }[] /* ≤ CODE_LOCATE_MAX 12 */; reveal?: string }
EngineEvents["code.located"] = CodeLocated { reqId: string; parts: LocatedPart[] }
export interface LocatedPart { id: string; line?: number; endLine?: number; rect?: {x,y,w,h} /* screen pt */;
  reason?: 'not_in_file'|'off_screen'|'file_not_active'|'no_editor'|'no_lesson'|'unavailable'; direction?: 'up'|'down' }
```

```python
# shared/contracts/events.py
CODE_SPAN_MAX = 20; CODE_LOCATE_MAX = 12
class CodeAnchor(_Model): file: str; match: str; lines: int | None; until: str | None
class DiagramRegion(_Model): x, y, w, h
class DiagramPart(_Model): id; label; note; element: str | None; region: DiagramRegion | None; code: CodeAnchor | None
StepStarted.diagramParts: list[DiagramPart] | None; StepStarted.diagramFocus: list[str] | None
class CodeLocate(_Model): reqId: str; parts: list[LocateAsk] (max CODE_LOCATE_MAX); reveal: str | None
class LocatedPart(_Model) / class CodeLocated(_Model)   # as TS
# lesson JSON (snake): step.diagram_parts / step.diagram_focus  ->  code_locate.step_fields()  ->  camel on step.started
```

App conventions (documented in the brief, not in the contract):
- reqId is `arch:<n>`. The store accepts only reqIds it has sent and keeps the newest answer. Stage only: `"mock"` answers the oldest pending request.
- Tour order is the first part per element slot, in data order.
- A click on a shared element picks the focus part, otherwise the first.

---

## Engine

- **Module:** `server/orchestrator/code_locate.py`, class `CodeLocate`. Already built, with 16 tests in `tests/test_code_locate.py`. Commands: `handle("code.locate", p, reply)` → `locate(asks, reveal)` → `_measure_all` (in a thread, `line_location` for the first and last row: AX, else E6 OCR) → `_reveal` (`session.workspace.goto`, preserveFocus) → sleep 0.45 s → measure again → reply to the asking socket only. Never logged, never replayed.
- **Fix (lane D, one line plus a test).** `main.py:2050-2052` side-task condition: add `or raw.get("type") in CODE_INSTANT`. The new test asserts that `code.locate` is answered while a slow queued command is still running.
- **Lesson data** (`demo/cache/lessons/text-nn-from-scratch.json`, generated by `scripts/make_nn_demo.py`; edit both together). Verified: every anchor below appears literally in the step code, and every note is 12 words or fewer. **No data change is needed.**

  Every step lists these five architecture parts first (the tour slots):

  | id | label | element | code (`file: nn.py`) | note |
  |---|---|---|---|---|
  | input | Input x | layer:0 | match `X = np.linspace`, until `y = np.sin(X)` | 50 x values from -π to π, and their targets sin(x). |
  | hidden1 | Hidden layer 1 | layer:1 | match `h1 = np.tanh(` | Four tanh neurons: x times W1, plus b1. |
  | weights | Weights | weights | match `W1 = np.random.randn`, until `b3 = np.zeros` | Random starting weights, and a zero bias for each layer. |
  | hidden2 | Hidden layer 2 | layer:2 | match `h2 = np.tanh(` | Four more tanh neurons, fed by h1 through W2. |
  | output | Output y | layer:3 | match `return h1, h2, h2 @ W3` | No tanh here: y is h2 times W3, plus b3. |

  - **nn1** (Build the network): the five parts only. `diagram_focus`: none, so the whole network is lit.
  - **nn2** (Backprop): the five parts, plus the parts below. `diagram_focus: ["error","back-w3","back-w2","grads"]`.

    | id | label | element | match | note |
    |---|---|---|---|---|
    | error | Output error | layer:3 | `d_out = 2 * (out - y)` | How far each answer is from sin(x). |
    | back-w3 | Back through W3 | weights:2 | `d_h2 = d_out @ W3.T` | The error flows back through W3, times tanh's slope. |
    | back-w2 | Back through W2 | weights:1 | `d_h1 = d_h2 @ W2.T` | Then back through W2 to hidden layer 1. |
    | grads | Gradients | weights | `return h2.T @ d_out` | One gradient for every weight and bias. |

  - **nn3** (Write the training loop): the five parts, plus the parts below. `diagram_focus: ["weights","update"]`.

    | id | label | element | code | note |
    |---|---|---|---|---|
    | update | Weight update | weights | match `W3 -= lr * dW3`, until `b1 -= lr * db1` | Every epoch moves each weight and bias a little downhill. |
    | loss | Loss | layer:3 | match `loss = np.mean((out - y) ** 2)` | How wrong the outputs are: the mean squared error. |

  - **nn5** (Test it): the five parts, plus the parts below. `diagram_focus: ["learned","test-in","test-out"]`.

    | id | label | element | code | note |
    |---|---|---|---|---|
    | learned | Learned weights | weights | match `for name, w in (("W1", W1)`, lines 2 | Prints every weight and bias it learned. |
    | test-in | Test inputs | layer:0 | match `h1, h2, out = forward(np.array(` | Three test inputs: -π/2, 0 and π/2. |
    | test-out | Its answers | layer:3 | match `print((np.round(out, 1)` | Rounded answers: a trained network prints -1, 0, 1. |

---

## App (files and responsibilities)

All under `app/src/renderer/src/features/` unless noted.

| File | Responsibility |
|---|---|
| `arch-map/index.tsx` | NEW. `defineFeature({ id:'arch-map', overlayLayers:[{ id:'arch-map', z:44, Component: ArchLayer }] })`; imports `./wire`, `./keys`. Sorts after `annotate`, so the drawer→diagrams→cards load cycle is already resolved. Never imported by a store module. |
| `arch-map/store.ts` | NEW. Zustand `useArchMap`: `connected`, `located[id]{line,endLine,rect,reason,direction,at,prev,stable}`, `pending` reqIds, `lastRevealAt`, `view: 'small'\|'board'`, `boardRect`, `mode: 'off'\|'tour'\|'one'`, `tour{ids,i}`, `one`, `n`, `autoShown: Set<stepId>`. Actions: `probe`, `openBoard(fromRect)`, `closeBoard`, `startTour`, `next`, `back`, `showPart`, `end`. Selectors: `useFiringParts()` (props for Firing), `useArchAvailable()`. Parts, focus and code are read from `useLesson().step`, not copied. |
| `arch-map/model.ts` | NEW, pure. `tourIds`, `focusIds`, `partForElement`, `litElements`, `connected(located)`, `stable(prev, cur, lastRevealAt)` (6 pt, 1.1 s), `stepSnippet(stepCode, anchor)` (literal substring only, then `until` / `lines`, at most 6 lines), `reasonLine`. |
| `arch-map/wire.ts` | NEW. `cmd('code.locate')` only if `canSend`; `onMessage('code.located')`; `step.started` (ignore `replay`) / `step.passed` / `lesson.ended` / `onUi('reset'\|'dismiss')` → `end`; `useDiagram` subscribe: open plus live network → `probe` and the first focus open; open false or another tab → `end`. 1.5 s poll of the shown part while shown; prefetch of the next stop. |
| `arch-map/geometry.ts` | NEW, pure. `boardRect`, `clipCode`, `branchFrom`, `noteSpot`, `elementRing`. |
| `arch-map/ArchLayer.tsx` | NEW. Renders `<Board/>` when the view is board, then one svg of `<Branch/>` and the note chip. `useElementBoxes()` reads `[data-arch-el]`. Data attributes for checks: `data-arch-shown`, `data-arch-why`. |
| `arch-map/Board.tsx` | NEW. The glass board (Flyout's header pattern, `DiagramTabs`, `SafeDiagram` > Firing wide with parts), FLIP from the flyout's rect, the strip (Back / n of N / Next or Done; the reason line and snippet when there is no branch), the close button, `data-hit`, `data-part='arch-board'`. |
| `arch-map/Branch.tsx` | NEW. Stroke 1 and stroke 2 drawn with buddy's exported `Stroke` (fallback: `arch-map/Stroke.tsx`, a copy of about 60 lines). If bon hasn't perched within 1.2 s, the loop starts above the ring. |
| `arch-map/bon.ts` | NEW. `pointPart(id, rect, stepId)` / `pointAway()` using buddy `show` / `fade` (the `ambient/point.ts` pattern, ids starting `arch:`). |
| `arch-map/FlyoutRow.tsx` | NEW. `<ArchExplain/>` (button plus hint) and `<ArchExpand/>` (icon); both render null unless the step is connected. |
| `arch-map/keys.ts` | NEW. Stage: window keydown Escape while the board is open. Electron: `bridge.invoke('arch-map:esc', on)` and `bridge.onFeature('arch-map:esc')` → `end()` + `closeDiagram()`. |
| `diagrams/Firing.tsx` | HOOK. Optional `parts?: { lit?: string[]; labels?: Record<string,string>; onPart?(el: string): void; wide?: boolean }`. Transparent `data-arch-el` rects, 30% for elements not lit, labels from data in wide mode, no 588 cap in wide mode, `data-arch-drawing` on the svg. Without `parts`: byte-identical output (tested). |
| `drawer/LiveNet.tsx` | HOOK (about 3 lines). `NetBody` passes `parts={useFiringParts()}`. |
| `drawer/Flyout.tsx` | HOOK (about 8 lines). `<ArchExpand/>` before the close button, `<ArchExplain/>` under NetBody, and `if (useArchMap(s => s.view === 'board')) return null`. |
| `app/src/main/features/arch-map.ts` | NEW main feature. `ctx.handle('arch-map:esc', on)` registers or unregisters `globalShortcut('Escape')`, which broadcasts `arch-map:esc`. Released on off, on `lesson.ended`, after a 10 min cap and on will-quit. If the key is taken it only warns. |
| `buddy/Reach.tsx` | CORE REQUEST: `export` on `function Stroke` (one word). |
| `app/mock/scenarios/architecture-map.json` | EXTEND. Located segments for nn3 (input / hidden1 / weights / hidden2 / output with rects; update and loss `not_in_file`), one `off_screen` stop, and `engine.hello` listing `code.locate`. |

---

## Degrade table

| Situation | Behaviour |
|---|---|
| No `diagramParts`, no `code.locate` capability, or the tab isn't the live network | Exactly today: no controls, Firing gets no props, no probe. |
| VS Code closed or not connected (`no_editor` / `no_lesson`), or nn.py has none of the anchors | Not connected, so exactly today. Re-probed on open (every 3 s, at most 5 times). |
| Part not in the file (`not_in_file`) | bon and the part loop show, no branch. Strip: note + "Not in nn.py yet.", or "You write this in this step." + snippet from `step.code`. |
| Lines scrolled away | The stop reveals them (the companion scrolls, focus unchanged) and measures again. The branch waits for two agreeing reads at least 1.1 s after the reveal. Still off screen: "Scrolled out of view in nn.py." + "nn.py · lines a–b". |
| Another file in front | No branch, no switching. "Open nn.py in VS Code to see it." |
| AX/OCR can't tell, or reads disagree | No branch. "Can't see VS Code right now." The poll can still bring the branch in. |
| Code rect under the board, off this display, outside the VS Code window, or only part of the span visible | No branch (`clipCode` returns undefined). Reason line plus line numbers. |
| Learner scrolls or types while a branch is up | Within about 1.5 s the branch comes off. It redraws once two reads agree. |
| bon doesn't perch within 1.2 s, or stands down | arch-map draws the part loop from above the ring. Everything else is the same. |
| Pointer rests on the shown part (bon's "reached") | bon goes home. The strokes and note stay. Next, Back or a click sends a new mark id. |
| Engine annotate or spotlight mid-tour | bon serves it. Our strokes stay. Next re-sends the stop. |
| Esc in Electron and Escape is taken | The close button, Done and Smaller still end everything. |
| Island card, step change, `step.passed`, lesson end, reset | Existing `closeDiagram` rules close it. arch-map ends and fades only `arch:` marks. |
| Reduced motion | No grow, no flight, no draw-on: things fade in place. |

---

## Test plan

- **Offline unit tests** (run alone: `cd app && node --import tsx --import ./test/setup.mjs --test test/archMap.test.ts`):
  - model: `tourIds` on nn1/nn3 data, `focusIds`, `partForElement` (focus wins), `litElements('weights')`, `connected` (`no_editor` only → false), the `stable` rule (6 pt, 1.1 s after a reveal), `stepSnippet`;
  - geometry: `boardRect` at 1440 with codeRight 592 / 832 / none, `clipCode` (under the board, off the display, partial span, outside the editor), `branchFrom`, `noteSpot`;
  - store: unknown reqId dropped, newest wins, `end` on close / step / dismiss / card;
  - `test/firingParts.test.ts`: Firing renders identical markup without `parts`.
- **Engine:** `pytest server/orchestrator/tests/test_code_locate.py`, plus the new routing test in `main.py` (`code.locate` answered beside a blocked queue), plus one assertion that every anchor in the NN JSON resolves in its step's code (or in an earlier step's code, for the architecture parts).
- **Stage:** `cd app && npm run dev:web -- --port 5824`, `?scenario=architecture-map`. Check:
  - the probe gates the controls;
  - the Diagram toggle (⌥D);
  - Explain the diagram: 5 stops, Back and Next;
  - clicking the input column;
  - Esc on the stage;
  - nn3 focus first open;
  - an `off_screen` stop shows the reason line and no branch.
- **Headless shots** (Playwright headless only; no windows on Michael's screen), with a fake nn.py editor injected at the mock rects, written to `app/agents/shots/architecture-map-*.png`:
  - the small flyout with the controls;
  - the board on nn3 focus;
  - tour stops 1, 3 and 5;
  - clicking a part;
  - a `not_in_file` stop;
  - light and dark.
- **One live check after the engine restart:** branch accuracy on nn.py, reveal on a scrolled file, global Esc bound and released, CPU while the poll runs.

---

## Implementation lanes (non-overlapping ownership)

| Lane | Owns | Interface / order |
|---|---|---|
| **A: state** | `arch-map/store.ts`, `model.ts`, `wire.ts`, `bon.ts`, `test/archMap.test.ts` (model and store parts) | First 30 min: freeze the store and selector types (`useArchMap` shape, `useFiringParts()` returning `{lit, labels, onPart, wide}`, `useArchAvailable()`). Push early. |
| **B: drawing** | `arch-map/index.tsx`, `ArchLayer.tsx`, `Board.tsx`, `Branch.tsx`, `Stroke.tsx` (fallback), `geometry.ts`, geometry tests, Core request for the `Stroke` export | Builds on A's types. Reads `[data-arch-el]` that lane C provides. |
| **C: hooks, data, stage** | `diagrams/Firing.tsx`, `drawer/LiveNet.tsx`, `drawer/Flyout.tsx`, `arch-map/FlyoutRow.tsx`, `test/firingParts.test.ts`, `app/mock/scenarios/architecture-map.json`, the shot script, `app/agents/architecture-map.md` | Agrees on the `data-arch-el` ids and the Firing `parts` prop with B in the first hour. Only shared surface: imports from A's selectors. |
| **D: engine and keys** | `server/orchestrator/main.py` (routing fix) + routing test, the NN-JSON anchor test, `app/src/main/features/arch-map.ts`, `arch-map/keys.ts` | Land first (about 1 h). Restart the engine as soon as the fix lands. `keys.ts` calls `useArchMap.getState().end()` and `closeDiagram()`. |

Rough estimate: 10-11 hours against the Mon 10am PT review-ready bar. Integration and branch-routing tuning in the shots take the longest.

---

## Risks

1. **Global Escape** steals Esc from VS Code while the board is open. It is bound only while the board is open, with a 10 min cap and released on end and on quit. If release fails, Esc is eaten system-wide until the next lesson end.
2. **AX row accuracy:** word wrap or folds put a ring on the wrong line, and the app can't detect it. The two-reads rule protects against lag but not against folds. Demo setup: word wrap off, no folds, Explorer closed (⌘B), nn.py scrolled to the top.
3. **Lock contention and lag:** the probe measures up to 9 parts × 2 rows under one lock. Poll only the shown part. Prefetch only the next stop.
4. **The board covers the lesson panel** while open. This is a design call for Adrian. Done, Smaller and Esc restore it at once.
5. **Long branches** from Hidden layer 2 and Output y cross the drawing (up to about 1,000 px). Dimming to 30% and the upward route keep them legible. Tune in the shots.
6. **bon's "reached" rule** sends it home if the presenter rests the pointer on the part. Rehearse with the pointer kept on the strip. The post-demo fix is a buddy hook.
7. **Demo state:** any island card closes everything. Demo on nn3 with the loop not yet pasted, so the step can't pass mid-tour.
8. **Load-order cycle:** never import arch-map from a store module, and check that `dev:web` boots.
9. **Schedule:** Firing and Flyout are shared files. Keep their hooks additive and byte-identical without props, and rebase early.

---

## Core requests for Adrian

1. `features/buddy/Reach.tsx`: `export` on `function Stroke` (one word), so arch-map draws the exact bon stroke. The fallback is a local copy, which could drift.
2. Brand call under "The buddy stroke":
   - a second stroke that leaves the part's loop toward the code (not from the island or bon);
   - a note of up to 12 words beside the code loop (precedent: `COACH_TEXT_WORDS = 12`, annotate's coach text);
   - the board covering the lesson panel.
3. Post-demo, optional, about 8 lines in `buddy/marks.ts`, `pointing.ts` and `Reach.tsx`: a `Mark.held` flag. ReachLayer skips its loop for that mark, `usePointer` ignores it for "reached", and `timedMarks` excludes it. This removes the hidden duplicate loop at z30 and the resting-pointer flight home.
4. Already landed, acknowledge only: `common/wire.ts` KNOWN `code.located` + V2_COMMANDS `code.locate`, and `main/engine.ts` NOT_REPLAYED `code.located` (5a381a1a).
5. FYI: `tips/gate` floor check doesn't know about the board. A first-time tip at z70 could show over it. Low risk on the demo machine.
# architecture-map

**Status:** claimed Nov 29 (design first) · **Branch:** `michael/app-architecture-map` · **Stage port:** 5824 (`?scenario=architecture-map`)
**Design review:** Adrian (UI/UX). **Do not merge** without Michael's yes (demo code freeze Mon Nov 30, noon PT).

## Goal (Michael's words, condensed)
On the lesson's architecture diagram (the NN lesson's live network in the Diagram flyout), bon comes out onto the
diagram and circles one part at a time: the input x, hidden layer 1, the weights, hidden layer 2, the output. From each
part it draws a branch to where that part is made in nn.py, circles those lines and says what they do (<= 12 words).
Today the learner sees the diagram but can't tell which code makes which part. The diagram can also open larger, and on
a step about one topic (weights, the forward pass, backprop) it opens with only the related parts and code marked.

## Done looks like (part 1)
1. "Explain the diagram" on a step whose diagram has parts: a short tour, Next / Back, Esc ends. Clicking a part of the
   diagram shows just that part's branch.
2. The diagram opens larger (design call), every part labelled, branches to the code.
3. Step-aware: a step names the parts it is about; the diagram opens with only those marked.
4. Data-driven: a step carries its diagram parts (id, label, where on the diagram, a code anchor by file + text or
   pattern, never a line number, and a one-line note). Hand-written for the NN lesson; no model calls. No parts data, or
   no VS Code: the diagram behaves exactly as today.
5. Reuse: bon's circle and branch (features/buddy marks.ts), the engine's line-to-screen mapping (workspace.anchor_line
   + line_location, Accessibility / the VS Code companion), the lesson panel's Diagram flyout.

## Part 2 (own PR, after part 1 is ready)
A "Background" expander next to "Lesson overview": key ideas and terms, a short history, verified links only. Data per lesson.

## Owns (planned, refined after the design panel)
- `app/src/renderer/src/features/arch-map/**` (new feature), small hooks in `features/diagrams/*` (part hit regions on
  the network drawing) and `features/drawer/Flyout.tsx` (the control), `app/mock/scenarios/architecture-map.json`, tests.
- Engine: a `code.locate` handler (anchor -> line -> screen rect), the NN lesson's step parts in
  `demo/cache/lessons/text-nn-from-scratch.json` / `server/orchestrator/curated.py`, offline tests.
- Contract (additive, `contract:` commits): step parts on `step.started`, `code.locate` -> `code.located`.

## Core requests (Adrian)
- `common/wire.ts`: `code.located` in KNOWN, `code.locate` in V2_COMMANDS (gated by engine.hello capabilities).

## Rules
Offline only, never Opus. lowercase miyagi; green only means passed; no red / yellow / blue, gradients, glows, emoji.
Calm copy. No visible windows on Michael's screen while testing (headless shots only). VS Code only.

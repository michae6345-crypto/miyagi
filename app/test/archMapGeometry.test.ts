/**
 * features/arch-map/geometry.ts, offline: where the board goes at 1440x900, which code rects can take a branch, where
 * the branch leaves the part's loop and where the note sits (design: app/agents/architecture-map-design.md "Geometry").
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  BOARD,
  boardRect,
  branchFrom,
  CLIP,
  clipCode,
  CODE_LOOP,
  codeLoopRect,
  codeRight,
  elementBox,
  elementRing,
  flyoutFallback,
  isLit,
  leftmost,
  NOTE,
  noteSpot,
  sameBoxes,
  toWindow
} from '../src/renderer/src/features/arch-map/geometry'

// 1440x900 with a 25 pt menu bar; the v2 panel docked at right 16, top 52, 360 wide; the small flyout left of it.
const layout = { origin: { x: 0, y: 0 }, width: 1440, height: 900, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
const panel = { x: 1064, y: 52, w: 360, h: 832 }
const flyout = { x: 664, y: 60, w: 420, h: 380 }
const screen = { x: 0, y: 0, w: 1440, h: 900 }

describe('the board', () => {
  test('codeRight 592 (nn1, Explorer closed): the flyout left, 664-1424', () => {
    const b = boardRect(layout, flyout, panel, 592)
    assert.equal(b.x, 664)
    assert.equal(b.x + b.w, 1424)
    assert.equal(b.w, 760)
    assert.equal(b.y, flyout.y)
    assert.equal(b.maxH, 25 + 875 - BOARD.bottom - flyout.y)
  })

  test('codeRight 832: the board moves right to keep 72 off the code', () => {
    const b = boardRect(layout, flyout, panel, 832)
    assert.equal(b.x, 832 + BOARD.codeGap)
    assert.equal(b.x + b.w, 1424)
    assert.ok(b.w >= BOARD.minW)
  })

  test('code far right: never narrower than the minimum', () => {
    const b = boardRect(layout, flyout, panel, 1100)
    assert.equal(b.w, BOARD.minW)
    assert.equal(b.x, 1424 - BOARD.minW)
  })

  test('no code rects: the flyout left', () => {
    const b = boardRect(layout, flyout, panel)
    assert.equal(b.x, 664)
    assert.equal(b.w, 760)
  })

  test('a low top still leaves the minimum height', () => {
    assert.equal(boardRect(layout, { ...flyout, y: 860 }, panel).maxH, BOARD.minH)
  })

  test('flyout fallback: tucked under the panel, below the island', () => {
    const f = flyoutFallback(panel, 70)
    assert.equal(f.x, 664)
    assert.equal(f.x + f.w, 1084)
    assert.equal(f.y, 70)
    assert.equal(flyoutFallback(panel, 30).y, 52)
  })

  test('codeRight: the rightmost edge of the usable rects', () => {
    assert.equal(codeRight([{ x: 64, y: 136, w: 365.8, h: 36 }, undefined, { x: 64, y: 352, w: 221.4, h: 18 }]), 64 + 365.8)
    assert.equal(codeRight([]), undefined)
    assert.equal(codeRight([{ x: 0, y: 0, w: 0, h: 10 }]), undefined)
  })
})

describe('the code rect check', () => {
  const board = { x: 664, y: 60, w: 760, h: 520 }
  const editor = { x: 0, y: 25, w: 1048, h: 875 }
  const line = { x: 64, y: 352, w: 221.4, h: 18 }

  test('ok: a whole line in VS Code, clear of the board, in window coordinates', () => {
    assert.deepEqual(clipCode(line, layout, board, editor, 1), line)
    // A window at another origin maps the screen rect into its own space.
    assert.deepEqual(clipCode({ ...line, x: line.x + 1440 }, { ...layout, origin: { x: 1440, y: 0 } }, { ...board, x: board.x + 1440 }, undefined, 1), line)
    // A 6-line span (the weights) at 18 a line.
    assert.ok(clipCode({ x: 64, y: 208, w: 243, h: 108 }, layout, board, editor, 6))
  })

  test('under the board, or within 8 pt of it: no branch', () => {
    assert.equal(clipCode({ x: 700, y: 200, w: 200, h: 18 }, layout, board, undefined, 1), undefined)
    assert.equal(clipCode({ x: 664 - CLIP.boardGap - 100 + 4, y: 200, w: 100, h: 18 }, layout, board, undefined, 1), undefined)
    assert.ok(clipCode({ x: 664 - CLIP.boardGap - 100 - 1, y: 200, w: 100, h: 18 }, layout, board, undefined, 1))
  })

  test('off this display (less than half on it): no branch', () => {
    assert.equal(clipCode({ x: -150, y: 300, w: 200, h: 18 }, layout, board, undefined, 1), undefined)
    assert.equal(clipCode({ x: 64, y: 890, w: 200, h: 36 }, layout, board, undefined, 2), undefined)
    assert.ok(clipCode({ x: -50, y: 300, w: 200, h: 18 }, layout, board, undefined, 1))
  })

  test('outside the VS Code window: no branch', () => {
    assert.equal(clipCode({ x: 1000, y: 300, w: 200, h: 18 }, layout, undefined, editor, 1), undefined)
  })

  test('partial span: too short a rect for its lines', () => {
    // 6 lines asked, only 2 on screen (36 tall): 6 a line.
    assert.equal(clipCode({ x: 64, y: 860, w: 243, h: 36 }, layout, board, editor, 6), undefined)
    // One line 60 tall is not a line of code.
    assert.equal(clipCode({ x: 64, y: 300, w: 243, h: 60 }, layout, board, editor, 1), undefined)
  })

  test('too narrow or not usable: no branch', () => {
    assert.equal(clipCode({ x: 64, y: 300, w: 12, h: 18 }, layout, board, editor, 1), undefined)
    assert.equal(clipCode(undefined, layout, board, editor, 1), undefined)
    assert.equal(clipCode({ x: 64, y: 300, w: 0, h: 18 }, layout, board, editor, 1), undefined)
  })
  test("the code loop goes round the lines a little shorter than their pitch, never below the minimum", () => {
    // One 18 pt line: 1.5 off its top and its bottom, same left and width.
    assert.deepEqual(codeLoopRect(line), { x: 64, y: 352 + CODE_LOOP.trim, w: 221.4, h: 18 - 2 * CODE_LOOP.trim })
    // Six lines (108): the same 3 pt in all.
    assert.deepEqual(codeLoopRect({ x: 64, y: 208, w: 243, h: 108 }), { x: 64, y: 209.5, w: 243, h: 105 })
    // A short rect is trimmed only down to the minimum, and one already under it is left alone (centered either way).
    assert.deepEqual(codeLoopRect({ x: 0, y: 100, w: 50, h: 14 }), { x: 0, y: 101, w: 50, h: CODE_LOOP.minH })
    assert.deepEqual(codeLoopRect({ x: 0, y: 100, w: 50, h: 10 }), { x: 0, y: 100, w: 50, h: 10 })
  })
})

describe('the part on the drawing', () => {
  const boxes = {
    'layer:0': { x: 700, y: 120, w: 40, h: 90 },
    'layer:1': { x: 880, y: 100, w: 40, h: 240 },
    'layer:2': { x: 1060, y: 100, w: 40, h: 240 },
    'layer:3': { x: 1240, y: 120, w: 40, h: 90 },
    'weights:0': { x: 763, y: 110, w: 94, h: 220 },
    'weights:1': { x: 943, y: 100, w: 94, h: 240 },
    'weights:2': { x: 1123, y: 110, w: 94, h: 220 },
    weights: { x: 943, y: 100, w: 94, h: 240 }
  }

  test('elementBox: a band falls back to the middle band', () => {
    assert.equal(elementBox('layer:1', boxes), boxes['layer:1'])
    assert.equal(elementBox('weights:2', boxes), boxes['weights:2'])
    assert.equal(elementBox('weights:7', boxes), boxes.weights)
    assert.equal(elementBox('layer:9', boxes), undefined)
    assert.equal(elementBox(undefined, boxes), undefined)
  })

  test('isLit: undefined lights everything; weights lights every band', () => {
    assert.ok(isLit('layer:2'))
    assert.ok(isLit('weights:1', ['weights']))
    assert.ok(!isLit('layer:2', ['weights']))
  })

  test('leftmost: the input column, or whatever has nothing lit to its left', () => {
    assert.ok(leftmost('layer:0', boxes))
    assert.ok(!leftmost('layer:1', boxes))
    assert.ok(!leftmost('weights', boxes))
    // nn2's focus: the output and the bands are lit, the input dimmed: the output still has lit bands to its left.
    assert.ok(!leftmost('layer:3', boxes, ['layer:3', 'weights']))
    // Only the output lit: nothing to its left.
    assert.ok(leftmost('layer:3', boxes, ['layer:3']))
  })

  test('elementRing: the loop goes round the box', () => {
    const r = elementRing(boxes['layer:1'], screen)
    assert.ok(r.x < boxes['layer:1'].x && r.x + r.w > boxes['layer:1'].x + boxes['layer:1'].w)
    assert.ok(r.y <= boxes['layer:1'].y && r.y + r.h >= boxes['layer:1'].y + boxes['layer:1'].h)
  })

  test('branchFrom: the input leaves sideways, the rest from the top heading up-left', () => {
    const ring = { x: 690, y: 110, w: 60, h: 110 }
    assert.deepEqual(branchFrom(ring, true), { from: { x: 690, y: 165 }, heading: { x: -1, y: 0 } })
    const top = branchFrom(ring, false)
    assert.deepEqual(top.from, { x: 720, y: 110 })
    assert.ok(top.heading.x < 0 && top.heading.y < 0)
    // Near the top of the screen the arc flattens, so it stays on screen.
    const high = branchFrom({ ...ring, y: 40 }, false, screen)
    assert.ok(high.heading.y > top.heading.y && high.heading.y < 0)
  })
})

describe('the note', () => {
  const size = { w: 240, h: 44 }

  test('right of a short line when there is room before the board', () => {
    const ring = { x: 54, y: 343, w: 241, h: 36 }
    const s = noteSpot(ring, size, 664, screen)
    assert.equal(s.side, 'right')
    assert.equal(s.x, ring.x + ring.w + NOTE.gap)
    assert.ok(s.x + s.w <= 664 - NOTE.boardGap)
    assert.equal(s.y, ring.y + ring.h / 2 - size.h / 2)
  })

  test('below a long line, left-aligned with the code, not the loop that swells over the gutter', () => {
    const code = { x: 64, y: 136, w: 400, h: 36 }
    const ring = { x: 54, y: 127, w: 420, h: 54 }
    const s = noteSpot(ring, size, 664, screen, undefined, code)
    assert.equal(s.side, 'below')
    assert.equal(s.x, code.x)
    assert.equal(s.y, ring.y + ring.h + NOTE.gap)
    assert.ok(s.x + s.w <= 664 - NOTE.boardGap)
    // Without the code rect: the loop's left (the old default).
    assert.equal(noteSpot(ring, size, 664, screen).x, ring.x)
  })

  test('above when below would leave the screen, also from the code left', () => {
    const code = { x: 64, y: 829, w: 400, h: 36 }
    const ring = { x: 54, y: 820, w: 420, h: 54 }
    const s = noteSpot(ring, size, 664, screen, undefined, code)
    assert.equal(s.side, 'above')
    assert.equal(s.x, code.x)
    assert.equal(s.y, ring.y - NOTE.gap - size.h)
  })

  test('off the branch: below crosses it, so above', () => {
    const ring = { x: 54, y: 400, w: 420, h: 54 }
    const branch = [
      { x: 100, y: 480 },
      { x: 300, y: 480 }
    ]
    const s = noteSpot(ring, size, 664, screen, branch)
    assert.equal(s.side, 'above')
  })

  test('right, but slid along the loop when the branch crosses its middle', () => {
    const ring = { x: 54, y: 343, w: 241, h: 36 }
    const mid = ring.y + ring.h / 2
    const branch = [
      { x: 320, y: mid },
      { x: 600, y: mid }
    ]
    const s = noteSpot(ring, size, 664, screen, branch)
    assert.equal(s.side, 'right')
    assert.ok(s.y > mid || s.y + size.h < mid)
  })
})

describe('reading the drawing', () => {
  test('toWindow undoes the stage scale', () => {
    assert.deepEqual(toWindow({ left: 110, top: 70, width: 50, height: 20 }, { left: 10, top: 20 }, 2), { x: 200, y: 100, w: 100, h: 40 })
  })

  test('sameBoxes: within half a px is the same', () => {
    const a = { 'layer:0': { x: 1, y: 2, w: 3, h: 4 } }
    assert.ok(sameBoxes(a, { 'layer:0': { x: 1.2, y: 2, w: 3, h: 4 } }))
    assert.ok(!sameBoxes(a, { 'layer:0': { x: 2, y: 2, w: 3, h: 4 } }))
    assert.ok(!sameBoxes(a, {}))
  })
})

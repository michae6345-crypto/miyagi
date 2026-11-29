/**
 * features/drawer/flyoutPlace.ts: the Diagram flyout moves into real free room, clear of the editor (Eyuel, Nov 28).
 * With no free room it has no placement: Flyout.tsx keeps main's place (left of the panel, tucked under it).
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { editorGuess, freeSpans, placeFlyout, type FlyInput, type FlyPlace } from '../src/renderer/src/features/drawer/flyoutPlace'
import { videoLayout } from '../src/common/screenLayout'

const OVERLAP = 14
// 1440x900 with a 25 pt menu bar; the v2 panel docked at right 16, top 52, 360 wide.
const work = { x: 0, y: 25, w: 1440, h: 875 }
const dockX = 1440 - 16 - 360
const docked = { x: dockX, y: 52, w: 360, h: 832 }
const base = (o: Partial<FlyInput>): FlyInput => ({
  lo: 8,
  hi: 1432,
  panel: docked,
  blocked: [],
  top: 52,
  bottom: 884,
  want: 420,
  min: 260,
  overlap: OVERLAP,
  gap: 8,
  ...o
})
const covers = (x: number, w: number, r: { x: number; w: number }): boolean => x < r.x + r.w && x + w > r.x
/** A placement never covers the panel, beyond the OVERLAP strip it tucks under when attached. */
const clearOfPanel = (p: FlyPlace, panel: { x: number; w: number }): boolean =>
  p.x + p.w <= panel.x + OVERLAP || p.x >= panel.x + panel.w - OVERLAP

describe('flyout placement', () => {
  test('free spans: the range minus the cuts, merged and clipped', () => {
    assert.deepEqual(freeSpans(0, 100, [{ a: 10, b: 20 }, { a: 15, b: 30 }, { a: 90, b: 120 }]), [
      { a: 0, b: 10 },
      { a: 30, b: 90 }
    ])
    assert.deepEqual(freeSpans(0, 100, [{ a: -10, b: 200 }]), [])
  })

  test('nothing blocked: beside the panel, tucked under it, on the side with room', () => {
    const p = placeFlyout(base({}))
    assert.ok(p)
    assert.equal(p.attached, true)
    assert.equal(p.from, 1)
    assert.equal(p.w, 420)
    assert.equal(p.x + p.w, docked.x + OVERLAP)
    assert.ok(clearOfPanel(p, docked))
  })

  test('docked lesson panel, editor filling the rest (1440 to 2560 wide): no placement, main keeps its place', () => {
    for (const [W, H] of [
      [1440, 900],
      [1512, 982],
      [1728, 1117],
      [1920, 1080],
      [2560, 1440]
    ]) {
      const wa = { x: 0, y: 25, w: W, h: H - 25 }
      const dx = W - 16 - 360
      const panel = { x: dx, y: 52, w: 360, h: H - 16 - 52 }
      const editor = editorGuess(wa, dx)
      assert.deepEqual(editor, { x: 0, y: 25, w: dx - 16, h: H - 25 })
      assert.equal(placeFlyout(base({ lo: 8, hi: W - 8, panel, blocked: [editor], bottom: panel.y + panel.h })), undefined, `${W}x${H}`)
    }
  })

  test('video lesson, drawer in the column beside the editor and the player (1440 to 2560 wide): no placement', () => {
    for (const [W, H] of [
      [1440, 900],
      [1920, 1080],
      [2560, 1440]
    ]) {
      const L = videoLayout({ x: 0, y: 25, width: W, height: H - 25 })
      const r = (b: { x: number; y: number; width: number; height: number }): { x: number; y: number; w: number; h: number } => ({ x: b.x, y: b.y, w: b.width, h: b.height })
      const panel = r(L.panel)
      const p = placeFlyout(base({ lo: 8, hi: W - 8, panel, blocked: [r(L.editor), r(L.player)], top: panel.y, bottom: panel.y + panel.h }))
      assert.equal(p, undefined, `${W}x${H}`)
    }
  })

  test('the panel dragged to the left edge: the flyout goes to the free room on the right, not over the editor', () => {
    const editor = editorGuess(work, dockX)
    const moved = { ...docked, x: 16 }
    const p = placeFlyout(base({ panel: moved, blocked: [editor] }))
    assert.ok(p)
    assert.equal(covers(p.x, p.w, editor), false)
    assert.ok(p.x >= editor.x + editor.w)
    assert.ok(p.x + p.w <= 1432)
    assert.ok(clearOfPanel(p, moved))
  })

  test('the editor on the right (moved by the learner), panel on the left: opens right of the panel', () => {
    const panel = { ...docked, x: 16 }
    const editor = { x: 900, y: 25, w: 540, h: 875 }
    const p = placeFlyout(base({ panel, blocked: [editor] }))
    assert.ok(p)
    assert.equal(p.attached, true)
    assert.equal(p.from, -1)
    assert.equal(p.x, 16 + 360 - OVERLAP)
    assert.equal(covers(p.x, p.w, editor), false)
    assert.ok(clearOfPanel(p, panel))
  })

  test('narrow room shrinks the width; under the minimum there is no placement', () => {
    const editor = { x: 0, y: 25, w: 700, h: 875 }
    const p = placeFlyout(base({ blocked: [editor] }))
    assert.ok(p)
    assert.equal(p.attached, true)
    assert.equal(p.x, 708)
    assert.equal(p.x + p.w, docked.x + OVERLAP)
    assert.ok(clearOfPanel(p, docked))
    assert.equal(placeFlyout(base({ blocked: [{ x: 0, y: 25, w: 900, h: 875 }] })), undefined)
  })

  test('a blocked rect outside the flyout band does not count', () => {
    const above = { x: 0, y: 0, w: 1440, h: 40 }
    const p = placeFlyout(base({ blocked: [above] }))
    assert.ok(p)
    assert.equal(p.attached, true)
  })

  test('any placement it returns stays clear of the panel and the blocked rects', () => {
    const editor = editorGuess(work, dockX)
    for (let px = 16; px <= dockX; px += 37) {
      const panel = { ...docked, x: px }
      const p = placeFlyout(base({ panel, blocked: [editor] }))
      if (!p) continue
      assert.ok(clearOfPanel(p, panel), `panel at ${px}`)
      assert.equal(covers(p.x, p.w, editor), false, `panel at ${px}`)
      assert.ok(p.x >= 8 && p.x + p.w <= 1432)
    }
  })

  test('video lesson: the video editor box is the guess', () => {
    const v = { x: 0, y: 25, w: 864, h: 875 }
    assert.deepEqual(editorGuess(work, dockX, v), v)
  })
})

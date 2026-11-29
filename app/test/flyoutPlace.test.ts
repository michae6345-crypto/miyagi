/** features/drawer/flyoutPlace.ts: the Diagram flyout opens in open space, never over the editor (Eyuel, Nov 28). */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { editorGuess, freeSpans, placeFlyout, type FlyInput } from '../src/renderer/src/features/drawer/flyoutPlace'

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
  overlap: 14,
  gap: 8,
  ...o
})
const covers = (x: number, w: number, r: { x: number; w: number }): boolean => x < r.x + r.w && x + w > r.x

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
    assert.equal(p.over, false)
    assert.equal(p.attached, true)
    assert.equal(p.from, 1)
    assert.equal(p.w, 420)
    assert.equal(p.x + p.w, docked.x + 14)
  })

  test('the editor fills the left of the docked panel: never over it, over the panel instead', () => {
    const editor = editorGuess(work, dockX)
    assert.deepEqual(editor, { x: 0, y: 25, w: dockX - 16, h: 875 })
    const p = placeFlyout(base({ blocked: [editor] }))
    assert.equal(p.over, true)
    assert.equal(p.x, docked.x)
    assert.equal(p.w, docked.w)
    assert.equal(covers(p.x, p.w, editor), false)
  })

  test('the panel dragged to the left edge: the flyout goes to the free room on the right, not over the editor', () => {
    const editor = editorGuess(work, dockX)
    const moved = { ...docked, x: 16 }
    const p = placeFlyout(base({ panel: moved, blocked: [editor] }))
    assert.equal(p.over, false)
    assert.equal(covers(p.x, p.w, editor), false)
    assert.ok(p.x >= editor.x + editor.w)
    assert.ok(p.x + p.w <= 1432)
  })

  test('the editor on the right (moved by the learner), panel on the left: opens right of the panel', () => {
    const panel = { ...docked, x: 16 }
    const editor = { x: 900, y: 25, w: 540, h: 875 }
    const p = placeFlyout(base({ panel, blocked: [editor] }))
    assert.equal(p.attached, true)
    assert.equal(p.from, -1)
    assert.equal(p.x, 16 + 360 - 14)
    assert.equal(covers(p.x, p.w, editor), false)
  })

  test('narrow room shrinks the width, never below the minimum', () => {
    const editor = { x: 0, y: 25, w: 700, h: 875 }
    const p = placeFlyout(base({ blocked: [editor] }))
    assert.equal(p.attached, true)
    assert.equal(p.x, 708)
    assert.equal(p.x + p.w, docked.x + 14)
    const tight = placeFlyout(base({ blocked: [{ x: 0, y: 25, w: 900, h: 875 }] }))
    assert.equal(tight.over, true)
  })

  test('a blocked rect outside the flyout band does not count', () => {
    const above = { x: 0, y: 0, w: 1440, h: 40 }
    const p = placeFlyout(base({ blocked: [above] }))
    assert.equal(p.over, false)
    assert.equal(p.attached, true)
  })

  test('video lesson: the video editor box is the guess', () => {
    const v = { x: 0, y: 25, w: 864, h: 875 }
    assert.deepEqual(editorGuess(work, dockX, v), v)
  })
})

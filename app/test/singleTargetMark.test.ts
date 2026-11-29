/**
 * One mark per target (Michael's live test, Nov 28: NN step 2, VS Code line 23), offline: features/spotlight/single.ts.
 * bon on: no ring, the caption beside bon's loop and never on it. bon off, hidden or elsewhere: the ring and the caption
 * placed as on main. The caption flips side at the screen edge.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { intersects, type Rect } from '../src/renderer/src/core/geometry'
import { reach, ringBox } from '../src/renderer/src/features/buddy/marks'
import { CAPTION_GAP, hole, placeCaption } from '../src/renderer/src/features/spotlight/place'
import { bonCircleFor, bonInBuild, circleBox, drawnCircle, keepCircle, sameTarget, targetMarks } from '../src/renderer/src/features/spotlight/single'

const SCREEN: Rect = { x: 0, y: 0, w: 1512, h: 982 }
const WORK: Rect = { x: 0, y: 38, w: 1512, h: 944 }
/** A line of code in VS Code, about where line 23 sits. */
const LINE: Rect = { x: 120, y: 460, w: 380, h: 18 }
const CAPTION = { w: 104, h: 26 }
const box = (p: { x: number; y: number }): Rect => ({ x: p.x, y: p.y, w: CAPTION.w, h: CAPTION.h })
const inside = (outer: Rect, p: { x: number; y: number }): boolean => p.x >= outer.x && p.x <= outer.x + outer.w && p.y >= outer.y && p.y <= outer.y + outer.h

const BUDDY = { id: 'buddy', overlayLayers: [{ id: 'buddy-reach' }, { id: 'buddy' }] }
const ANNOTATE_YIELDS = { id: 'annotate', overlayLayers: [{ id: 'annotate' }], yieldsToBuddy: true }
const ANNOTATE_OLD = { id: 'annotate', overlayLayers: [{ id: 'annotate' }] }

describe('bon in the build', () => {
  test('its loop layer is there and it does not stand down', () => {
    assert.equal(bonInBuild([BUDDY, ANNOTATE_YIELDS]), true)
    assert.equal(bonInBuild([BUDDY]), true)
  })
  test('no buddy feature, or no loop layer: bon is off', () => {
    assert.equal(bonInBuild([ANNOTATE_YIELDS]), false)
    assert.equal(bonInBuild([{ id: 'buddy', overlayLayers: [{ id: 'buddy' }] }]), false)
  })
  test('an older annotate that still draws: bon stands down, so it is off here too', () => {
    assert.equal(bonInBuild([BUDDY, ANNOTATE_OLD]), false)
  })
})

describe('bon circles the target', () => {
  const mark = { key: 'point:p:1', rect: LINE }
  const on = { inBuild: true, hidden: false, marks: [mark], trip: { phase: 'perched', at: mark.key } }
  test('perched on its first mark, on the same box (OCR moved it a few points): the circle', () => {
    const moved = { ...LINE, x: LINE.x + 3, y: LINE.y - 2, w: LINE.w - 4 }
    assert.deepEqual(bonCircleFor(moved, on), LINE)
    assert.equal(sameTarget(LINE, moved), true)
    assert.equal(targetMarks(LINE, bonCircleFor(LINE, on), SCREEN).ring, false)
  })
  test('still flying there (not perched), or at home: no circle yet, the outline stays on', () => {
    for (const trip of [{ phase: 'out', at: mark.key }, { phase: 'home' }, { phase: 'perched', at: 'other' }]) {
      const c = bonCircleFor(LINE, { ...on, trip })
      assert.equal(c, undefined)
      assert.equal(targetMarks(LINE, c, SCREEN).ring, true)
    }
  })
  test('a later stop in a tour (index 1 and up): not looped yet, the outline stays on', () => {
    const first = { key: 'id:a', rect: { ...LINE, y: LINE.y + 200 } }
    const c = bonCircleFor(LINE, { ...on, marks: [first, mark], trip: { phase: 'perched', at: first.key } })
    assert.equal(c, undefined)
    assert.equal(targetMarks(LINE, c, SCREEN).ring, true)
  })
  test('bon off, hidden, no mark, or a mark elsewhere: no circle', () => {
    assert.equal(bonCircleFor(LINE, { ...on, inBuild: false }), undefined)
    assert.equal(bonCircleFor(LINE, { ...on, hidden: true }), undefined)
    assert.equal(bonCircleFor(LINE, { ...on, marks: [] }), undefined)
    assert.equal(bonCircleFor(LINE, { ...on, marks: [{ ...mark, rect: { ...LINE, y: LINE.y + 60 } }] }), undefined)
    assert.equal(bonCircleFor(undefined, on), undefined)
  })
})

describe('circleBox holds the whole loop', () => {
  const targets: Rect[] = [LINE, { x: 40, y: 200, w: 60, h: 18 }, { x: 300, y: 300, w: 420, h: 160 }, { x: 1300, y: 500, w: 200, h: 18 }, { x: 4, y: 60, w: 120, h: 22 }]
  for (const t of targets) {
    test(`target ${t.x},${t.y} ${t.w}x${t.h}`, () => {
      const out = circleBox(t, SCREEN)
      for (const key of ['a', 'step-2', 'id:x9', 'point:p:10,38,32,2']) {
        for (const from of [{ x: t.x - 30, y: t.y + t.h / 2 }, { x: 756, y: 0 }, { x: t.x + t.w + 40, y: t.y - 40 }]) {
          const r = reach(from, t, key, { x: t.x - from.x, y: t.y - from.y }, SCREEN)
          r.spine.forEach((p, i) => {
            if (r.at[i] >= r.split + 0.01) assert.ok(inside(out, p), `loop point ${p.x.toFixed(1)},${p.y.toFixed(1)} outside ${JSON.stringify(out)}`)
          })
        }
      }
      // And it is bigger than bon's own ring box, which is bigger than the target.
      const ring = ringBox(t, SCREEN)
      assert.ok(out.x <= ring.x && out.y <= ring.y && out.x + out.w >= ring.x + ring.w && out.y + out.h >= ring.y + ring.h)
    })
  }
})

describe('bon on: no ring, the caption beside the loop', () => {
  const local = LINE
  const marks = targetMarks(local, local, SCREEN)
  test('no ring', () => {
    assert.equal(marks.ring, false)
  })
  test('the caption sits right of the loop, a gap away, never on it', () => {
    const loop = circleBox(local, SCREEN)
    assert.deepEqual(marks.around, loop)
    const at = placeCaption(marks.around, CAPTION, WORK)
    assert.equal(at.side, 'right')
    assert.equal(at.x, loop.x + loop.w + CAPTION_GAP)
    assert.equal(intersects(box(at), loop), false)
    // On main it sat beside the ring's hole, which is inside the loop: on the loop's right edge (the bug).
    const old = placeCaption(hole(local), CAPTION, WORK)
    assert.equal(intersects(box(old), loop), true)
  })
  test('at the right screen edge it flips below the loop, still off it', () => {
    const edge = { x: 1290, y: 460, w: 200, h: 18 }
    const loop = circleBox(edge, SCREEN)
    const at = placeCaption(targetMarks(edge, edge, SCREEN).around, CAPTION, WORK)
    assert.notEqual(at.side, 'right')
    assert.equal(at.side, 'below')
    assert.equal(intersects(box(at), loop), false)
    assert.ok(at.x + CAPTION.w <= WORK.x + WORK.w)
  })
  test('at the right and bottom edges it goes above the loop', () => {
    const corner = { x: 1290, y: 940, w: 200, h: 18 }
    const loop = circleBox(corner, SCREEN)
    const at = placeCaption(targetMarks(corner, corner, SCREEN).around, CAPTION, WORK)
    assert.equal(at.side, 'above')
    assert.equal(intersects(box(at), loop), false)
  })
})

describe('bon off: the ring and the caption as on main', () => {
  test('ring on, caption beside the hole', () => {
    const marks = targetMarks(LINE, undefined, SCREEN)
    assert.equal(marks.ring, true)
    assert.deepEqual(marks.around, hole(LINE))
    assert.deepEqual(placeCaption(marks.around, CAPTION, WORK), placeCaption(hole(LINE), CAPTION, WORK))
  })
  test('bon hidden: the same fallback', () => {
    const circle = bonCircleFor(LINE, { inBuild: true, hidden: true, marks: [{ key: 'k', rect: LINE }], trip: { phase: 'perched', at: 'k' } })
    assert.deepEqual(targetMarks(LINE, circle, SCREEN), { ring: true, around: hole(LINE) })
  })
})

describe("only bon's circle: kept for the rest of the step", () => {
  const on = { inBuild: true, step: 's2' }
  const drawn = keepCircle(undefined, { ...on, target: LINE, live: LINE })
  test('bon circles it: remembered', () => {
    assert.deepEqual(drawn, { target: LINE, step: 's2', circle: LINE })
    assert.deepEqual(drawnCircle(drawn, false), LINE)
  })
  test('bon mark expired (10 s hold) or reached, same target: still no box, label beside where the loop was', () => {
    const moved = { ...LINE, x: LINE.x + 2 }
    const after = keepCircle(drawn, { ...on, target: moved, live: undefined })
    assert.deepEqual(after?.circle, LINE)
    const marks = targetMarks(moved, drawnCircle(after, false), SCREEN)
    assert.equal(marks.ring, false)
    assert.deepEqual(marks.around, circleBox(LINE, SCREEN))
    // And on the next render too: it does not wear off.
    assert.deepEqual(keepCircle(after, { ...on, target: moved })?.circle, LINE)
  })
  test('a new target with no bon mark: the box returns', () => {
    const other = { ...LINE, y: LINE.y + 80 }
    const next = keepCircle(drawn, { ...on, target: other })
    assert.equal(next, undefined)
    assert.equal(targetMarks(other, drawnCircle(next, false), SCREEN).ring, true)
  })
  test('a new target that bon circles: that circle', () => {
    const other = { ...LINE, y: LINE.y + 80 }
    assert.deepEqual(keepCircle(drawn, { ...on, target: other, live: other })?.circle, other)
  })
  test('a new step on the same line with no bon mark: the box returns', () => {
    assert.equal(keepCircle(drawn, { inBuild: true, step: 's3', target: LINE }), undefined)
  })
  test('target gone in the same step: kept; in a new step: dropped', () => {
    assert.deepEqual(keepCircle(drawn, { ...on, target: undefined }), drawn)
    assert.equal(keepCircle(drawn, { inBuild: true, step: 's3', target: undefined }), undefined)
  })
  test('another app in front and back (the box hides, then returns; bon does not circle it again): still no outline', () => {
    const away = keepCircle(drawn, { ...on, target: undefined })
    const back = keepCircle(away, { ...on, target: LINE })
    assert.deepEqual(back?.circle, LINE)
    assert.equal(targetMarks(LINE, drawnCircle(back, false), SCREEN).ring, false)
  })
  test('target gone, then a new target in the same step with no bon mark: the outline returns', () => {
    const away = keepCircle(drawn, { ...on, target: undefined })
    assert.equal(keepCircle(away, { ...on, target: { ...LINE, y: LINE.y + 80 } }), undefined)
  })
  test('bon off: the box', () => {
    assert.equal(keepCircle(drawn, { inBuild: false, step: 's2', target: LINE, live: LINE }), undefined)
  })
  test('overlay hidden: no circle drawn (the box is the fallback), and it is back after showing again', () => {
    const during = keepCircle(drawn, { ...on, target: LINE })
    assert.equal(drawnCircle(during, true), undefined)
    assert.deepEqual(drawnCircle(keepCircle(during, { ...on, target: LINE }), false), LINE)
  })
})

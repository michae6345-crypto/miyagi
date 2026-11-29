/**
 * Demo test 1 (Nov 28, curated NN "Just teach me"), offline, pure placement helpers:
 *   G6  bon's loop faded but "Type it here" stayed alone: the caption goes with the loop (spotlight/single.ts)
 *   G7  "Click ▷ to run nn…" ran under the docked lesson panel, and the ▷ loupe covered code line 33
 *       (spotlight/place.ts besidePanel, loupe/place.ts placeCallout)
 *   G8  the Check my work tip floated mid-screen: anchored to the button in the docked panel, else hidden
 *       (tips/place.ts dockedButton)
 * Geometry from the frames: 1728 x 1117 screen, VS Code fitted left of the panel docked at x 1352, ▷ at (1182, 82).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { intersects, type Rect } from '../src/renderer/src/core/geometry'
import { inChromeRow, placeCallout, PAD, ringSize } from '../src/renderer/src/features/loupe/place'
import { BESIDE_GAP, besidePanel, hole, placeCaption } from '../src/renderer/src/features/spotlight/place'
import { captionWithCircle, circleBox, drawnCircle, keepCircle, targetMarks } from '../src/renderer/src/features/spotlight/single'
import { dockedButton, place } from '../src/renderer/src/features/tips/place'

const WORK: Rect = { x: 0, y: 33, w: 1728, h: 1084 }
const PANEL: Rect = { x: 1352, y: 52, w: 360, h: 580 }
/** VS Code's Run ▷ in the editor's tab row. */
const RUN: Rect = { x: 1182, y: 82, w: 22, h: 22 }
/** Code line 33, the long one the loupe covered (x 523 to 1283). */
const LINE_33: Rect = { x: 523, y: 176, w: 760, h: 28 }
const right = (r: Rect): number => r.x + r.w
const SCREEN: Rect = { x: 0, y: 0, w: 1728, h: 1117 }
const loopBox = (mark: Rect): Rect => circleBox(mark, SCREEN)

describe('G6: the caption goes with bon\'s loop', () => {
  const T: Rect = { x: 505, y: 270, w: 480, h: 32 }
  const loop: Rect = { ...T }
  test('bon off, or never circled: shown as on main', () => {
    assert.equal(captionWithCircle(undefined, undefined, false), true)
    assert.equal(captionWithCircle(keepCircle(undefined, { target: T, step: 's1', inBuild: false }), undefined, false), true)
  })
  test('bon circling now: shown beside the loop', () => {
    const kept = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true })
    assert.equal(captionWithCircle(kept, loop, false), true)
  })
  test('the loop faded (hold over or reached), same target and step: the whole scene is gone (no dim, no ring, no label)', () => {
    const k1 = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true })
    const k2 = keepCircle(k1, { target: T, step: 's1', inBuild: true })
    assert.ok(k2, 'the circle is still kept, so the ring stays off')
    assert.equal(captionWithCircle(k2, undefined, false), false)
  })
  test('bon circles it again: the caption is back', () => {
    const k1 = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true })
    const k2 = keepCircle(k1, { target: T, step: 's1', inBuild: true })
    const k3 = keepCircle(k2, { target: T, step: 's1', live: loop, inBuild: true })
    assert.equal(captionWithCircle(k3, loop, false), true)
  })
  test('faded, then a new caption on the same box (a Not yet, a nudge): shown, beside where the loop was', () => {
    const k1 = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true, caption: 'Type it here' })
    const faded = keepCircle(k1, { target: T, step: 's1', inBuild: true, caption: 'Type it here' })
    assert.equal(captionWithCircle(faded, undefined, false, 'Type it here'), false)
    const k2 = keepCircle(faded, { target: T, step: 's1', inBuild: true, caption: 'Still to do: forward()' })
    assert.equal(k2?.caption, 'Type it here', 'the caption bon circled with is kept')
    assert.equal(captionWithCircle(k2, undefined, false, 'Still to do: forward()'), true)
    // Still beside the loop's box, not on it: the kept circle is what the caption sits beside.
    const around = targetMarks(T, drawnCircle(k2, false), SCREEN).around
    const at = placeCaption(around, { w: 160, h: 26 }, WORK)
    assert.equal(intersects({ x: at.x, y: at.y, w: 160, h: 26 }, loopBox(loop)), false)
  })
  test('A -> B -> A on the same box (faded, a nudge, the line cleared): A shows again', () => {
    const A = 'Type it here'
    const B = 'Change to: W1 = np.random.randn(1, 4)'
    let k = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true, caption: A })
    k = keepCircle(k, { target: T, step: 's1', inBuild: true, caption: A })
    assert.equal(captionWithCircle(k, undefined, false, A), false, 'faded with the loop')
    k = keepCircle(k, { target: T, step: 's1', inBuild: true, caption: B })
    assert.equal(captionWithCircle(k, undefined, false, B), true, 'the nudge shows')
    k = keepCircle(k, { target: T, step: 's1', inBuild: true, caption: A })
    assert.equal(k?.released, true)
    assert.equal(captionWithCircle(k, undefined, false, A), true, 'A again shows: never a dim with no ring and no text')
  })
  test('bon circling again resets the release: its caption fades with the new loop', () => {
    const A = 'Type it here'
    let k = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true, caption: A })
    k = keepCircle(k, { target: T, step: 's1', inBuild: true, caption: 'Not yet' })
    assert.equal(k?.released, true)
    k = keepCircle(k, { target: T, step: 's1', live: loop, inBuild: true, caption: A })
    assert.equal(k?.released, undefined)
    assert.equal(captionWithCircle(k, loop, false, A), true, 'beside the live loop')
    k = keepCircle(k, { target: T, step: 's1', inBuild: true, caption: A })
    assert.equal(captionWithCircle(k, undefined, false, A), false, 'fades with it again')
  })
  test('a new step with no bon mark: legacy ring and caption', () => {
    const k1 = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true })
    const k2 = keepCircle(k1, { target: T, step: 's2', inBuild: true })
    assert.equal(k2, undefined)
    assert.equal(captionWithCircle(k2, undefined, false), true)
  })
  test('overlay hidden with a kept circle and no live loop: still suppressed (no old outline flashes on show)', () => {
    const k1 = keepCircle(undefined, { target: T, step: 's1', live: loop, inBuild: true })
    assert.equal(captionWithCircle(k1, undefined, true), false)
  })
  test('the loupe follows the spotlight gate (useSpotlightDrawn)', () => {
    const feat = join(__dirname, '..', 'src', 'renderer', 'src', 'features')
    assert.match(readFileSync(join(feat, 'spotlight', 'store.ts'), 'utf8'), /export const useSpotlightDrawn = create<\{ drawn: boolean \}>/)
    assert.match(readFileSync(join(feat, 'spotlight', 'index.tsx'), 'utf8'), /useSpotlightDrawn\.setState\(\{ drawn \}\)/)
    assert.match(readFileSync(join(feat, 'loupe', 'index.tsx'), 'utf8'), /const on = drawn && !!\(t && here && wantsZoom/)
  })
  test('Spotlight fades the caption out (AnimatePresence + exit); index gates the whole scene on the rule (drawn)', () => {
    const src = join(__dirname, '..', 'src', 'renderer', 'src', 'features', 'spotlight')
    assert.match(readFileSync(join(src, 'Spotlight.tsx'), 'utf8'), /exit=\{\{ opacity: 0, transition: fade\.out \}\}/)
    const index = readFileSync(join(src, 'index.tsx'), 'utf8')
    assert.match(index, /const drawn = !!here && label/)
    assert.match(index, /target=\{drawn \? t : undefined\}/)
    assert.match(index, /rect=\{drawn \? here : undefined\}/)
    assert.match(index, /showCaption=\{drawn\}/)
  })
})

describe('G7: the run caption stays clear of the docked lesson panel', () => {
  const CAPTION = { w: 148, h: 26 }
  test('the caption area ends short of the panel when the ▷ is left of it', () => {
    const b = besidePanel(WORK, hole(RUN), PANEL)
    assert.equal(right(b), PANEL.x - BESIDE_GAP)
  })
  test('placed inside that area, the caption never reaches under the panel', () => {
    const cut = hole(RUN)
    const at = placeCaption(cut, CAPTION, besidePanel(WORK, cut, PANEL), [PANEL])
    const box = { x: at.x, y: at.y, w: CAPTION.w, h: CAPTION.h }
    assert.equal(intersects(box, PANEL), false, JSON.stringify(at))
    assert.equal(intersects(box, cut), false)
    assert.ok(right(box) <= PANEL.x)
  })
  test('without the cut (main), the right-side spot ran under the panel', () => {
    const at = placeCaption(hole(RUN), CAPTION, WORK)
    assert.equal(at.side, 'right')
    assert.ok(intersects({ x: at.x, y: at.y, ...CAPTION }, PANEL))
  })
  test('a target right of the panel (panel dragged left): the area starts past it', () => {
    const left: Rect = { ...PANEL, x: 16 }
    const b = besidePanel(WORK, { x: 600, y: 200, w: 40, h: 20 }, left)
    assert.equal(b.x, right(left) + BESIDE_GAP)
  })
  test('a target under the panel, or a sliver of room: bounds unchanged', () => {
    assert.deepEqual(besidePanel(WORK, { x: 1400, y: 300, w: 40, h: 20 }, PANEL), WORK)
    assert.deepEqual(besidePanel(WORK, { x: 50, y: 300, w: 40, h: 20 }, { ...PANEL, x: 100 }), WORK)
  })
  test('useOtherUi reads the overlay root, not the scene (it saw no other UI)', () => {
    const s = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'features', 'spotlight', 'Spotlight.tsx'), 'utf8')
    assert.match(s, /closest<HTMLElement>\('\[data-spotlight\]'\)/)
  })
})

describe('G7: the ▷ loupe sits beside the button, off the code and off the panel', () => {
  const ring = ringSize(RUN)
  const size = { w: ring.w + PAD * 2, h: ring.h + PAD * 2 }
  const cut = hole(RUN)
  test('the ▷ is in a chrome row (the editor tab row)', () => {
    assert.equal(inChromeRow(cut, size, WORK), true)
  })
  test('left of the ▷ on its own row: not on line 33, not on the panel, not on the button', () => {
    const c = placeCallout(cut, size, WORK, [PANEL])
    assert.equal(intersects(c, LINE_33), false, JSON.stringify(c))
    assert.equal(intersects(c, PANEL), false)
    assert.equal(intersects(c, cut), false)
    assert.ok(right(c) <= cut.x, 'left of the button')
    assert.ok(c.y < cut.y + cut.h && c.y + c.h > cut.y, 'level with the button')
  })
  test('a small target mid-code keeps the diagonal spot', () => {
    const mid: Rect = { x: 700, y: 500, w: 20, h: 18 }
    const c = placeCallout(hole(mid), size, WORK)
    assert.equal(inChromeRow(hole(mid), size, WORK), false)
    assert.ok(c.y > mid.y + mid.h, 'below it (toward the middle)')
  })
  test('the side spot taken by the panel: the diagonal', () => {
    const blocker: Rect = { x: 1000, y: 33, w: 180, h: 100 }
    const c = placeCallout(cut, size, WORK, [blocker])
    assert.equal(intersects(c, blocker), false)
    assert.ok(c.y >= cut.y + cut.h)
  })
})

describe('G8: the Check my work tip anchors to the real button', () => {
  const panel: Rect = { x: 1352, y: 52, w: 360, h: 580 }
  const button: Rect = { x: 1372, y: 389, w: 320, h: 44 }
  test('the button inside the panel on the dock: the anchor', () => {
    const hit = dockedButton([button], [panel], panel)
    assert.deepEqual(hit, { target: button, panel })
  })
  test('the tip sits left of the panel, level with the button, caret at its middle', () => {
    const p = place('left', button, panel, { w: 264, h: 96 }, { w: 1728, h: 1117 })
    assert.equal(p.caret, 'right')
    assert.ok(p.x + 264 <= panel.x)
    assert.equal(Math.round(p.y + p.caretAt), button.y + button.h / 2)
  })
  test('an exiting panel shrinking to the pill comes first in the DOM: the docked one wins', () => {
    const ghost: Rect = { x: 760, y: 20, w: 120, h: 190 }
    const ghostButton: Rect = { x: 767, y: 140, w: 106, h: 15 }
    const hit = dockedButton([ghostButton, button], [ghost, panel], panel)
    assert.deepEqual(hit?.target, button)
  })
  test('unknown rect: no dock, no panel on it, a clipped button: no anchor (the tip hides)', () => {
    assert.equal(dockedButton([button], [panel], undefined), undefined)
    assert.equal(dockedButton([button], [{ ...panel, x: 700 }], panel), undefined)
    assert.equal(dockedButton([], [panel], panel), undefined)
    assert.equal(dockedButton([{ ...button, y: panel.y + panel.h - 10 }], [panel], panel), undefined)
  })
})

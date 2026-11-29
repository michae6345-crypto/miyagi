/**
 * One mark per target (Michael's live test, Nov 28: NN lesson step 2, VS Code line 23). Pure, no React.
 *
 * Two marks were drawn round the same target: bon's hand-drawn loop (features/buddy Reach.tsx, fed by the spotlight
 * box through buddy/pointing.ts spotlit) and the spotlight's own hairline ring (Spotlight.tsx), with the caption
 * ("Type it here") placed beside the ring, so it sat on the loop's right edge.
 *
 * Now, when bon is in the build, not standing down, the overlay is not hidden, and bon has a mark on this target:
 *   - the spotlight draws no ring (bon's loop is the mark),
 *   - the caption sits beside the loop's outer box, not the ring (placeCaption with that box: right, then below,
 *     above, left when there is no room on screen), and only while the loop is drawn (captionWithCircle).
 * Only bon's circle (Michael, Nov 28): once bon has circled a target, the ring stays off for the rest of that step
 * on that target, even after bon's own mark goes (its 10 s hold, or the pointer resting on the target) (keepCircle).
 * The caption fades with the loop and comes back if bon circles it again (captionWithCircle, demo test 1 G6).
 * The ring comes back only when bon is off or hidden, or a new target (or a new step) comes with no bon mark.
 * Otherwise the ring and the caption are exactly as before (the fallback).
 */
import { overlapArea, type Rect } from '../../core/geometry'
import { RING, ringBox, standsDown, type Registered } from '../buddy/marks'
import { hole } from './place'

/** bon's overlay layer that draws the loops (features/buddy index.tsx). */
const BON_LAYER = 'buddy-reach'
/** A bon mark is on the spotlight's target when this share of the smaller of the two boxes overlaps the other. */
export const SAME_TARGET = 0.6
/**
 * The most bon's loop strays past ringBox (marks.ts reach: wobble up to 3.2 shares, drift at the end), as a share of
 * the loop's half size, before its `calm` cap. Kept in step with marks.ts GROWN.
 */
const GROWN = (1 + RING.drift) * (1 + RING.wobble * 3.2)
/** Half the widest stroke (a pressed, hovered loop) plus its ink keyline (Reach.tsx WIDTH, KEYLINE), rounded up. */
const STROKE_HALF = 4

/** bon can draw: its loop layer is in the build and it does not stand down for an older features/annotate. */
export function bonInBuild(features: readonly Registered[]): boolean {
  const bon = features.find((f) => f.id === 'buddy')
  const layers = (bon?.overlayLayers ?? []) as readonly { id?: unknown }[]
  return layers.some((l) => l && l.id === BON_LAYER) && !standsDown(features)
}

/** Two boxes are the same target: most of the smaller one lies in the other (OCR moves a box a few points). */
export function sameTarget(a: Rect, b: Rect): boolean {
  const small = Math.min(a.w * a.h, b.w * b.h)
  return small > 0 && overlapArea(a, b) / small >= SAME_TARGET
}

/** What bonCircleFor reads of bon's pointing store (buddy/pointing.ts): its marks, and where bon is (its trip). */
export type BonNow = { inBuild: boolean; hidden: boolean; marks: readonly { key: string; rect: Rect }[]; trip: { phase: string; at?: string } }

/**
 * The bon mark that circles this spotlight target (screen points), if bon is drawing its loop now. bon in the build and
 * not hidden, and its loop really drawn: buddy/Reach.tsx loops only the first mark, and only once bon is perched beside
 * it (trip 'perched', trip.at its key). So that first mark must be on the same target. While bon is still flying
 * there, or the target is a later stop in a tour (index 1 and up, only a small number), the ring stays.
 * undefined = bon is not circling it: the ring stays.
 */
export function bonCircleFor(target: Rect | undefined, bon: BonNow): Rect | undefined {
  if (!target || !bon.inBuild || bon.hidden) return undefined
  const first = bon.marks[0]
  if (!first || bon.trip.phase !== 'perched' || bon.trip.at !== first.key) return undefined
  return sameTarget(first.rect, target) ? first.rect : undefined
}

/** bon's circle remembered for the spotlight target it was drawn on (screen points), and the step it was drawn in. */
/**
 * `caption`: what bon circled with. `released`: a different caption came while the loop was gone, so from then on
 * every caption shows (captionWithCircle) until bon circles again (a fresh kept circle).
 */
export type KeptCircle = { target: Rect; step?: string; circle: Rect; caption?: string; released?: boolean }

/**
 * The circle the spotlight treats as bon's for this target, kept past bon's own mark:
 *   - bon not in the build: nothing (the ring as on main)
 *   - no target now (the spotlight hides while another app is in front, or was cleared): kept for the same step, so
 *     the ring does not come back when that app goes and the box returns (bon will not circle the same box again)
 *   - bon's loop is on the target now (`live`, bonCircleFor with hidden false): that mark, remembered
 *   - no mark now, but the same target in the same step as the remembered one: the remembered circle (its mark
 *     expired or was reached; the ring stays off)
 *   - anything else (a new target or step with no bon mark): nothing
 * Hiding the overlay does not drop it (nothing is drawn while hidden anyway): drawnCircle says what is drawn.
 */
export function keepCircle(prev: KeptCircle | undefined, now: { target?: Rect; step?: string; live?: Rect; inBuild: boolean; caption?: string }): KeptCircle | undefined {
  if (!now.inBuild) return undefined
  if (!now.target) return prev && prev.step === now.step ? prev : undefined
  if (now.live) return { target: now.target, step: now.step, circle: now.live, ...(now.caption !== undefined ? { caption: now.caption } : {}) }
  if (prev && prev.step === now.step && sameTarget(prev.target, now.target)) {
    // Not live, and a different caption came: released for the rest of this circle (A -> B -> A shows A again).
    const released = prev.released || (now.caption !== undefined && now.caption !== prev.caption)
    return released ? { ...prev, target: now.target, released: true } : { ...prev, target: now.target }
  }
  return undefined
}

/**
 * The caption goes with bon's circle (demo test 1, G6: the loop faded after its hold but "Type it here" stayed, alone):
 *   - no kept circle (bon off, hidden, or never circled this target in this step): shown, as on main
 *   - bon's loop is on the target now (`live`): shown, beside the loop
 *   - the loop faded (its hold ran out, or the learner reached it) but the circle is still kept: hidden, so no label
 *     floats on its own. bon circling the target again brings it back.
 *   - a new caption on the same box in the same step (a Not yet, an off-track nudge): shown, beside where the loop was
 *     (bon re-circles only after Show me, so the new words would never be seen otherwise). The kept circle holds the
 *     caption bon circled with (keepCircle); once a different one came it is released, and every later caption shows
 *     (even the first one again) until bon circles again.
 */
export function captionWithCircle(kept: KeptCircle | undefined, live: Rect | undefined, _hidden: boolean, caption?: string): boolean {
  // Hiding the overlay does not decide it: a scene mounted while hidden would flash the old outline on show.
  if (!kept) return true
  return !!live || !!kept.released || caption !== kept.caption
}

/** The kept circle, unless the overlay is hidden (then bon is hidden too, and the ring is the fallback). */
export function drawnCircle(kept: KeptCircle | undefined, hidden: boolean): Rect | undefined {
  return hidden ? undefined : kept?.circle
}

/**
 * The outer box of bon's loop round `mark` (window coordinates), stroke included: ringBox plus the most its wobble and
 * drift push it out (capped as marks.ts does, `calm`) plus half the stroke. `screen`: the window, as Reach.tsx passes
 * it, so a loop by the edge is pulled in the same way.
 */
export function circleBox(mark: Rect, screen: Rect): Rect {
  const r = ringBox(mark, screen)
  const a = r.w / 2
  const b = r.h / 2
  const short = Math.min(a, b)
  const calm = short > 0 ? Math.min(1, RING.strayPx / (short * (GROWN - 1))) : 1
  const dx = a * (GROWN - 1) * calm + STROKE_HALF
  const dy = b * (GROWN - 1) * calm + STROKE_HALF
  return { x: r.x - dx, y: r.y - dy, w: r.w + dx * 2, h: r.h + dy * 2 }
}

/**
 * What the spotlight draws for its target (window coordinates):
 *   ring    the legacy hairline ring at the hole (false while bon circles it)
 *   around  what the caption sits beside: bon's loop box, or the hole as before
 * `circle`: bon's mark on this target in window coordinates (bonCircleFor, then toLocal), or undefined.
 */
export function targetMarks(rect: Rect, circle: Rect | undefined, screen: Rect): { ring: boolean; around: Rect } {
  const cut = hole(rect)
  if (!circle) return { ring: true, around: cut }
  return { ring: false, around: circleBox(circle, screen) }
}

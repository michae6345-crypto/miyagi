/**
 * Feature: drawer. Where the Diagram flyout goes: in open space, never over the learner's editor (Eyuel's test, Nov 28:
 * the diagram always opened left of the panel, over VS Code). Pure math, no React.
 *
 * The app does not read the editor's window. It knows where the engine puts it (server/workspace/layout.py): in a
 * "Just teach me" lesson VS Code fills the work area left of the docked panel (PANEL_GAP of air), in a video lesson the
 * left part of the work area (common/screenLayout.ts videoLayout). editorGuess mirrors that. A window the learner moved
 * is theirs and the guess can be off: the flyout still never covers miyagi's own panel area by mistake.
 *
 * placeFlyout looks for free room beside the panel, clear of the editor and any other blocked rect (the video player):
 *   1. room that touches the panel (it tucks OVERLAP under it and reads as one piece), the wider side first;
 *   2. any other free room at least `min` wide, the widest first, placed on its edge nearest the panel;
 *   3. no room anywhere: over the panel itself, so the editor stays clear.
 */
import type { Rect } from '../../core/lesson'

export type FlyPlace = {
  /** Left edge and width, window coordinates. */
  x: number
  w: number
  /** The direction it slides in from: +1 = from its right, -1 = from its left. */
  from: 1 | -1
  /** It touches the panel: the joined side tucks under the panel's edge. */
  attached: boolean
  /** No free room: it sits over the panel. */
  over: boolean
}

export type FlyInput = {
  /** The usable span, left and right (work area minus the air at its edges). */
  lo: number
  hi: number
  /** The panel (or its handle) the flyout belongs to. */
  panel: Rect
  /** Rects the flyout must not cover (the editor, the video player). Only ones beside the flyout's band count. */
  blocked: Rect[]
  /** The flyout's vertical band, to tell which blocked rects matter. */
  top: number
  bottom: number
  /** Preferred and smallest width. */
  want: number
  min: number
  /** How far it tucks under the panel when attached. */
  overlap: number
  /** Air kept from a blocked rect. */
  gap: number
}

type Span = { a: number; b: number }

/** [lo, hi] minus the cut spans, left to right. */
export function freeSpans(lo: number, hi: number, cuts: Span[]): Span[] {
  const sorted = cuts.filter((c) => c.b > c.a).sort((p, q) => p.a - q.a)
  const out: Span[] = []
  let at = lo
  for (const c of sorted) {
    if (c.b <= at) continue
    if (c.a > at) out.push({ a: at, b: Math.min(c.a, hi) })
    at = Math.max(at, c.b)
    if (at >= hi) break
  }
  if (at < hi) out.push({ a: at, b: hi })
  return out.filter((s) => s.b - s.a > 0)
}

export function placeFlyout(i: FlyInput): FlyPlace {
  const inLeft = i.panel.x + i.overlap
  const inRight = i.panel.x + i.panel.w - i.overlap
  const cuts: Span[] = [{ a: inLeft, b: inRight }]
  for (const r of i.blocked) {
    if (r.w <= 0 || r.h <= 0) continue
    if (r.y >= i.bottom || r.y + r.h <= i.top) continue
    cuts.push({ a: r.x - i.gap, b: r.x + r.w + i.gap })
  }
  const spans = freeSpans(i.lo, i.hi, cuts).filter((s) => s.b - s.a >= i.min)
  const width = (s: Span): number => s.b - s.a
  const touching = spans.filter((s) => s.b === inLeft || s.a === inRight).sort((p, q) => width(q) - width(p))
  const pick = touching[0] ?? [...spans].sort((p, q) => width(q) - width(p))[0]
  if (!pick) {
    // Nowhere free: over the panel, sliding in from the screen edge it docks on.
    const center = (i.lo + i.hi) / 2
    return { x: i.panel.x, w: i.panel.w, from: i.panel.x + i.panel.w / 2 >= center ? 1 : -1, attached: false, over: true }
  }
  const w = Math.min(i.want, width(pick))
  const leftOfPanel = pick.b <= inLeft
  const attached = pick === touching[0]
  return leftOfPanel ? { x: pick.b - w, w, from: 1, attached, over: false } : { x: pick.a, w, from: -1, attached, over: false }
}

/** Air between the editor and the docked panel (server/workspace/layout.py PANEL_GAP). */
const EDITOR_GAP = 16

/**
 * Where the engine puts the learner's editor (window coordinates). lesson: the work area left of the docked panel's
 * spot (`dockX`, the panel's home: the engine keeps that room even when the learner drags the panel away). video: the
 * editor box of the shared video layout.
 */
export function editorGuess(work: Rect, dockX: number, video?: Rect): Rect {
  if (video) return video
  return { x: work.x, y: work.y, w: Math.max(0, dockX - EDITOR_GAP - work.x), h: work.h }
}

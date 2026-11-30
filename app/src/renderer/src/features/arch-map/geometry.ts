/**
 * Feature: arch-map. Where the board goes, which code rects can take a branch, where the branch leaves the part's
 * loop and where the note sits beside the code. Pure (no React, no DOM): checked offline in
 * test/archMapGeometry.test.ts. Design: app/agents/architecture-map-design.md "Geometry".
 *
 * Window coordinates (the overlay window's own space) unless a name says screen. Screen = window + layout.origin: the
 * engine's space (code.located rects, layout.editor).
 *
 *   boardRect     the board's place: right on the panel's right edge, its left clear of the code, top with the flyout
 *   flyoutFallback where the small flyout would sit when the board opens without one (the step's focus view)
 *   codeRight     the right edge of the code the probe found (what the board keeps clear of)
 *   clipCode      a code rect the branch may land on (on this display, in VS Code, clear of the board, a whole span)
 *   codeLoopRect  what the code loop is drawn round: the lines' rect a little shorter, so it stays off the next lines
 *   elementRing   the loop's own box round a part of the drawing (buddy marks.ts ringBox)
 *   elementBox    the drawing's box for a part's element ('weights:k' falls back to 'weights')
 *   leftmost      nothing lit to the left of this element: the input column, whose branch leaves sideways
 *   branchFrom    where the branch leaves the part's loop, and which way
 *   noteSpot      where the part's note sits beside the code loop
 */
import type { Layout } from '../../../../preload/api'
import { grow, intersects, isUsableRect, overlapShare, toLocal, type Point, type Rect } from '../../core/geometry'
import { ringBox } from '../buddy/marks'
import { lineHitsRect } from '../annotate/geometry'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

// ---- the board --------------------------------------------------------------------------------------------------

/**
 * codeGap  the board's left edge stays this far right of the code's right edge
 * minW     the board is never narrower than this (the drawing needs the room)
 * bottom   its height stops this far above the work area's bottom
 * minH     never less tall than this, however low the flyout's top is
 */
export const BOARD = { codeGap: 72, minW: 480, bottom: 16, minH: 160 } as const

/** The board's place: its left, top and width are fixed while it is open; it hugs its content up to maxH. */
export type BoardPlace = { x: number; y: number; w: number; maxH: number }

/**
 * The board (design "Geometry"): right = the panel's right edge; left = codeRight + codeGap, never left of the
 * flyout and never closer than minW to the right (so at least minW wide); top = the flyout's top; height down to the
 * work area's bottom less `bottom`. Without code rects (codeRight undefined) the left is the flyout's left.
 * At 1440x900 with the panel at 1064-1424 and the flyout at 664-1084: x 664-1424, covering the panel, never the code.
 */
export function boardRect(layout: Pick<Layout, 'workArea'>, flyout: Rect, panel: Rect, codeRight?: number): BoardPlace {
  const right = panel.x + panel.w
  const want = codeRight !== undefined && Number.isFinite(codeRight) ? codeRight + BOARD.codeGap : flyout.x
  const x = Math.min(right - BOARD.minW, Math.max(flyout.x, want))
  const y = flyout.y
  const wa = layout.workArea
  return { x, y, w: right - x, maxH: Math.max(BOARD.minH, wa.y + wa.height - BOARD.bottom - y) }
}

/** The small flyout's usual place (Flyout.tsx: FLY_W wide, tucked OVERLAP under the panel's left edge). */
export const FLYOUT = { w: 420, overlap: 20, h: 360 } as const

/**
 * Where the small flyout would be, for a board that opens without one on screen (the step's focus view opens the
 * board at once): left of the panel, tucked under it, top at max(panel top, `top`), `top` being the island's bottom
 * plus its air. About x 664-1084 at 1440x900.
 */
export function flyoutFallback(panel: Rect, top: number): Rect {
  return { x: panel.x - FLYOUT.w + FLYOUT.overlap, y: Math.max(panel.y, top), w: FLYOUT.w, h: FLYOUT.h }
}

/** The right edge of the code the probe found (window coordinates in, window out); undefined with no rect. */
export function codeRight(rects: readonly (Rect | undefined)[]): number | undefined {
  let right: number | undefined
  for (const r of rects) if (isUsableRect(r)) right = Math.max(right ?? -Infinity, r.x + r.w)
  return right
}

// ---- the code rect ----------------------------------------------------------------------------------------------

/**
 * onScreen  at least this share of the lines is on this display
 * inEditor  at least this share is inside the VS Code window (layout.editor), when it is known
 * boardGap  no closer to the board than this (screen points)
 * minW      narrower than this is not a line of code
 * lineH     points per line: outside this range only part of the span is on screen (or it is not code at all)
 */
export const CLIP = { onScreen: 0.5, inEditor: 0.9, boardGap: 8, minW: 20, lineH: [14, 40] } as const

/**
 * The code lines' rect in window coordinates, or undefined when a branch must not land there. Every rule must pass
 * (design "Code rect check"): at least half on this display, inside the VS Code window, not within boardGap of the
 * board, w >= minW, and h / lines between lineH. `code`, `board` and `editor` are SCREEN points; `lines` is the
 * span's line count (endLine - line + 1).
 */
export function clipCode(code: Rect | undefined, layout: Pick<Layout, 'origin' | 'width' | 'height'>, board?: Rect, editor?: Rect, lines = 1): Rect | undefined {
  if (!isUsableRect(code)) return undefined
  const local = toLocal(code, layout.origin)
  if (overlapShare(local, { x: 0, y: 0, w: layout.width, h: layout.height }) < CLIP.onScreen) return undefined
  if (isUsableRect(editor) && overlapShare(code, editor) < CLIP.inEditor) return undefined
  if (isUsableRect(board) && intersects(grow(board, CLIP.boardGap), code)) return undefined
  if (code.w < CLIP.minW) return undefined
  const per = code.h / Math.max(1, Math.round(lines))
  if (per < CLIP.lineH[0] || per > CLIP.lineH[1]) return undefined
  return local
}

/**
 * trim  the code loop is drawn round the lines' rect less this much at its top and its bottom (px): a line's rect is
 *       its whole 18 px pitch, and the loop's swell round the full pitch runs into the lines above and below
 * minH  never trimmed below this height
 */
export const CODE_LOOP = { trim: 1.5, minH: 12 } as const

/** The rect the code loop is drawn round (Branch: stroke 2's reach()): the lines' rect trimmed vertically (CODE_LOOP). */
export function codeLoopRect(code: Rect): Rect {
  const h = Math.max(Math.min(code.h, CODE_LOOP.minH), code.h - 2 * CODE_LOOP.trim)
  return { x: code.x, y: code.y + (code.h - h) / 2, w: code.w, h }
}

// ---- the part on the drawing ------------------------------------------------------------------------------------

/** The loop's own box round an element of the drawing (what buddy's reach() draws round it). `within`: the screen. */
export function elementRing(box: Rect, within?: Rect): Rect {
  return ringBox(box, within)
}

/** The drawing's box for an element: 'weights:k' falls back to 'weights' (the middle band) when the band has none. */
export function elementBox(element: string | undefined, boxes: Readonly<Record<string, Rect>>): Rect | undefined {
  if (!element) return undefined
  const own = boxes[element]
  if (own) return own
  return element.startsWith('weights:') ? boxes.weights : undefined
}

/** Is this element lit? `lit` undefined: everything is. A lit 'weights' lights every band. */
export function isLit(element: string, lit?: readonly string[]): boolean {
  if (!lit) return true
  return lit.includes(element) || (element.startsWith('weights:') && lit.includes('weights'))
}

/**
 * Nothing lit lies to the left of this element's box (by the other boxes' centers): the input column. Its branch
 * leaves the loop sideways, straight for the code; every other part's branch arcs up over the dimmed columns.
 */
export function leftmost(element: string, boxes: Readonly<Record<string, Rect>>, lit?: readonly string[]): boolean {
  const own = elementBox(element, boxes)
  if (!own) return false
  for (const [el, r] of Object.entries(boxes)) {
    if (el === element || r === own || !isLit(el, lit)) continue
    if (r.x + r.w / 2 < own.x) return false
  }
  return true
}

/**
 * up      the heading of a branch that leaves from the loop's top: up and to the left, so it arcs over the drawing
 * room    with less than this above the loop (px, to `within`'s top) that arc flattens, so it stays on screen
 */
export const BRANCH = { up: { x: -0.85, y: -0.5 }, room: 160 } as const

/**
 * Where the branch to the code leaves the part's loop (`ring`: the loop's box) and the way it heads. The input
 * column (`input`, nothing lit to its left) leaves from the loop's left middle, heading left. Every other part leaves
 * from the loop's top center, heading up and left, so it arcs over the dimmed columns and crosses the board's left
 * edge high before it drops into the code.
 */
export function branchFrom(ring: Rect, input: boolean, within?: Rect): { from: Point; heading: Point } {
  if (input) return { from: { x: ring.x, y: ring.y + ring.h / 2 }, heading: { x: -1, y: 0 } }
  const top = within ? ring.y - within.y : BRANCH.room
  const lift = clamp(top / BRANCH.room, 0.2, 1)
  return { from: { x: ring.x + ring.w / 2, y: ring.y }, heading: { x: BRANCH.up.x, y: BRANCH.up.y * lift } }
}

// ---- the note ---------------------------------------------------------------------------------------------------

/**
 * gap       between the code loop and the note
 * right     the note goes right of the loop only with at least this much room before the board
 * boardGap  the note's right edge stays this far left of the board
 * edge      kept from the screen's top and bottom
 * maxW      the note is never wider than this
 * minW      nor narrower than this (it wraps to its 2 lines)
 * clear     kept this far off the branch
 * slide     the step it slides along the loop to get off the branch
 */
export const NOTE = { gap: 10, right: 200, boardGap: 8, edge: 12, maxW: 260, minW: 120, clear: 4, slide: 6 } as const
export type NoteSide = 'right' | 'below' | 'above'
export type NoteSpot = Point & { w: number; side: NoteSide }

/**
 * Where the part's note goes (its top-left and width, window coordinates). `ring`: the loop round the code lines;
 * `size`: the note's size as measured (or guessed); `boardLeft`: the board's left edge; `bounds`: the display;
 * `branch`: the branch's centerline, which the note keeps off when it can; `code`: the code lines' own rect (default:
 * the loop), whose left edge the note starts at below or above.
 *   right  of the loop when at least NOTE.right px are free before boardLeft - boardGap (short lines leave room),
 *          sliding down (then up) along the loop until it is off the branch;
 *   below  else, left-aligned with the code (not the loop, which swells left over the gutter: the line numbers);
 *   above  when below doesn't fit or crosses the branch.
 * Its width is min(maxW, the room before the board), never less than minW.
 */
export function noteSpot(ring: Rect, size: { w: number; h: number }, boardLeft: number, bounds: Rect, branch?: readonly Point[], code: Rect = ring): NoteSpot {
  const limit = boardLeft - NOTE.boardGap
  const y0 = bounds.y + NOTE.edge
  const y1 = bounds.y + bounds.h - NOTE.edge
  const h = size.h
  const clear = (x: number, y: number, w: number): boolean => !branch || branch.length === 0 || !lineHitsRect(branch, { x, y, w, h }, NOTE.clear)
  const fits = (y: number): boolean => y >= y0 && y + h <= y1

  const rx = ring.x + ring.w + NOTE.gap
  const free = limit - rx
  if (free >= NOTE.right) {
    const w = Math.min(size.w, NOTE.maxW, free)
    const mid = clamp(ring.y + ring.h / 2 - h / 2, y0, Math.max(y0, y1 - h))
    if (clear(rx, mid, w)) return { x: rx, y: mid, w, side: 'right' }
    for (let d = NOTE.slide; d <= ring.h / 2 + h; d += NOTE.slide) {
      for (const y of [mid + d, mid - d]) if (fits(y) && clear(rx, y, w)) return { x: rx, y, w, side: 'right' }
    }
  }

  // Under (or over) the loop, from the code's left edge: the gutter is left of the code, so never further left than that.
  const x = Math.max(code.x, bounds.x + NOTE.edge)
  const w = Math.max(NOTE.minW, Math.min(size.w, NOTE.maxW, limit - x))
  const below = ring.y + ring.h + NOTE.gap
  const above = ring.y - NOTE.gap - h
  const spots: Array<{ y: number; side: NoteSide }> = [
    { y: below, side: 'below' },
    { y: above, side: 'above' }
  ]
  const best = spots.find((s) => fits(s.y) && clear(x, s.y, w)) ?? spots.find((s) => fits(s.y))
  if (best) return { x, y: best.y, w, side: best.side }
  return { x, y: clamp(below, y0, Math.max(y0, y1 - h)), w, side: 'below' }
}

// ---- reading the drawing ----------------------------------------------------------------------------------------

/**
 * A DOM rect (getBoundingClientRect) in the overlay window's coordinates: `root` is the overlay root's own client
 * rect and `k` undoes the browser stage's CSS scale (buddy Reach.tsx frame(); 1 in Electron).
 */
export function toWindow(r: { left: number; top: number; width: number; height: number }, root: { left: number; top: number }, k: number): Rect {
  return { x: (r.left - root.left) * k, y: (r.top - root.top) * k, w: r.width * k, h: r.height * k }
}

/** Two sets of element boxes are the same to within `tol` px (so a re-read that moved nothing re-renders nothing). */
export function sameBoxes(a: Readonly<Record<string, Rect>>, b: Readonly<Record<string, Rect>>, tol = 0.5): boolean {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) {
    const p = a[k]
    const q = b[k]
    if (!q || Math.abs(p.x - q.x) > tol || Math.abs(p.y - q.y) > tol || Math.abs(p.w - q.w) > tol || Math.abs(p.h - q.h) > tol) return false
  }
  return true
}

/**
 * Feature: explain-select ("Explain what I highlight", Nov 28). The pure part, tested offline (test/explainSelect.test.ts):
 *
 *   chipSpot    where bon's Explain chip goes: just under the selection's right end (its lines' rect from the engine),
 *               stepped left off the lesson panel and anything reserved, always inside the work area; with no rect, in
 *               the right column (under the lesson panel, else at the work area's top right)
 *   panelSpot   where the explanation opens: the RIGHT column the lesson panel lives in (360 wide, 16 in), under the
 *               panel when there is room, else over the panel's lower part; never left of that column, so it never
 *               covers the editor or the selection
 *   overlaps    two rects touch
 *
 * All rects here are this overlay window's own coordinates (core/geometry toLocal of the engine's screen points).
 */
export type Rect = { x: number; y: number; w: number; h: number }
export type View = { width: number; height: number; workArea: Rect }

export const CHIP_W = 118
export const CHIP_H = 34
export const PANEL_W = 360
export const INSET = 16
/** Top of the right column with no lesson panel (theme.dock.top: under the menu bar and the island). */
export const COLUMN_TOP = 52
const GAP = 10
/** Below this much room under the lesson panel, the explanation sits over the panel's lower part instead. */
export const MIN_ROOM = 170
export const PANEL_MAX_H = 320

export function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

/** The right column's left edge (where the lesson panel docks). */
export function columnX(view: View): number {
  const wa = view.workArea
  return wa.x + wa.w - INSET - PANEL_W
}

export function chipSpot(view: View, sel: Rect | undefined, avoid: readonly Rect[] = [], dock?: Rect): { x: number; y: number } {
  const wa = view.workArea
  const fit = (x: number, y: number): { x: number; y: number } => ({
    x: clamp(x, wa.x + 8, wa.x + wa.w - 8 - CHIP_W),
    y: clamp(y, wa.y + 8, wa.y + wa.h - 8 - CHIP_H)
  })
  if (!sel) {
    if (dock) return fit(dock.x + dock.w - CHIP_W, dock.y + dock.h + GAP)
    return fit(columnX(view) + PANEL_W - CHIP_W, Math.max(COLUMN_TOP, wa.y + GAP))
  }
  // Just under the selection's last line, at its right end; above its first line when the bottom has no room.
  let x = sel.x + sel.w - CHIP_W
  let y = sel.y + sel.h + 4
  if (y + CHIP_H > wa.y + wa.h - 8) y = sel.y - CHIP_H - 4
  let box = { x, y, w: CHIP_W, h: CHIP_H }
  for (const r of avoid) {
    if (overlaps(box, r, 4)) {
      x = r.x - CHIP_W - 8 // step left of the lesson panel (or whatever is reserved there)
      box = { ...box, x }
    }
  }
  return fit(x, y)
}

export function panelSpot(view: View, dock: Rect | undefined, wantH: number): Rect {
  const wa = view.workArea
  const x = columnX(view)
  const bottom = wa.y + wa.h - INSET
  const h = clamp(wantH, 96, PANEL_MAX_H)
  if (dock) {
    const below = dock.y + dock.h + GAP
    if (bottom - below >= Math.min(h, MIN_ROOM)) return { x, y: below, w: PANEL_W, h: Math.min(h, bottom - below) }
    // No room under the panel: over its lower part, still in the right column.
    return { x, y: Math.max(dock.y + 48, bottom - h), w: PANEL_W, h: Math.min(h, bottom - dock.y - 48) }
  }
  const top = Math.max(COLUMN_TOP, wa.y + GAP)
  return { x, y: top, w: PANEL_W, h: Math.min(h, bottom - top) }
}

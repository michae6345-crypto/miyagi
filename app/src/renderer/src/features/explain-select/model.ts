/**
 * Feature: explain-select ("Explain what I highlight", Nov 28). The pure part, tested offline (test/explainSelect.test.ts):
 *
 *   chipSpot    where bon's Explain chip goes: just under the selection's right end (its lines' rect from the engine),
 *               stepped left off the lesson panel and anything reserved, always inside the work area; with no rect, in
 *               the right column (under the lesson panel, else at the work area's top right)
 *   panelSpot   where the explanation opens: the RIGHT column the lesson panel lives in (360 wide, 16 in), under the
 *               panel when there is room, else over the panel in its largest free gap; never left of that column, so it never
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
/** Below this much room under the lesson panel, the explanation sits over the panel, in its largest free gap. */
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

/** The lesson panel's bottom this tall stays clear (Next step, Check, the keys line): never covered. */
export const DOCK_FOOTER = 72
/** The lesson panel's header this tall stays clear too (its title and collapse). */
export const DOCK_HEADER = 48

export function chipSpot(view: View, sel: Rect | undefined, avoid: readonly Rect[] = [], dock?: Rect): { x: number; y: number } {
  const wa = view.workArea
  const fit = (x: number, y: number): { x: number; y: number } => ({
    x: clamp(x, wa.x + 8, wa.x + wa.w - 8 - CHIP_W),
    y: clamp(y, wa.y + 8, wa.y + wa.h - 8 - CHIP_H)
  })
  if (!sel) {
    if (dock) {
      // Under the lesson panel when there is room, else just left of its top (never over the panel).
      if (dock.y + dock.h + GAP + CHIP_H <= wa.y + wa.h - 8) return fit(dock.x + dock.w - CHIP_W, dock.y + dock.h + GAP)
      return fit(dock.x - CHIP_W - GAP, dock.y + 12)
    }
    return fit(columnX(view) + PANEL_W - CHIP_W, Math.max(COLUMN_TOP, wa.y + GAP))
  }
  // Just under the selection's last line, at its right end; above its first line when the bottom has no room.
  const below = sel.y + sel.h + 4
  const y = below + CHIP_H > wa.y + wa.h - 8 ? sel.y - CHIP_H - 4 : below
  let x = sel.x + sel.w - CHIP_W
  // Step left off whatever is reserved there (the lesson panel), re-checking every rect after each step.
  for (let i = 0; i < avoid.length + 1; i++) {
    const hit = avoid.find((r) => overlaps({ x, y, w: CHIP_W, h: CHIP_H }, r, 4))
    if (!hit) break
    x = hit.x - CHIP_W - 8
  }
  const at = fit(x, y)
  return at
}

/**
 * `clear`: rects that must stay clickable inside the lesson panel (its buttons, measured by the layer: Check my work,
 * Next step, Show me ...). With no room under the panel the explanation sits over the panel, in the LARGEST free gap
 * between its header, its controls and its footer. It never leaves the right column (left of it is the editor, which
 * layout.fit puts right beside the panel); when even the largest gap is under 96 pt the box is still 96 tall (it may cover a neighbouring control until closed).
 */
export function panelSpot(view: View, dock: Rect | undefined, wantH: number, clear: readonly Rect[] = []): Rect {
  const wa = view.workArea
  const bottom = wa.y + wa.h - INSET
  const h = clamp(wantH, 96, PANEL_MAX_H)
  if (dock) {
    // The lesson panel's own column (it may be dragged, or the wider Mini variant): same x and width.
    const x = dock.x
    const w = dock.w
    const below = dock.y + dock.h + GAP
    const room = bottom - below
    if (room >= Math.min(h, MIN_ROOM) || room >= 96) return { x, y: below, w, h: Math.min(h, room) }
    const g = largestGap(dock.y + DOCK_HEADER, dock.y + dock.h - DOCK_FOOTER, clear)
    const gh = Math.max(96, g.end - g.start) // a short gap still gets a readable box (it scrolls)
    const y = Math.min(g.start, Math.max(dock.y + DOCK_HEADER, dock.y + dock.h - DOCK_FOOTER - gh))
    const ph = Math.min(h, gh)
    return { x, y: Math.max(wa.y + 8, Math.min(y, bottom - ph)), w, h: ph } // never past the work area's bottom
  }
  const x = columnX(view)
  const top = Math.max(COLUMN_TOP, wa.y + GAP)
  return { x, y: top, w: PANEL_W, h: Math.min(h, bottom - top) }
}

/** The largest free stretch of [top, end] between `clear` rects (each with GAP around it). */
export function largestGap(top: number, end: number, clear: readonly Rect[]): { start: number; end: number } {
  const rs = clear.filter((r) => r.y + r.h > top && r.y < end).sort((a, b) => a.y - b.y)
  let best = { start: top, end: top }
  let at = top
  for (const r of rs) {
    const stop = r.y - GAP
    if (stop - at > best.end - best.start) best = { start: at, end: stop }
    at = Math.max(at, r.y + r.h + GAP)
  }
  if (end - at > best.end - best.start) best = { start: at, end }
  return best
}

/**
 * Feature: library. The lesson menu's keyboard and filter logic, pure (no DOM): LessonMenu.tsx keeps a NavState and
 * feeds it keys; whatever the key means comes back as an effect. Unit-tested in test/lessonMenu.test.ts.
 *
 *   Arrow Down / Up    next / previous enabled row (disabled rows are skipped), wrapping
 *   Home / End         first / last enabled row
 *   Enter / Space      activate (a row with a submenu opens it instead; Space types while a filter is on)
 *   Arrow Right        open the active row's submenu
 *   Arrow Left / Esc   close the submenu (focus back on its row); Esc with no submenu closes the menu, focus to the trigger
 *   Tab                close (focus moves on as usual)
 *   a letter           more than FILTER_MIN_ROWS rows: type-to-filter (Backspace edits it); fewer: jump to the next row
 *                      that starts with it
 *
 * Also here: where the menu goes (placeMenu: at the pointer or under the trigger, kept inside the window) and where a
 * submenu goes (placeSub: beside its row, flipped left at the right edge).
 */
import type { MenuItem } from './menuOptions'

/** More rows than this and typing filters them (Linear's "..." menu). Fewer: a letter jumps to a row. */
export const FILTER_MIN_ROWS = 7
export const MAX_FILTER = 40

export type NavState = {
  /** The highlighted row in the top list (an index into visibleItems), -1 for none. */
  active: number
  filter: string
  /** An open submenu: its row's id and the highlighted row inside it. */
  sub?: { parent: string; active: number }
}

export type NavEffect =
  | { kind: 'none' }
  /** Run a row. path: [parent id, row id] for a submenu row, [row id] for a top-level one. */
  | { kind: 'activate'; path: string[] }
  | { kind: 'close'; refocus: boolean }

const NONE: NavEffect = { kind: 'none' }

export const canFilter = (items: MenuItem[]): boolean => items.length >= FILTER_MIN_ROWS

/** The rows a filter keeps (label match, any case). An empty filter keeps them all. */
export function visibleItems(items: MenuItem[], filter: string): MenuItem[] {
  const q = filter.trim().toLowerCase()
  return q ? items.filter((i) => i.label.toLowerCase().includes(q)) : items
}

/** The next enabled row from `from` going `dir` (1 / -1), wrapping; -1 when every row is disabled. */
export function step(list: MenuItem[], from: number, dir: 1 | -1): number {
  const n = list.length
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n
    if (!list[i]?.disabled) return i
  }
  return -1
}
export const firstEnabled = (list: MenuItem[]): number => step(list, -1, 1)
export const lastEnabled = (list: MenuItem[]): number => step(list, list.length, -1)

/** The state a menu opens in: the first enabled row highlighted (keyboard users land inside it). */
export function openState(items: MenuItem[]): NavState {
  return { active: firstEnabled(items), filter: '' }
}

function subOf(items: MenuItem[], s: NavState): MenuItem[] | undefined {
  return s.sub ? items.find((i) => i.id === s.sub!.parent)?.sub : undefined
}

/** The mouse is over a row: it becomes the active one (in the top list, or inside the open submenu). */
export function hover(s: NavState, items: MenuItem[], id: string, inSub = false): NavState {
  if (inSub && s.sub) {
    const i = (subOf(items, s) ?? []).findIndex((r) => r.id === id)
    return i < 0 || s.sub.active === i ? s : { ...s, sub: { ...s.sub, active: i } }
  }
  const list = visibleItems(items, s.filter)
  const i = list.findIndex((r) => r.id === id)
  if (i < 0 || list[i].disabled) return s
  // Moving onto another row closes an open submenu; onto the submenu's own row keeps it.
  const sub = s.sub && list[i].id === s.sub.parent ? s.sub : undefined
  return { ...s, active: i, sub }
}

/** Open the active row's submenu (highlighting its first enabled row). No submenu: unchanged. */
export function openSub(s: NavState, items: MenuItem[]): NavState {
  const row = visibleItems(items, s.filter)[s.active]
  if (!row?.sub?.length || row.disabled) return s
  return { ...s, sub: { parent: row.id, active: firstEnabled(row.sub) } }
}

/** One key, as KeyboardEvent.key. Returns the next state and what the component should do. */
export function navKey(s: NavState, items: MenuItem[], key: string): { state: NavState; effect: NavEffect } {
  const list = visibleItems(items, s.filter)
  const sub = subOf(items, s)
  // Inside an open submenu: arrows move within it, Left / Esc close it, Enter runs its row.
  if (s.sub && sub) {
    const a = s.sub.active
    switch (key) {
      case 'ArrowDown':
      case 'ArrowUp':
        return { state: { ...s, sub: { ...s.sub, active: step(sub, a, key === 'ArrowDown' ? 1 : -1) } }, effect: NONE }
      case 'Home':
        return { state: { ...s, sub: { ...s.sub, active: firstEnabled(sub) } }, effect: NONE }
      case 'End':
        return { state: { ...s, sub: { ...s.sub, active: lastEnabled(sub) } }, effect: NONE }
      case 'ArrowLeft':
      case 'Escape':
        return { state: { ...s, sub: undefined }, effect: NONE }
      case 'Enter':
      case ' ': {
        const row = sub[a]
        return row && !row.disabled ? { state: s, effect: { kind: 'activate', path: [s.sub.parent, row.id] } } : { state: s, effect: NONE }
      }
      case 'Tab':
        return { state: { ...s, sub: undefined }, effect: { kind: 'close', refocus: false } }
      default:
        return { state: s, effect: NONE }
    }
  }
  const filtering = canFilter(items)
  switch (key) {
    case 'ArrowDown':
    case 'ArrowUp':
      return { state: { ...s, active: step(list, s.active, key === 'ArrowDown' ? 1 : -1) }, effect: NONE }
    case 'Home':
      return { state: { ...s, active: firstEnabled(list) }, effect: NONE }
    case 'End':
      return { state: { ...s, active: lastEnabled(list) }, effect: NONE }
    case 'ArrowRight':
      return { state: openSub(s, items), effect: NONE }
    case 'Escape':
      return { state: s, effect: { kind: 'close', refocus: true } }
    case 'Tab':
      return { state: s, effect: { kind: 'close', refocus: false } }
    case 'Backspace':
      if (!filtering || !s.filter) return { state: s, effect: NONE }
      return { state: withFilter(s, items, s.filter.slice(0, -1)), effect: NONE }
    case ' ':
      if (filtering && s.filter) return { state: withFilter(s, items, s.filter + ' '), effect: NONE }
      return activate(s, items, list) // Space activates, as Enter does
    case 'Enter':
      return activate(s, items, list)
    default:
      if (key.length !== 1 || !/\S/.test(key)) return { state: s, effect: NONE }
      if (filtering) return { state: withFilter(s, items, (s.filter + key).slice(0, MAX_FILTER)), effect: NONE }
      return { state: { ...s, active: typeahead(list, s.active, key) }, effect: NONE }
  }
}

function activate(s: NavState, items: MenuItem[], list: MenuItem[]): { state: NavState; effect: NavEffect } {
  const row = list[s.active]
  if (!row || row.disabled) return { state: s, effect: NONE }
  if (row.sub?.length) return { state: openSub(s, items), effect: NONE }
  return { state: s, effect: { kind: 'activate', path: [row.id] } }
}

function withFilter(s: NavState, items: MenuItem[], filter: string): NavState {
  return { active: firstEnabled(visibleItems(items, filter)), filter, sub: undefined }
}

/** The next enabled row after `from` whose label starts with `ch` (any case); `from` when there is none. */
export function typeahead(list: MenuItem[], from: number, ch: string): number {
  const c = ch.toLowerCase()
  const n = list.length
  for (let k = 1; k <= n; k++) {
    const i = (from + k + n) % n
    if (!list[i].disabled && list[i].label.toLowerCase().startsWith(c)) return i
  }
  return from
}

// ---- placement --------------------------------------------------------------------------------------------------------

export type Box = { x: number; y: number; w: number; h: number }
export type Size = { w: number; h: number }
/** Kept this far from the window's edges. */
export const EDGE = 8

/**
 * Where the menu's top-left goes. `at`: the pointer (a right-click) or the trigger's box (a click: under it, lined up
 * with its `align` edge, above it when there is no room below). Always inside the window.
 */
export function placeMenu(at: { x: number; y: number } | Box, size: Size, view: Size, align: 'left' | 'right' = 'right', gap = 4): { x: number; y: number } {
  let x: number
  let y: number
  if ('w' in at) {
    x = align === 'right' ? at.x + at.w - size.w : at.x
    y = at.y + at.h + gap
    if (y + size.h > view.h - EDGE && at.y - gap - size.h >= EDGE) y = at.y - gap - size.h
  } else {
    x = at.x
    y = at.y
    if (x + size.w > view.w - EDGE) x = at.x - size.w // flip left of the pointer, as macOS does
    if (y + size.h > view.h - EDGE) y = at.y - size.h
  }
  return { x: clamp(x, EDGE, view.w - EDGE - size.w), y: clamp(y, EDGE, view.h - EDGE - size.h) }
}

/** Where a submenu goes: beside its row (right, else left), its top on the row's, inside the window. */
export function placeSub(row: Box, size: Size, view: Size, gap = 2): { x: number; y: number } {
  const right = row.x + row.w + gap
  const x = right + size.w <= view.w - EDGE ? right : row.x - gap - size.w
  return { x: clamp(x, EDGE, view.w - EDGE - size.w), y: clamp(row.y - 4, EDGE, view.h - EDGE - size.h) }
}

function clamp(v: number, lo: number, hi: number): number {
  return hi < lo ? lo : Math.min(hi, Math.max(lo, v))
}

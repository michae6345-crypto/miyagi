/**
 * The first click on the island (demo test 1, G5). Pure, so test/firstClick.test.ts runs it with node --test.
 *
 * Why the first click was lost: the overlay ignores the mouse until main's poll (overlay-raise.ts, every 15 ms) sees
 * the pointer over the island and stops ignoring. A move that lands on a button and clicks at once (Claude's clicks
 * in the demo, a quick flick) sends the press before the next tick, so macOS gives it to VS Code. island.log:
 * 05:14:38.294 grabbed=true at 1040,180 ("Start the lesson") in the same ms as the first hover; the sheet stayed
 * open; a second click 11 s later at the same spot closed it (05:14:49.598).
 *
 * The fix: a click catcher. While the island is on screen, a small transparent panel sits right under the overlay over
 * the island's box. The overlay still ignores the mouse there, so a press that comes before the grab falls to the
 * catcher instead of VS Code, and the catcher hands it to the overlay's page at the same point (./window.ts).
 * A non-activating panel that can't take focus: miyagi never becomes active and VS Code keeps the keyboard.
 */

/**
 * The catcher is off unless MIYAGI_FIRST_CLICK=1 (it is not yet checked on the Mac). Off, overlay-raise.ts never
 * makes the catcher window and the overlay works exactly as before.
 */
export const firstClickOn = (env: Record<string, string | undefined> = process.env): boolean => env.MIYAGI_FIRST_CLICK === '1'

export type Box = { x: number; y: number; w: number; h: number }

/** What the poll knows on each tick. */
export type CatchState = {
  /** The overlay window is on screen. */
  visible: boolean
  /** "Hide miyagi overlays" is on: nothing is drawn. */
  hidden: boolean
  /** A scroll pass is running: the mouse belongs to the app below for a moment. */
  passing: boolean
  /** Away (A8): the whole overlay is click-through on purpose. */
  away: boolean
  /** Another notch app's panel is open: we grab nothing. */
  muted: boolean
  /** We share the notch with another app: its core is not ours to catch. */
  coexist: boolean
  /** The island is drawn (a mode owns it, the launcher doesn't have it). */
  shown: boolean
  /** The island's box in screen points. */
  island: Box
}

/** Smaller than this is no target. */
const MIN = 4

/**
 * The box the catcher covers, or undefined when it must not catch anything. Inset to whole points (never wider than
 * the island), so it never takes a click just outside what is drawn.
 */
export function catchBox(s: CatchState): Box | undefined {
  if (!s.visible || s.hidden || s.passing || s.away || s.muted || s.coexist || !s.shown) return undefined
  const { x, y, w, h } = s.island
  if (![x, y, w, h].every(Number.isFinite)) return undefined
  const left = Math.ceil(x)
  const top = Math.ceil(y)
  const right = Math.floor(x + w)
  const bottom = Math.floor(y + h)
  if (right - left < MIN || bottom - top < MIN) return undefined
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export const sameBox = (a: Box | undefined, b: Box | undefined): boolean => (!a || !b ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)

/** Mouse events the catcher hands on. Wheel stays out: a scroll is not a click, and the grab comes a tick later. */
export const FORWARD: ReadonlySet<string> = new Set(['mouseMove', 'mouseDown', 'mouseUp'])

/** A point in the catcher's page as a point in the overlay's page (both in screen points). */
export function toOverlay(catcher: { x: number; y: number }, overlay: { x: number; y: number }, p: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.round(catcher.x + p.x - overlay.x), y: Math.round(catcher.y + p.y - overlay.y) }
}

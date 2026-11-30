/**
 * Feature: arch-map. Esc closes the board (design UX 8), everywhere.
 *
 * Esc never reaches the Electron overlay (core/keys.ts keyReaches: the overlay window is focusable: false), so while
 * the board is open main binds a global Escape (app/src/main/features/arch-map.ts): bridge.invoke('arch-map:esc', true)
 * on open, false on close. A press comes back as bridge.onFeature('arch-map:esc'). The browser stage has no main: a
 * window keydown Escape while the board is open does the same, and 'arch-map:esc' has a web stand-in that does nothing.
 * Either way: everything ends (store.end) and the diagram closes. If Escape is taken, the close button, Done and
 * Smaller view still end it.
 *
 * When main lets go on its own (the 10 min cap, lesson.ended) it broadcasts 'arch-map:esc-released': `held` clears, so
 * the next change while the board is open asks again. The overlay asks main to let go once when it starts, so a
 * reload while the board was open doesn't leave Escape bound until the cap.
 */
import { bridge, isElectron, registerWebHandler } from '../../bridge'
import { closeDiagram } from '../diagrams/store'
import { end, useArchMap } from './store'

export const ESC_CHANNEL = 'arch-map:esc'
/** main let go of Escape on its own (main/features/arch-map.ts RELEASED). */
export const RELEASED_CHANNEL = 'arch-map:esc-released'

/** Esc on the board: everything ends, then the diagram closes. */
export function escape(): void {
  end()
  closeDiagram()
}

const boardOpen = (): boolean => useArchMap.getState().view === 'board'

if (!isElectron) {
  registerWebHandler(ESC_CHANNEL, () => false)
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && boardOpen()) escape()
    })
  }
}

bridge.onFeature(ESC_CHANNEL, () => {
  if (boardOpen()) escape()
})

/** Ask main to hold (true) or let go of (false) Escape. */
function ask(on: boolean): void {
  try {
    void bridge.invoke(ESC_CHANNEL, on).catch(() => undefined)
  } catch {
    // no main handler (an older main): the board's own buttons still end it
  }
}

/** Whether main was last asked to hold Escape (and hasn't let go since). */
let held = false
useArchMap.subscribe((s) => {
  const want = s.view === 'board'
  if (want === held) return
  held = want
  ask(want)
})

bridge.onFeature(RELEASED_CHANNEL, () => {
  held = false
})

// The overlay starts with no board: whatever a previous load of it asked main to hold is let go.
const route = typeof location === 'undefined' ? '' : location.hash.replace(/^#\/?/, '') || 'overlay'
if (isElectron && route === 'overlay') ask(false)

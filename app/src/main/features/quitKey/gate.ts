/**
 * The quit key asks twice (demo test 1, G13: main.log shows a quit by the quit key 39 s after launch, with no confirm).
 * Pure, so test/quitKey.test.ts runs it with node --test.
 *
 *   const gate = createQuitGate()
 *   gate.press(now)   'confirm' the first time (the island asks for a second press), 'quit' on a second press within
 *                     CONFIRM_MS, and 'confirm' again after that (a fresh first press)
 */

/** How long the island waits for the second press. */
export const CONFIRM_MS = 2000
/** How long main waits for the island to say it really drew the ask ('quit:shown') before quitting anyway. */
export const SHOWN_MS = 400

export type QuitStep = 'confirm' | 'quit'

export type QuitGate = { press(now: number): QuitStep; armedUntil(): number }

export function createQuitGate(windowMs = CONFIRM_MS): QuitGate {
  let until = 0
  return {
    press(now) {
      if (now < until) {
        until = 0
        return 'quit'
      }
      until = now + windowMs
      return 'confirm'
    },
    armedUntil: () => until
  }
}

/**
 * Ask first only when the learner can see the ask: the overlay (where the island lives) is on screen and not hidden.
 * Otherwise (the sign-in gate is closed, overlays are hidden) nothing could show it, so the key quits at once.
 */
export const asksFirst = (s: { overlayVisible: boolean; overlaysHidden: boolean }): boolean => s.overlayVisible && !s.overlaysHidden

type Timer = unknown

export type QuitKeyDeps = {
  now: () => number
  /** The island could show the ask (asksFirst). */
  canAsk: () => boolean
  /** Tell the island to show the ask for `ms`. */
  ask: (ms: number) => void
  quit: (why: 'once' | 'twice' | 'unseen') => void
  setTimer: (fn: () => void, ms: number) => Timer
  clearTimer: (t: Timer) => void
}

/**
 * The quit key's whole flow (review round 1). The island can be on screen and still draw nothing (the launcher or
 * Settings has it, another notch app is open, the page is hung or reloading). So a first press asks, and the island
 * must answer 'quit:shown' within SHOWN_MS once it really drew the ask; with no answer, the key quits at once. Never a
 * key that does nothing.
 *   press()   the quit key went down
 *   shown()   the island drew the ask
 *   stop()    the app is quitting (any way): no more asks, no second quit
 */
export function createQuitKey(d: QuitKeyDeps, gate: QuitGate = createQuitGate()): { press(): void; shown(): void; stop(): void } {
  let waiting: Timer | undefined
  /** A quit is under way (ours, or another way: before-quit calls stop()). Nothing more happens after it. */
  let done = false
  const stopWaiting = (): void => {
    if (waiting !== undefined) d.clearTimer(waiting)
    waiting = undefined
  }
  const stop = (): void => {
    done = true
    stopWaiting()
  }
  const quit = (why: 'once' | 'twice' | 'unseen'): void => {
    stop()
    d.quit(why)
  }
  return {
    press() {
      if (done) return
      if (!d.canAsk()) return quit('once')
      const now = d.now()
      if (gate.press(now) === 'quit') return quit('twice')
      stopWaiting()
      d.ask(gate.armedUntil() - now)
      waiting = d.setTimer(() => {
        waiting = undefined
        if (!done) quit('unseen')
      }, SHOWN_MS)
    },
    shown() {
      if (done) return
      stopWaiting()
    },
    stop
  }
}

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

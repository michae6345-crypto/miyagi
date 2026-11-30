/**
 * Feature: lesson-card. The card's keyboard rules, pure so they are tested without a DOM (test/lessonCard.test.ts):
 * Escape closes, Tab and Shift+Tab stay inside the card (aria-modal), and on close the focus goes back to the control
 * that opened it (or a stand-in for it when a re-render replaced it), never into a page that is hidden or inert.
 * The same rules as the plan dialogs (plans/Dialogs.tsx) and the account sheet (shell/AccountSheet.tsx).
 */

/** What Tab may land on inside the card (visible and enabled). */
export const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export type KeyAct = 'close' | 'tab' | null

/** What a key does while the card is open. Everything else is the focused control's own. */
export function keyAction(key: string): KeyAct {
  if (key === 'Escape' || key === 'Esc') return 'close'
  if (key === 'Tab') return 'tab'
  return null
}

/**
 * Where Tab goes among `count` controls when the one at `at` has focus (-1: focus is outside the card). A number: move
 * focus there (wrap around, or pull it back in); null: let the browser move it to the next one as usual.
 */
export function trapTarget(count: number, at: number, shift: boolean): number | null {
  if (count <= 0) return null
  if (at < 0 || at >= count) return shift ? count - 1 : 0
  if (shift && at === 0) return count - 1
  if (!shift && at === count - 1) return 0
  return null
}

/** The bits of an element focus restore needs (a real HTMLElement, or a stand-in in tests). */
export type FocusTarget = { isConnected: boolean; closest: (selector: string) => unknown; focus: (o?: FocusOptions) => void }

/** Can focus go back there: still on the page, and not inside a hidden page or an open sheet (inert). */
export const canRefocus = (el: FocusTarget | null | undefined): el is FocusTarget => !!el && el.isConnected && !el.closest('[inert]')

/**
 * After the card has gone (next frame), focus the opener; if a re-render replaced it, the element `fallback` names
 * (e.g. the same row by its data attribute). Returns false when neither can take focus.
 */
export function restoreFocus(el: FocusTarget | null | undefined, fallback?: string, find: (selector: string) => FocusTarget | null = defaultFind): Promise<boolean> {
  return new Promise((resolve) => {
    const run = (): void => {
      const target = canRefocus(el) ? el : fallback ? find(fallback) : null
      if (!canRefocus(target)) return resolve(false)
      target.focus({ preventScroll: true })
      resolve(true)
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
    else setTimeout(run, 0)
  })
}

function defaultFind(selector: string): FocusTarget | null {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null
  return document.querySelector<HTMLElement>(selector)
}

/** The element focused right now (the opener, when nothing passed one). */
export function activeTarget(): FocusTarget | null {
  if (typeof document === 'undefined') return null
  const a = document.activeElement as (FocusTarget & { tagName?: string }) | null
  return a && a.tagName !== 'BODY' && typeof a.focus === 'function' ? a : null
}

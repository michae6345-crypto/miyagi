/**
 * Feature: library. The lesson menu's toast and its Undo, as data (no bridge, no DOM): core notify() takes no action,
 * so the library feature shows its own small toast (MenuToast.tsx, mounted once in the Library window). Remove from
 * library puts "Removed from your library · Undo" up for UNDO_MS; Undo sends library.restore (menuModel.ts). A window
 * with no toast host (the overlay) falls back to notify() for plain lines. Unit-tested in test/lessonMenu.test.ts.
 *
 * Nothing here runs until the learner acts: no timer, no store write, no engine call at load.
 */
import { create } from 'zustand'
import { MENU_COPY } from './menuOptions'

/** How long the Undo stays offered (and a plain line stays up). */
export const UNDO_MS = 8000
export const LINE_MS = 4000

export type Toast = {
  seq: number
  text: string
  /** Undo: the removed lesson's library id (sent as library.restore). */
  undo?: string
  /** Until when it shows (ms since epoch). */
  until: number
  /** The Undo was pressed and its answer is pending. */
  busy?: boolean
}

export const useMenuToast = create<{ toast?: Toast }>(() => ({}))
let seq = 0

/** The toast a removal shows: with Undo only when the engine can restore (library.restore listed). */
export function removedToast(libraryId: string, canRestore: boolean, now: number): Toast {
  return { seq: ++seq, text: MENU_COPY.removed, until: now + UNDO_MS, ...(canRestore ? { undo: libraryId } : {}) }
}

/** A plain line (Link copied, an error). */
export function lineToast(text: string, now: number): Toast {
  return { seq: ++seq, text, until: now + LINE_MS }
}

/** The Undo can still be pressed: it is this toast's, not expired, and not already pressed. */
export function canUndo(t: Toast | undefined, now: number): t is Toast & { undo: string } {
  return !!t?.undo && !t.busy && now < t.until
}

/** What the toast says once the Undo's answer is in. */
export function afterUndo(outcome: 'ok' | 'error' | 'timeout', now: number): Toast {
  return lineToast(outcome === 'ok' ? MENU_COPY.restored : outcome === 'timeout' ? MENU_COPY.slow : MENU_COPY.failed, now)
}

/** Windows that mount <MenuToast /> (the Library window). Elsewhere plain lines go through notify(). */
let hosts = 0
export const toastHosted = (): boolean => hosts > 0
export function hostToasts(): () => void {
  hosts++
  return () => {
    hosts = Math.max(0, hosts - 1)
  }
}

export function showToast(t: Toast): void {
  useMenuToast.setState({ toast: t })
}
export function clearToast(seqOf?: number): void {
  const cur = useMenuToast.getState().toast
  if (cur && (seqOf === undefined || cur.seq === seqOf)) useMenuToast.setState({ toast: undefined })
}

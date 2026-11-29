/**
 * Feature: library. The lesson menu's pure rules (no bridge, no window): which options a card shows, and the
 * library.reset payload. menuModel.ts sends; LessonMenu.tsx draws. Unit-tested in test/lessonMenu.test.ts.
 */
import { isLibraryId } from './sanitize'

/** Where the menu sits: decides which options make sense there. */
export type MenuWhere = 'library' | 'detail' | 'home' | 'progress' | 'lesson'
export type MenuTarget = {
  /** The library id (a cached lesson), when the card has one. */
  libraryId?: string
  /** The engine's lesson id (the running lesson in the panel). */
  lessonId?: string
  title: string
  /** This card is the lesson open right now. */
  running?: boolean
  where: MenuWhere
}
export type MenuCaps = { reset: boolean; remove: boolean }
export type MenuOption = 'reset' | 'change' | 'end' | 'remove'

/** Copy, calm and short (BRAND: no em dashes, sentence case). */
export const MENU_COPY = {
  trigger: 'Lesson options',
  reset: 'Reset lesson',
  resetArmed: 'Start over from step 1?',
  change: 'Change lesson',
  end: 'End lesson',
  /** The same second tap as the launcher's, the player's and the error card's End lesson. */
  endArmed: 'Tap to end',
  remove: 'Remove from library',
  removeArmed: 'Remove it? Your files stay.',
  failed: 'That didn’t work. Try again.',
  slow: 'No answer from miyagi yet. Try again.'
} as const

const MAX_LESSON_ID = 200

/** library.reset's payload for this card, or undefined when it names no lesson the engine could find. */
export function resetPayload(t: MenuTarget): { id?: string; lessonId?: string } | undefined {
  const id = isLibraryId(t.libraryId) ? t.libraryId : undefined
  const lessonId = typeof t.lessonId === 'string' && t.lessonId.length > 0 && t.lessonId.length <= MAX_LESSON_ID ? t.lessonId : undefined
  if (!id && !lessonId) return undefined
  return { ...(id ? { id } : {}), ...(lessonId ? { lessonId } : {}) }
}

/**
 * The options this card shows, in order. Empty: no menu. The running lesson always offers End lesson (Nov 28, Michael:
 * the learner must be able to end a lesson at any point from the overlay). It needs no new command (end_lesson), so an
 * older engine keeps it too.
 */
export function menuOptions(t: MenuTarget, caps: MenuCaps): MenuOption[] {
  const out: MenuOption[] = []
  if (caps.reset && resetPayload(t)) out.push('reset')
  if (t.running) out.push('change', 'end')
  if (caps.remove && !t.running && isLibraryId(t.libraryId) && (t.where === 'library' || t.where === 'detail' || t.where === 'home')) out.push('remove')
  return out
}

/** Rows that act only on a second tap: Reset, End and Remove. Change lesson keeps the place and opens the Library at once. */
export const TWO_TAP: ReadonlySet<MenuOption> = new Set<MenuOption>(['reset', 'end', 'remove'])
/** A second tap this soon after arming is the same double-click, not a second decision (as building/store's). */
export const CONFIRM_MIN_MS = 350

/**
 * What a tap on a row does: 'run' (a one-tap row), 'arm' (a two-tap row's first tap), 'confirm' (its second tap), or
 * 'ignore' (one double-click: its second click neither arms nor confirms). detail: the click count (2 on a
 * double-click's second click; 0 from the keyboard).
 */
export function tapOutcome(o: MenuOption, armed: MenuOption | undefined, armedAt: number, now: number, detail = 0): 'run' | 'arm' | 'confirm' | 'ignore' {
  if (!TWO_TAP.has(o)) return 'run'
  if (armed !== o) return detail > 1 ? 'ignore' : 'arm'
  return now - armedAt < CONFIRM_MIN_MS || detail > 1 ? 'ignore' : 'confirm'
}

/** The engine lists the command (`can`: core/lesson useCapability), or main's library:caps said so (the Library window, where a
 *  replayed engine.hello may be missing: main/features/library.ts). */
export function capsFrom(lib: Partial<MenuCaps>, can: (t: string) => boolean): MenuCaps {
  return { reset: lib.reset === true || can('library.reset'), remove: lib.remove === true || can('library.remove') }
}

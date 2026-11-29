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
export type MenuOption = 'reset' | 'change' | 'remove'

/** Copy, calm and short (BRAND: no em dashes, sentence case). */
export const MENU_COPY = {
  trigger: 'Lesson options',
  reset: 'Reset lesson',
  resetArmed: 'Start over from step 1?',
  change: 'Change lesson',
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

/** The options this card shows, in order. Empty: no menu. */
export function menuOptions(t: MenuTarget, caps: MenuCaps): MenuOption[] {
  const out: MenuOption[] = []
  if (caps.reset && resetPayload(t)) out.push('reset')
  if (t.running) out.push('change')
  if (caps.remove && !t.running && isLibraryId(t.libraryId) && (t.where === 'library' || t.where === 'detail' || t.where === 'home')) out.push('remove')
  return out
}

/** The engine lists the command (`can`: core/lesson useCapability), or main's library:caps said so (the Library window, where a
 *  replayed engine.hello may be missing: main/features/library.ts). */
export function capsFrom(lib: Partial<MenuCaps>, can: (t: string) => boolean): MenuCaps {
  return { reset: lib.reset === true || can('library.reset'), remove: lib.remove === true || can('library.remove') }
}

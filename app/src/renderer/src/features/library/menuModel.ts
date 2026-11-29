/**
 * Feature: library. The lesson "..." menu's logic (Nov 28: testers found starting over and switching lessons hard).
 * LessonMenu.tsx draws it on every lesson card (Library rows, the preview, Home's continue card, Progress's Continue)
 * and once in the lesson panel's header. Everything here is pure or sends through the bridge; no lesson names.
 *
 *   Reset lesson          library.reset {id?, lessonId?}: back to step 1 with the starter files; the learner's old files
 *                         are set aside by the engine, never deleted. Only when engine.hello lists library.reset.
 *   Change lesson         the running lesson only: end_lesson (its place stays on the Continue row), then the Library.
 *   End lesson            the running lesson only, two taps ("Tap to end"): end_lesson, the island offers Undo, and from
 *                         the lesson panel the keyboard goes back to VS Code.
 *   Remove from library   library.remove {id}: Library cards and Home's continue card; the cached lesson moves aside on
 *                         the engine (recoverable), the lesson folder stays. Only when engine.hello lists library.remove.
 *
 * An option the engine can't do is left out; a card with no options shows no menu at all.
 */
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { onMessage } from '../../core/bus'
import { openLibrary } from '../../core/surfaces'
import { requestDashboard } from '../dashboard/store'
import { handBackAfterCheck } from '../drawer/checkFocus'
import { isLibraryId } from './sanitize'
import { MENU_COPY, resetPayload, type MenuCaps, type MenuTarget } from './menuOptions'
import { refresh } from './store'

/** How long a reset waits for its answer (it queues behind a lesson start on the engine). */
const ANSWER_MS = 8000

export type Outcome = 'ok' | 'error' | 'timeout'

/** Send one command and wait for `library` (done) or `error`. */
function sendAndWait(send: () => void, ms = ANSWER_MS): Promise<Outcome> {
  return new Promise((resolve) => {
    const offs: Array<() => void> = []
    const done = (r: Outcome): void => {
      clearTimeout(timer)
      offs.forEach((f) => f())
      resolve(r)
    }
    const timer = setTimeout(() => done('timeout'), ms)
    offs.push(onMessage('library', () => done('ok')))
    offs.push(onMessage('error', () => done('error')))
    send()
  })
}

/** The lists the cards come from, asked again (the same reads the pages make on open). */
function refreshLists(): void {
  void refresh()
  void requestDashboard()
}

/** Reset lesson. From the lesson panel the lesson has ended: the Library opens so another start is one click. */
export async function resetLesson(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  const payload = resetPayload(t)
  if (!caps.reset || !payload) return 'error'
  const out = await sendAndWait(() => bridge.send(cmd('library.reset', payload)))
  refreshLists()
  if (out === 'ok' && t.where === 'lesson') void openLibrary()
  return out
}

/** Remove from library: the card leaves the list once the engine answers. */
export async function removeLesson(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  if (!caps.remove || !isLibraryId(t.libraryId)) return 'error'
  const id = t.libraryId
  const out = await sendAndWait(() => bridge.send(cmd('library.remove', { id })))
  refreshLists()
  return out
}

/** Change lesson: end the running lesson cleanly (its place stays on the Continue row), then pick another. */
export function changeLesson(): void {
  bridge.send(cmd('end_lesson', {}))
  void openLibrary()
}

/**
 * End lesson: the same end_lesson as the launcher's End (the engine answers lesson.ended "stopped": every store resets,
 * the island reads "Lesson saved · Undo" and then goes idle). From the lesson panel the keyboard goes back to the
 * learner's app (VS Code) once, never to a miyagi window: a press on the overlay makes miyagi the active app.
 */
export function endLesson(t: Pick<MenuTarget, 'where'>): void {
  bridge.send(cmd('end_lesson', {}))
  if (t.where === 'lesson') handBackAfterCheck()
}

export function outcomeLine(o: Outcome): string | undefined {
  return o === 'ok' ? undefined : o === 'timeout' ? MENU_COPY.slow : MENU_COPY.failed
}

export { capsFrom, MENU_COPY, menuOptions, resetPayload, tapOutcome, type MenuCaps, type MenuOption, type MenuTarget, type MenuWhere } from './menuOptions'

/**
 * Feature: library. The lesson "..." menu's actions (Nov 28: testers found starting over and switching lessons hard;
 * v2 the same day: a Linear-style menu). LessonMenu.tsx draws it on every lesson card (Library rows, the preview, Home's
 * continue card, Progress's Continue) and once in the lesson panel's header. Rows and their gating: menuOptions.ts.
 * Everything here sends through the bridge; no lesson names.
 *
 *   Continue / Open lesson   library.start through the Library's own start (store.ts start: continue on a Continue row)
 *   Restart from step 1      library.reset {id?, lessonId?}: back to step 1 with the starter files; the learner's old
 *                            files are set aside by the engine, never deleted. The running lesson restarts in place
 *                            (no window opens); a card's lesson is reset only.
 *   Change lesson            the running lesson only: end_lesson (its place stays on the Continue row), then the Library.
 *   End lesson               the running lesson only, two taps: end_lesson; from the lesson panel the keyboard goes
 *                            back to VS Code.
 *   Open lesson folder       library.open_folder {id?, lessonId?}: the engine opens it in VS Code (never anything else).
 *   Show source video        open:external with the canonical watch link (main/safeOpen.ts allowlist).
 *   Copy lesson link         the renderer's clipboard, else main's (drawer:copy, main/features/drawer.ts) where the
 *                            window can't take focus.
 *   Mark as done / not done  library.mark {id?, lessonId?, done}: the learner's own mark, never a counted pass.
 *   Remove from library      library.remove {id}: the cached lesson moves aside on the engine (recoverable), then
 *                            "Removed from your library · Undo" (library.restore {id}) while UNDO_MS lasts.
 */
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { onMessage } from '../../core/bus'
import { notify } from '../../core/lesson'
import { openLibrary } from '../../core/surfaces'
import { requestDashboard } from '../dashboard/store'
import { handBackAfterCheck } from '../drawer/checkFocus'
import { isLibraryId } from './sanitize'
import { lessonLink, MENU_COPY, resetPayload, videoUrl, windowAfter, type MenuCaps, type MenuTarget } from './menuOptions'
import { afterUndo, canUndo, clearToast, lineToast, removedToast, showToast, toastHosted, useMenuToast } from './menuUndo'
import { refresh, start } from './store'

/** How long a command waits for its answer (a reset queues behind a lesson start on the engine). */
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

/** A calm line: the Library window's toast, or the island's notice where no toast is mounted (the overlay). */
export function say(text: string): void {
  if (toastHosted()) showToast(lineToast(text, Date.now()))
  else notify(text)
}

/** Continue (a Continue row: the learner's save) or Open lesson (a fresh start), through the Library's start. */
export function openLesson(t: MenuTarget, caps: MenuCaps): void {
  if (!caps.start || !isLibraryId(t.libraryId)) return
  void start(t.libraryId, t.started === true)
}

/**
 * Restart from step 1. The running lesson restarts in place on the engine (G3: lesson.ready, step 1, same folder): no
 * window opens (windowAfter('reset') is 'none'), and from the lesson panel the keyboard goes back to VS Code once.
 */
export async function resetLesson(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  const payload = resetPayload(t)
  if (!caps.reset || !payload) return 'error'
  const out = await sendAndWait(() => bridge.send(cmd('library.reset', payload)))
  refreshLists()
  if (out === 'ok' && t.where === 'lesson') handBackAfterCheck()
  return out
}

/** Remove from library: the card leaves the list once the engine answers; the Undo follows when it can restore. */
export async function removeLesson(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  if (!caps.remove || !isLibraryId(t.libraryId)) return 'error'
  const id = t.libraryId
  const out = await sendAndWait(() => bridge.send(cmd('library.remove', { id })))
  refreshLists()
  if (out === 'ok') {
    if (toastHosted()) showToast(removedToast(id, caps.restore, Date.now()))
    else notify(MENU_COPY.removed)
  }
  return out
}

/** The toast's Undo: library.restore for the lesson it removed. A second press, or one after it expired, does nothing. */
export async function undoRemove(now = Date.now()): Promise<Outcome | undefined> {
  const t = useMenuToast.getState().toast
  if (!canUndo(t, now)) return undefined
  showToast({ ...t, busy: true })
  const out = await sendAndWait(() => bridge.send(cmd('library.restore', { id: t.undo })))
  refreshLists()
  if (useMenuToast.getState().toast?.seq === t.seq) showToast(afterUndo(out, Date.now()))
  return out
}
export { clearToast }

/** Open lesson folder in VS Code (the engine opens it; nothing here names or offers another editor). */
export async function openFolder(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  const payload = resetPayload(t)
  if (!caps.openFolder || !payload) return 'error'
  return sendAndWait(() => bridge.send(cmd('library.open_folder', payload)))
}

/** Mark as done / Mark as not done: the opposite of what the card shows now. */
export async function markLesson(t: MenuTarget, caps: MenuCaps): Promise<Outcome> {
  const payload = resetPayload(t)
  if (!caps.mark || !payload) return 'error'
  const out = await sendAndWait(() => bridge.send(cmd('library.mark', { ...payload, done: !t.done })))
  refreshLists()
  return out
}

/** Show source video: the canonical watch link only, through main's safeOpen allowlist. */
export function showVideo(t: MenuTarget): boolean {
  const url = videoUrl(t)
  if (!url) return false
  void bridge.invoke('open:external', url).catch(() => undefined)
  return true
}

/** Copy lesson link: the renderer's clipboard first, then main's (drawer:copy) for a window that can't take focus. */
export async function copyLink(t: MenuTarget): Promise<boolean> {
  const url = lessonLink(t)
  if (!url) return false
  let ok = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      ok = true
    }
  } catch {
    // an unfocused document: main copies it
  }
  if (!ok) ok = await bridge.invoke<boolean>('drawer:copy', url).then((v) => v === true, () => false) // main's clipboard (main/features/drawer.ts)
  say(ok ? MENU_COPY.copied : MENU_COPY.notCopied)
  return ok
}

/** Change lesson: end the running lesson cleanly (its place stays on the Continue row), then pick another. */
export function changeLesson(): void {
  bridge.send(cmd('end_lesson', {}))
  if (windowAfter('change') === 'library') void openLibrary()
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

export {
  capsFrom,
  labelFor,
  lessonLink,
  menuItems,
  MENU_COPY,
  menuOptions,
  needsTwoTaps,
  resetPayload,
  tapOutcome,
  videoUrl,
  type MenuCaps,
  type MenuIcon,
  type MenuItem,
  type MenuOption,
  type MenuTarget,
  type MenuWhere
} from './menuOptions'

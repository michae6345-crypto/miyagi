/**
 * Feature: library. The lesson menu's pure rules (no bridge, no window): which rows a card shows, in which section,
 * and the payloads they send. menuModel.ts sends; LessonMenu.tsx draws; menuNav.ts moves the keyboard through it.
 * Unit-tested in test/lessonMenu.test.ts.
 *
 * Rows and their gating (v2, Nov 28; a row whose command the engine does not list is left out):
 *   1  Continue / Open lesson    library.start (caps.start), a library lesson that is not running
 *      Restart from step 1       library.reset (caps.reset), two taps ("Start over from step 1?"); not on a lesson known
 *                                to be fresh (started false, not done, not running)
 *   2  Change lesson             the running lesson (end_lesson, then the Library): no new command
 *      End lesson                the running lesson, two taps ("Tap to end"): no new command
 *   3  Open lesson folder in VS Code   library.open_folder (caps.openFolder)
 *      Show source video         a lesson from a YouTube video (open:external, the canonical watch link only)
 *      Copy lesson link          a lesson with a source link (the canonical watch link or a checked web link)
 *   4  Mark as done / not done   library.mark (caps.mark), not the running lesson; "done" only on a lesson not started.
 *                                Hidden until after Dec 1 (MARK_ROW below).
 *   5  Remove from library       library.remove (caps.remove): Library, preview and Home; quiet, last. With
 *                                library.restore (caps.restore) it is one tap and an Undo follows; without, two taps.
 */
import type { KeyName } from '../../../../main/platform'
import { safeWebUrl } from '../anylink/link'
import { isLibraryId, youtubeId, youtubeWatchUrl } from './sanitize'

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
  /** The learner has a place in it (a Continue row): "Continue" instead of "Open lesson". false: known fresh (no Restart
   *  row); absent: not known (Restart stays). */
  started?: boolean
  /** Library / Progress show it finished: "Mark as not done" instead of "Mark as done". */
  done?: boolean
  /** What it was built from (a YouTube video or a web page). Checked again here before any use. */
  sourceUrl?: string
  where: MenuWhere
}
export type MenuCaps = { start: boolean; reset: boolean; remove: boolean; restore: boolean; openFolder: boolean; mark: boolean }
export type MenuOption = 'open' | 'reset' | 'change' | 'end' | 'folder' | 'video' | 'copy' | 'mark' | 'remove'

/** Copy, calm and short (BRAND: no em dashes, sentence case, lowercase miyagi, at most 12 words). */
export const MENU_COPY = {
  trigger: 'Lesson options',
  filter: 'Type to filter',
  noMatch: 'No matching action',
  continue: 'Continue',
  open: 'Open lesson',
  reset: 'Restart from step 1',
  resetArmed: 'Start over from step 1?',
  change: 'Change lesson',
  end: 'End lesson',
  /** The same second tap as the launcher's, the player's and the error card's End lesson. */
  endArmed: 'Tap to end',
  folder: 'Open lesson folder in VS Code',
  video: 'Show source video',
  copy: 'Copy lesson link',
  markDone: 'Mark as done',
  markNotDone: 'Mark as not done',
  remove: 'Remove from library',
  removeArmed: 'Remove it? Your files stay.',
  copied: 'Link copied',
  notCopied: 'Couldn’t copy the link. Try again.',
  removed: 'Removed from your library',
  undo: 'Undo',
  restored: 'Back in your library',
  failed: 'That didn’t work. Try again.',
  slow: 'No answer from miyagi yet. Try again.'
} as const

const MAX_LESSON_ID = 200

/** {id?, lessonId?} for library.reset / library.open_folder / library.mark, or undefined when it names no lesson. */
export function resetPayload(t: MenuTarget): { id?: string; lessonId?: string } | undefined {
  const id = isLibraryId(t.libraryId) ? t.libraryId : undefined
  const lessonId = typeof t.lessonId === 'string' && t.lessonId.length > 0 && t.lessonId.length <= MAX_LESSON_ID ? t.lessonId : undefined
  if (!id && !lessonId) return undefined
  return { ...(id ? { id } : {}), ...(lessonId ? { lessonId } : {}) }
}
export const lessonPayload = resetPayload

/** The source video's canonical watch link (a checked 11-character id), never the engine's own URL. */
export function videoUrl(t: Pick<MenuTarget, 'sourceUrl'>): string | undefined {
  const vid = youtubeId(t.sourceUrl)
  return vid ? youtubeWatchUrl(vid) : undefined
}

/** The link "Copy lesson link" copies: the canonical watch link, else a checked public web link. */
export function lessonLink(t: Pick<MenuTarget, 'sourceUrl'>): string | undefined {
  return videoUrl(t) ?? safeWebUrl(t.sourceUrl)
}

/**
 * "Mark as done / Mark as not done" is hidden for now (Michael's coordinator, Nov 28, before the Dec 1 freeze). The
 * engine keeps library.mark, its capability and tests. The row returns after Dec 1, once a manual mark looks neutral
 * (never the green "passed") everywhere it shows: a `manual` flag on progress's finished rows (server/sessions/progress.py
 * _finished_row), the Overview's done rows (Overview.tsx ~220), Home's activity (homeActivity.tsx) and a plan lesson's
 * done state.
 */
export const MARK_ROW = false

const REMOVABLE: ReadonlySet<MenuWhere> = new Set<MenuWhere>(['library', 'detail', 'home'])

/**
 * The rows this card shows, in order. Empty: no menu. The running lesson always offers Change and End lesson (Nov 28,
 * Michael: the learner must be able to end a lesson at any point from the overlay); they need no new command.
 */
export function menuOptions(t: MenuTarget, caps: MenuCaps): MenuOption[] {
  const lib = isLibraryId(t.libraryId)
  const named = !!resetPayload(t)
  const out: MenuOption[] = []
  if (caps.start && lib && !t.running) out.push('open')
  // Restart only where there is something to start over: a lesson begun, finished, running, or not known to be fresh.
  if (caps.reset && named && (t.running || t.started !== false || t.done)) out.push('reset')
  if (t.running) out.push('change', 'end')
  if (caps.openFolder && named) out.push('folder')
  if (videoUrl(t)) out.push('video')
  if (lessonLink(t)) out.push('copy')
  // Mark as done only on a lesson with no place in it (a save would read as finished and lose its skills and files);
  // Mark as not done on one shown done. Off for the Dec 1 freeze (MARK_ROW).
  if (MARK_ROW && caps.mark && named && !t.running && (t.done || t.started !== true)) out.push('mark')
  if (caps.remove && !t.running && lib && REMOVABLE.has(t.where)) out.push('remove')
  return out
}

/**
 * Which window a row brings forward once it worked. Only Change lesson opens the Library (the learner picks another).
 * Restart from step 1 never does (G3, demo test 1): the running lesson restarts in place with VS Code still in front,
 * and a card's restart stays on its page.
 */
export function windowAfter(o: MenuOption): 'library' | 'none' {
  return o === 'change' ? 'library' : 'none'
}

/** The section each row sits in: a thin divider between sections. */
export const SECTION: Record<MenuOption, number> = { open: 1, reset: 1, change: 2, end: 2, folder: 3, video: 3, copy: 3, mark: 4, remove: 5 }

/** Icon names (LessonMenu.tsx maps them to line icons). */
export type MenuIcon = 'play' | 'restart' | 'switch' | 'stop' | 'folder' | 'video' | 'link' | 'done' | 'notDone' | 'remove' | 'list'

/**
 * One menu row, as menuNav.ts and LessonMenu.tsx see it. `sub`: a submenu (chevron; Right opens it, Left closes it).
 * `key`: a real shortcut's name (bridge.platform.keys via <Keycap>); never a hand-typed label. `quiet`: the
 * destructive row (neutral, never red), always last.
 */
export type MenuItem = {
  id: string
  label: string
  section: number
  icon?: MenuIcon
  key?: KeyName
  disabled?: boolean
  quiet?: boolean
  sub?: MenuItem[]
}

/** The label of a row (its armed text while it waits for a second tap). */
export function labelFor(o: MenuOption, t: MenuTarget, armed = false): string {
  switch (o) {
    case 'open':
      return t.started ? MENU_COPY.continue : MENU_COPY.open
    case 'reset':
      return armed ? MENU_COPY.resetArmed : MENU_COPY.reset
    case 'change':
      return MENU_COPY.change
    case 'end':
      return armed ? MENU_COPY.endArmed : MENU_COPY.end
    case 'folder':
      return MENU_COPY.folder
    case 'video':
      return MENU_COPY.video
    case 'copy':
      return MENU_COPY.copy
    case 'mark':
      return t.done ? MENU_COPY.markNotDone : MENU_COPY.markDone
    case 'remove':
      return armed ? MENU_COPY.removeArmed : MENU_COPY.remove
  }
}

const ICON: Record<MenuOption, MenuIcon> = { open: 'play', reset: 'restart', change: 'switch', end: 'stop', folder: 'folder', video: 'video', copy: 'link', mark: 'done', remove: 'remove' }

/**
 * The rows as menu items, sections and icons set. `extra`: rows other lanes add (Add to playlist, a submenu, once
 * PR 318 lands); they sit in section 4, before the destructive row.
 */
export function menuItems(t: MenuTarget, caps: MenuCaps, armed?: MenuOption, extra: MenuItem[] = []): MenuItem[] {
  const rows: MenuItem[] = menuOptions(t, caps).map((o) => ({
    id: o,
    label: labelFor(o, t, armed === o),
    section: SECTION[o],
    icon: o === 'mark' && t.done ? 'notDone' : ICON[o],
    ...(o === 'remove' ? { quiet: true } : {})
  }))
  if (!extra.length) return rows
  const at = rows.findIndex((r) => r.quiet)
  const extras = extra.map((e) => ({ ...e, section: 4 }))
  return at < 0 ? [...rows, ...extras] : [...rows.slice(0, at), ...extras, ...rows.slice(at)]
}

/** Rows that act only on a second tap: Restart and End. Remove too when no Undo can follow (no library.restore). */
/** How long an armed row waits for its second tap (LessonMenu and the lesson card share it). */
export const ARM_MS = 10_000
export const TWO_TAP: ReadonlySet<MenuOption> = new Set<MenuOption>(['reset', 'end'])
export const needsTwoTaps = (o: MenuOption, caps: Pick<MenuCaps, 'restore'>): boolean => TWO_TAP.has(o) || (o === 'remove' && !caps.restore)
/** A second tap this soon after arming is the same double-click, not a second decision (as building/store's). */
export const CONFIRM_MIN_MS = 350

/**
 * What a tap on a row does: 'run' (a one-tap row), 'arm' (a two-tap row's first tap), 'confirm' (its second tap), or
 * 'ignore' (one double-click: its second click neither arms nor confirms). detail: the click count (2 on a
 * double-click's second click; 0 from the keyboard). twoTap: needsTwoTaps for this row (TWO_TAP by default).
 */
export function tapOutcome(o: MenuOption, armed: MenuOption | undefined, armedAt: number, now: number, detail = 0, twoTap = TWO_TAP.has(o)): 'run' | 'arm' | 'confirm' | 'ignore' {
  if (!twoTap) return 'run'
  if (armed !== o) return detail > 1 ? 'ignore' : 'arm'
  return now - armedAt < CONFIRM_MIN_MS || detail > 1 ? 'ignore' : 'confirm'
}

const CAP_TYPE: Record<keyof MenuCaps, string> = {
  start: 'library.start',
  reset: 'library.reset',
  remove: 'library.remove',
  restore: 'library.restore',
  openFolder: 'library.open_folder',
  mark: 'library.mark'
}

/** The engine lists the command (`can`: core/lesson useCapability), or main's library:caps said so (the Library window, where a
 *  replayed engine.hello may be missing: main/features/library.ts). */
export function capsFrom(lib: Partial<MenuCaps>, can: (t: string) => boolean): MenuCaps {
  const out = {} as MenuCaps
  for (const k of Object.keys(CAP_TYPE) as (keyof MenuCaps)[]) out[k] = lib[k] === true || can(CAP_TYPE[k])
  return out
}
export const MENU_CAP_TYPES: readonly string[] = Object.values(CAP_TYPE)

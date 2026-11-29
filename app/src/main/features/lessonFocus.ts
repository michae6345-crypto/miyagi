/**
 * The home window never takes the keyboard during a lesson (tester report, Nov 28 build).
 *
 * The bug: with the home window (Library, route 'library') open during a lesson, a click in VS Code kept jumping back
 * to the dashboard. Home is a normal window, which also puts miyagi in the Dock: whenever miyagi became the active app
 * (a click that slipped through to the app, a Check press, the launcher handing the keyboard back), AppKit gave that
 * activation to the app's main window, and home came forward over the learner's editor. Closing home made it stop.
 *
 * The fix, macOS only: while a lesson runs (engine lesson.ready to lesson.ended, behind the launch gate), the app
 * windows are ordered out (hide(), which never activates anything):
 *   - when the lesson starts (lesson.ready), every visible app window hides;
 *   - when the learner leaves miyagi for another app mid-lesson (did-resign-active), any app window they opened again
 *     hides too, so it can't come back over the editor on the next activation.
 * The hidden window stays open (its page and state are kept): "Open miyagi" (menu bar, Dock) shows it again as usual.
 * Never the sign-in window ('auth'), and nothing while the gate is closed (the first-run flow lives in home).
 * If the hidden window had the keyboard when the lesson started, the keyboard goes back to the learner's last app, but
 * only when that is a lesson app (an editor or terminal, front-app.ts isLessonBundle): the engine opens the editor
 * right after lesson.ready, and handing the keys to Chrome or Finder would race it. Only a running app, never miyagi.
 * A replayed lesson.ready (replay: true: a reconnect or a restore) marks the lesson on but hides nothing and leaves the
 * keyboard alone. Every lesson.ended, and the engine going away, ends it (the engine no longer resumes by itself).
 * This feature never shows, focuses or activates a miyagi window.
 *
 * MIYAGI_LESSON_HIDE_HOME=0 turns it off.
 * UNVERIFIED on the desktop (offline lane): typechecked and unit tested (test/lessonFocus.test.ts).
 */
import { execFile } from 'node:child_process'
import { defineMainFeature } from '../context'
import { gateIsOpen } from '../gate'
import { isLessonBundle, previousApp } from './front-app'

/** App windows that hide during a lesson (main/appWindows.ts APP_ROUTES). Never 'auth': a sign-in in progress stays. */
export const HIDE_ROUTES = ['library', 'progress', 'account', 'onboarding'] as const

/** What started the look: the lesson starting, or miyagi losing the active app to the learner's app. */
export type HideReason = 'lesson-start' | 'resigned'

/** Pure: which of the visible routes to hide now. */
export function routesToHide(s: { mac: boolean; enabled: boolean; gateOpen: boolean; lessonOn: boolean; visible: readonly string[] }): string[] {
  if (!s.mac || !s.enabled || !s.gateOpen || !s.lessonOn) return []
  return s.visible.filter((r) => (HIDE_ROUTES as readonly string[]).includes(r))
}

/** miyagi's own bundles (and a dev Electron): never the app to hand the keyboard back to. */
const OWN = ['dev.sandhacks.miyagi', 'com.github.electron']
const BUNDLE = /^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/

/** Pure: the bundle to give the keyboard back to after hiding a focused window, or undefined (nothing to do). */
export function handBackTarget(s: { hadKeys: boolean; reason: HideReason; previous: string | undefined; lessonApp?: (bundle: string) => boolean }): string | undefined {
  // Resigned: the learner already went to another app on purpose. Only a lesson start needs the hand-back.
  if (!s.hadKeys || s.reason !== 'lesson-start') return undefined
  const b = s.previous
  if (typeof b !== 'string' || b.length > 200 || !BUNDLE.test(b)) return undefined
  const low = b.toLowerCase()
  if (OWN.some((o) => low === o || low.startsWith(`${o}.`))) return undefined
  // Only back to an editor or terminal: anything else (Chrome, Finder) and the editor's own open takes the keyboard.
  return (s.lessonApp ?? isLessonBundle)(b) ? b : undefined
}

/** The engine event fields this feature reads. */
export type LessonEvent = { type: string; payload?: unknown }

type Win = { isDestroyed(): boolean; isVisible(): boolean; isFocused(): boolean; hide(): void }

export type LessonFocusDeps = {
  mac: boolean
  enabled: boolean
  gateOpen: () => boolean
  /** The open app window for a route (ctx.appWindow). */
  window: (route: string) => Win | undefined
  previous: () => string | undefined
  /** Is this bundle one of the lesson's apps (default: front-app.ts isLessonBundle). */
  lessonApp?: (bundle: string) => boolean
  /** Give the keyboard to the app with this bundle id (open -b), only when it runs. */
  handBack: (bundle: string) => void
}

/** The controller: feed it lesson events and activation changes; it hides app windows by the rules above. */
export function createLessonFocus(deps: LessonFocusDeps): {
  onLesson(e: LessonEvent): void
  onResignActive(): void
  /** The engine connection dropped: no lesson until the next lesson.ready. */
  onDisconnect(): void
  lessonOn(): boolean
} {
  let lessonOn = false
  const hideNow = (reason: HideReason): string[] => {
    const open = HIDE_ROUTES.map((r) => [r, deps.window(r)] as const).filter(([, w]) => !!w && !w.isDestroyed() && w.isVisible())
    const routes = routesToHide({ mac: deps.mac, enabled: deps.enabled, gateOpen: deps.gateOpen(), lessonOn, visible: open.map(([r]) => r) })
    let hadKeys = false
    for (const [r, w] of open) {
      if (!routes.includes(r) || !w) continue
      try {
        if (w.isFocused()) hadKeys = true
        w.hide()
      } catch {
        /* destroyed between the check and the hide: nothing to hide */
      }
    }
    const target = routes.length ? handBackTarget({ hadKeys, reason, previous: deps.previous(), lessonApp: deps.lessonApp }) : undefined
    if (target) deps.handBack(target)
    return routes
  }
  return {
    onLesson(e) {
      const p = (e.payload && typeof e.payload === 'object' ? e.payload : {}) as { replay?: unknown; reason?: unknown }
      if (e.type === 'lesson.ready') {
        lessonOn = true
        // A replay (reconnect, wake, engine restore) is the same lesson going on: never hide or move the keyboard.
        if (p.replay !== true) hideNow('lesson-start')
      } else if (e.type === 'lesson.ended') lessonOn = false
    },
    onDisconnect() {
      lessonOn = false
    },
    onResignActive() {
      if (lessonOn) hideNow('resigned')
    },
    lessonOn: () => lessonOn
  }
}

/** lsappinfo find bundleid=<b>: one line per running app with that bundle, nothing when none runs. */
function whenRunning(bundle: string, fn: () => void): void {
  try {
    execFile('lsappinfo', ['find', `bundleid=${bundle}`], { timeout: 800, encoding: 'utf8' }, (err, out) => {
      if (!err && String(out ?? '').trim()) fn()
    })
  } catch {
    /* lsappinfo missing: leave the keyboard where it is */
  }
}

export default defineMainFeature({
  id: 'lesson-focus',
  setup(ctx) {
    const focus = createLessonFocus({
      mac: ctx.platform.os === 'mac',
      enabled: process.env.MIYAGI_LESSON_HIDE_HOME !== '0',
      gateOpen: gateIsOpen,
      window: (route) => ctx.appWindow(route),
      previous: previousApp,
      handBack: (bundle) =>
        whenRunning(bundle, () =>
          execFile('open', ['-b', bundle], (err) => {
            if (err) console.warn('[lesson-focus] could not hand the keyboard back to', bundle, err.message)
          })
        )
    })
    try {
      ctx.engine.onEvent((e) => focus.onLesson(e))
      ctx.engine.onStatus((connected) => {
        if (!connected) focus.onDisconnect()
      })
    } catch {
      /* a test context without an engine: no lesson ever runs */
    }
    if (ctx.platform.os === 'mac') ctx.app.on('did-resign-active', () => focus.onResignActive())
  }
})

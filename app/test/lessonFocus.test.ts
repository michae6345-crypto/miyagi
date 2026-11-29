/**
 * Tester report, Nov 28 build (pure parts, offline: no window, no `open`, no Electron):
 *   1. the home window never takes the keyboard during a lesson (main/features/lessonFocus.ts)
 *   2. a launcher key another app owns is reported, so no keycap names a key that does nothing (main/shortcutKeys.ts,
 *      common/shortcuts.ts effectiveLabel)
 *   4. Settings offers "In the notch" only on a display with a notch (features/settings/islandPlace.ts)
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { effectiveLabel } from '../src/common/shortcuts'
import { createLessonFocus, handBackTarget, HIDE_ROUTES, routesToHide } from '../src/main/features/lessonFocus'
import { describePlatform } from '../src/main/platform'
import { createShortcutKeys, type KeyOps } from '../src/main/shortcutKeys'
import { islandPlaces, NO_NOTCH_CAPTION } from '../src/renderer/src/features/settings/islandPlace'

const mac = describePlatform('darwin')
const READY = { type: 'lesson.ready', payload: { lesson: { id: 'l1' }, steps: [] } }

describe('lesson focus: app windows hide during a lesson', () => {
  const base = { mac: true, enabled: true, gateOpen: true, lessonOn: true }
  test('only app windows, never the sign-in window', () => {
    assert.deepEqual(routesToHide({ ...base, visible: ['library', 'auth', 'progress'] }), ['library', 'progress'])
    assert.ok(!(HIDE_ROUTES as readonly string[]).includes('auth'))
  })
  test('nothing outside a lesson, behind a closed gate, off the Mac, or turned off', () => {
    for (const o of [{ lessonOn: false }, { gateOpen: false }, { mac: false }, { enabled: false }]) {
      assert.deepEqual(routesToHide({ ...base, ...o, visible: ['library'] }), [], JSON.stringify(o))
    }
  })
  test('the keyboard goes back only on a lesson start, only to another app', () => {
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: 'com.microsoft.VSCode' }), 'com.microsoft.VSCode')
    assert.equal(handBackTarget({ hadKeys: false, reason: 'lesson-start', previous: 'com.microsoft.VSCode' }), undefined)
    assert.equal(handBackTarget({ hadKeys: true, reason: 'resigned', previous: 'com.microsoft.VSCode' }), undefined)
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: 'dev.sandhacks.miyagi' }), undefined)
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: '-a Terminal' }), undefined)
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: undefined }), undefined)
  })
  test('the keyboard goes back only to an editor or terminal, never Chrome or Finder (the editor opens itself)', () => {
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: 'com.googlecode.iterm2' }), 'com.googlecode.iterm2')
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: 'com.google.Chrome' }), undefined)
    assert.equal(handBackTarget({ hadKeys: true, reason: 'lesson-start', previous: 'com.apple.finder' }), undefined)
  })

  function rig(gate = true, previous = 'com.microsoft.VSCode') {
    const calls: string[] = []
    const win = (route: string, focused = false) => {
      let visible = true
      return {
        isDestroyed: () => false,
        isVisible: () => visible,
        isFocused: () => focused,
        hide: () => {
          visible = false
          calls.push(`hide:${route}`)
        },
        show: () => {
          visible = true
        }
      }
    }
    const wins: Record<string, ReturnType<typeof win>> = { library: win('library', true), auth: win('auth') }
    const focus = createLessonFocus({
      mac: true,
      enabled: true,
      gateOpen: () => gate,
      window: (r) => wins[r],
      previous: () => previous,
      handBack: (b) => calls.push(`handBack:${b}`)
    })
    return { calls, wins, focus }
  }

  test('lesson.ready hides home and hands the keyboard back; the sign-in window stays', () => {
    const { calls, wins, focus } = rig()
    focus.onLesson(READY)
    assert.deepEqual(calls, ['hide:library', 'handBack:com.microsoft.VSCode'])
    assert.ok(wins.auth.isVisible())
  })
  test('home opened again mid-lesson hides when the learner leaves miyagi, with no hand-back', () => {
    const { calls, wins, focus } = rig()
    focus.onLesson(READY)
    calls.length = 0
    wins.library.show()
    focus.onResignActive()
    assert.deepEqual(calls, ['hide:library'])
  })
  test('after the lesson ends, leaving miyagi hides nothing', () => {
    const { calls, wins, focus } = rig()
    focus.onLesson(READY)
    focus.onLesson({ type: 'lesson.ended', payload: { reason: 'user' } })
    calls.length = 0
    wins.library.show()
    focus.onResignActive()
    assert.deepEqual(calls, [])
    assert.equal(focus.lessonOn(), false)
  })
  test('a reconnect replay (lesson.ready replay: true) hides nothing and leaves the keyboard alone', () => {
    const { calls, focus } = rig()
    focus.onLesson({ type: 'lesson.ready', payload: { lesson: { id: 'l1' }, steps: [], replay: true } })
    assert.deepEqual(calls, [])
    assert.equal(focus.lessonOn(), true, 'the lesson is on: leaving miyagi still hides a reopened home')
  })
  test('an engine deploy (ended interrupted, then a replay) keeps the lesson on and moves nothing', () => {
    const { calls, wins, focus } = rig()
    focus.onLesson(READY)
    calls.length = 0
    wins.library.show()
    focus.onLesson({ type: 'lesson.ended', payload: { reason: 'interrupted' } })
    assert.equal(focus.lessonOn(), true)
    focus.onLesson({ type: 'lesson.ready', payload: { lesson: { id: 'l1' }, steps: [], replay: true } })
    assert.deepEqual(calls, [], 'the open home stays where the learner put it, the keyboard too')
    focus.onResignActive()
    assert.deepEqual(calls, ['hide:library'])
  })
  test('home had the keys but the last app was Chrome: hide, no hand-back', () => {
    const { calls, focus } = rig(true, 'com.google.Chrome')
    focus.onLesson(READY)
    assert.deepEqual(calls, ['hide:library'])
  })
  test('a closed gate (first run in home) hides nothing', () => {
    const { calls, focus } = rig(false)
    focus.onLesson(READY)
    assert.deepEqual(calls, [])
  })
})

describe('launcher key: a default another app owns', () => {
  function ops(taken: string[]): KeyOps {
    const held = new Set<string>()
    return {
      register: (acc) => (taken.includes(acc) || held.has(acc) ? false : (held.add(acc), true)),
      unregister: (acc) => void held.delete(acc)
    }
  }
  test('is reported as no key, and the keycap shows none', () => {
    const seen: unknown[] = []
    const keys = createShortcutKeys({
      ops: ops(['Alt+Space']),
      defaults: mac.accelerators,
      mac: true,
      overrides: () => ({}),
      live: (k) => k === 'launcher',
      press: () => undefined,
      onTaken: (t) => seen.push(t),
      warn: () => undefined
    })
    keys.sync()
    assert.deepEqual(keys.taken(), { launcher: 'none' })
    assert.deepEqual(seen, [{ launcher: 'none' }])
    assert.equal(effectiveLabel('launcher', mac, {}, keys.taken()), undefined)
  })
  test('a free default is not reported, and the keycap shows it', () => {
    const keys = createShortcutKeys({ ops: ops([]), defaults: mac.accelerators, mac: true, overrides: () => ({}), live: (k) => k === 'launcher', press: () => undefined, warn: () => undefined })
    keys.sync()
    assert.deepEqual(keys.taken(), {})
    assert.equal(effectiveLabel('launcher', mac, {}, keys.taken()), mac.keys.launcher)
  })
  test('the record clears once a key the learner picks registers', () => {
    let overrides: Record<string, string> = {}
    const keys = createShortcutKeys({ ops: ops(['Alt+Space']), defaults: mac.accelerators, mac: true, overrides: () => overrides, live: (k) => k === 'launcher', press: () => undefined, warn: () => undefined })
    keys.sync()
    overrides = { launcher: 'Control+Alt+Space' }
    keys.sync()
    assert.deepEqual(keys.taken(), {})
    assert.equal(effectiveLabel('launcher', mac, overrides, keys.taken()), '⌃⌥Space')
  })
})

describe('Settings: island place follows the notch', () => {
  test('no notch (known): only below the menu bar, selected, with the reason', () => {
    const o = islandPlaces(false, 'notch', true)
    assert.deepEqual(o.options.map((p) => p.value), ['below'])
    assert.equal(o.value, 'below')
    assert.ok(o.noNotch)
    assert.ok(NO_NOTCH_CAPTION.split(/\s+/).length <= 12)
  })
  test('a notch, or not known yet (hasNotch false before the helper reads, or if it fails): both places', () => {
    for (const [has, known] of [[true, true], [undefined, undefined], [false, false], [false, undefined]] as const) {
      const o = islandPlaces(has, 'notch', known)
      assert.deepEqual(o.options.map((p) => p.value), ['notch', 'below'])
      assert.equal(o.value, 'notch')
      assert.ok(!o.noNotch)
    }
  })
})

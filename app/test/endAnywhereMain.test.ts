/**
 * End the lesson from anywhere, main side (Nov 28, Michael: "make sure that you're able to end a lesson at any point
 * because that's not appearing on the overlay"). The menu bar item and the pill's right-click menu (both
 * main/features/launch.ts template()) offer "End lesson" while a lesson of this run is on and the engine is connected:
 * two clicks with the overlays hidden, the panel collapsed to the Mini pill, or a card in front. It sends the same
 * end_lesson as the launcher's End, and comes and goes with the lesson. Offline: a fake engine, no window, no Tray.
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type { MainContext } from '../src/main/context'
import launch, { createLessonOn, type LessonEvent } from '../src/main/features/launch'
import { resetGateForTests, setGatePart } from '../src/main/gate'
import { resetPrefsForTests } from '../src/main/prefs'
import { Menu, trays } from './fakes/electron'

type Item = { label?: string; click?: () => void }
const ENV = ['MIYAGI_SKIP_ONBOARDING', 'MIYAGI_QUIET_LAUNCH'] as const

/** One launch feature over a fake engine: the events and link changes a test plays, and what it sends. */
function setupLaunch(): {
  emit: (e: LessonEvent) => void
  link: (connected: boolean) => void
  sent: { type: string; payload?: unknown }[]
  tray: () => Item[]
  invoke: (channel: string, ...a: unknown[]) => unknown
} {
  const events: ((e: LessonEvent) => void)[] = []
  const statuses: ((c: boolean) => void)[] = []
  const sent: { type: string; payload?: unknown }[] = []
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const ctx = {
    app: {
      requestSingleInstanceLock: () => true,
      getLoginItemSettings: () => ({ wasOpenedAtLogin: false }),
      on: () => undefined,
      focus: () => undefined,
      quit: () => undefined
    },
    platform: { os: 'mac', accelerators: { launcher: 'Alt+Space' } },
    engine: {
      onEvent: (fn: (e: LessonEvent) => void) => void events.push(fn),
      onStatus: (fn: (c: boolean) => void) => void statuses.push(fn),
      send: (c: { type: string; payload?: unknown }) => void sent.push(c)
    },
    overlay: {
      isDestroyed: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      webContents: { isLoading: () => false, once: () => undefined, send: () => undefined }
    },
    launcher: { isDestroyed: () => false, isVisible: () => false },
    handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn),
    appWindow: () => undefined,
    openWindow: () => undefined
  } as unknown as MainContext
  launch.setup(ctx)
  const tray = trays.at(-1)
  return {
    emit: (e) => events.forEach((fn) => fn(e)),
    link: (c) => statuses.forEach((fn) => fn(c)),
    sent,
    tray: () => (tray?.menu?.items ?? []) as Item[],
    invoke: (c, ...a) => handlers.get(c)?.(...a)
  }
}

const labels = (items: Item[]): string[] => items.map((i) => i.label).filter((l): l is string => !!l)
const ready = (replay = false): LessonEvent => ({ type: 'lesson.ready', payload: { lesson: { id: 'nn', title: 'A lesson' }, steps: [], ...(replay ? { replay: true } : {}) } })
const ended = (reason: string): LessonEvent => ({ type: 'lesson.ended', payload: { reason } })

let envBefore: Partial<Record<(typeof ENV)[number], string>>
beforeEach(() => {
  envBefore = {}
  for (const k of ENV) envBefore[k] = process.env[k]
  // The gate opens at once and no home window opens on this "launch".
  process.env.MIYAGI_SKIP_ONBOARDING = '1'
  process.env.MIYAGI_QUIET_LAUNCH = '1'
  resetGateForTests()
  resetPrefsForTests()
})
afterEach(() => {
  for (const k of ENV) {
    if (envBefore[k] === undefined) delete process.env[k]
    else process.env[k] = envBefore[k]
  }
  resetGateForTests()
  resetPrefsForTests()
})

describe('createLessonOn: when the menus offer End lesson', () => {
  test('on from lesson.ready to lesson.ended; an engine deploy ("interrupted") keeps it until the link drops', () => {
    let flips = 0
    const l = createLessonOn(() => flips++)
    assert.equal(l.on(), false)
    l.event(ready())
    assert.equal(l.on(), true)
    l.event(ready(true)) // a replay is the same lesson going on: no flip
    assert.equal(flips, 1)
    l.event(ended('interrupted'))
    assert.equal(l.on(), true, 'interrupted comes back with the same lesson')
    l.status(false)
    assert.equal(l.on(), false, 'offline: end_lesson could not go out')
    l.event(ready(true))
    assert.equal(l.on(), true, 'the reconnect replay brings it back')
    l.event(ended('stopped'))
    assert.equal(l.on(), false)
    l.status(true)
    assert.equal(l.on(), false, 'a connect alone is no lesson')
    assert.equal(flips, 4, 'changed runs only when the answer flips')
  })

  test('every real end turns it off: End, a new lesson, completion, a terminal', () => {
    for (const reason of ['stopped', 'end_lesson', 'new lesson', 'completed', 'POST /end']) {
      const l = createLessonOn()
      l.event(ready())
      l.event(ended(reason))
      assert.equal(l.on(), false, reason)
    }
    const bare = createLessonOn()
    bare.event(ready())
    bare.event({ type: 'lesson.ended' })
    assert.equal(bare.on(), false, 'an end with no reason ends it too')
  })
})

describe('the menu bar item and the pill menu', () => {
  test('no lesson: no End lesson (the menu is as before)', () => {
    const l = setupLaunch()
    assert.deepEqual(labels(l.tray()), ['Open miyagi', 'Start a lesson', 'Show me around', 'Settings…', 'Hide miyagi overlays', 'Quit miyagi'])
  })

  test('a lesson runs: End lesson sits under Start a lesson; clicked, it sends end_lesson once', () => {
    const l = setupLaunch()
    l.emit(ready())
    assert.deepEqual(labels(l.tray()), ['Open miyagi', 'Start a lesson', 'End lesson', 'Show me around', 'Settings…', 'Hide miyagi overlays', 'Quit miyagi'])
    l.tray().find((i) => i.label === 'End lesson')!.click!()
    assert.deepEqual(l.sent, [{ type: 'end_lesson', payload: {} }])
    // The engine answers lesson.ended "stopped": the item goes
    l.emit(ended('stopped'))
    assert.ok(!labels(l.tray()).includes('End lesson'))
  })

  test('a stale menu clicked after the lesson already ended sends nothing', () => {
    const l = setupLaunch()
    l.emit(ready())
    const stale = l.tray().find((i) => i.label === 'End lesson')!
    l.emit(ended('stopped'))
    stale.click!()
    assert.deepEqual(l.sent, [])
  })

  test('offline: no End lesson that could not reach the engine; the replay brings it back', () => {
    const l = setupLaunch()
    l.emit(ready())
    l.link(false)
    assert.ok(!labels(l.tray()).includes('End lesson'))
    l.link(true)
    l.emit(ready(true))
    assert.ok(labels(l.tray()).includes('End lesson'))
  })

  test('the pill right-click menu (launch:menu) is the same menu, with End lesson while a lesson runs', () => {
    const l = setupLaunch()
    const built: Item[][] = []
    const orig = Menu.buildFromTemplate
    Menu.buildFromTemplate = (items: Item[]) => (built.push(items), orig(items))
    try {
      l.emit(ready())
      assert.equal(l.invoke('launch:menu', { x: 700, y: 40 }), true)
      assert.ok(labels(built.at(-1) ?? []).includes('End lesson'))
    } finally {
      Menu.buildFromTemplate = orig
    }
  })

  test('the gate closed (a sign-out): only Open and Quit, even mid-lesson', () => {
    delete process.env.MIYAGI_SKIP_ONBOARDING
    const l = setupLaunch()
    l.emit(ready())
    assert.deepEqual(labels(l.tray()), ['Open miyagi', 'Quit miyagi'])
    // the gate opens with the lesson on: the full menu, End lesson included
    setGatePart('login', true)
    setGatePart('consent', true)
    setGatePart('setup', true)
    assert.ok(labels(l.tray()).includes('End lesson'))
  })
})

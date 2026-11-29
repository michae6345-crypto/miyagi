/**
 * End the lesson from anywhere, overlay side (Nov 28, Michael: "make sure that you're able to end a lesson at any point
 * because that's not appearing on the overlay"). Offline, with a fake bridge, no window:
 *   - the lesson panel (the real LessonPanel, server-rendered) carries its "..." menu in every state: Working,
 *     Checking, Not yet, Hint, Step done, the completion screen, waiting on miyagi (busy) and paused under a blocking
 *     card; the menu is never inside the inert part, and for the running lesson it offers End lesson;
 *   - End lesson sends the same end_lesson as the launcher's End and hands the keyboard back to the learner's app once
 *     (check:handback), only from the overlay's panel;
 *   - the engine's answer (lesson.ended "stopped") blanks the lesson, frees the dock (the Mini pill goes too) and the
 *     island offers Undo, then goes idle.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Vite-only modules (import.meta.glob scenarios, the feature registry, assets) resolve to small stand-ins.
const dir = mkdtempSync(join(tmpdir(), 'end-anywhere-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
// The panel pulls in two modules that read Vite-only import.meta at load; neither is what this file checks:
//   cards/panel (import.meta.glob): which island card routes into the panel. The stand-in routes nothing.
//   launcher/keys (import.meta.env): the launcher's Demo flag and nav keycaps. The stand-in: no Demo, the Mac glyphs.
const STUBS: Record<string, string> = {
  '/src/renderer/src/features/cards/panel.ts': stub(
    'cards-panel.mjs',
    [
      'export const drawerExport = () => undefined',
      'export const panelStore = () => undefined',
      'export const isRouted = () => false',
      'export const panelShown = () => false',
      'export const usePanelShown = () => false',
      'export const useRoutedAway = () => false'
    ].join('\n')
  ),
  '/src/renderer/src/features/launcher/keys.ts': stub(
    'launcher-keys.mjs',
    [
      "const MAC = { enter: '↵', tab: '⇥', arrows: '↑↓', flip: '⌥⇥' }",
      "export const isFlipKey = (e) => e.key === 'Tab' && e.altKey && !e.metaKey",
      'export const navKey = (name) => MAC[name]',
      'export const demoEnabled = false'
    ].join('\n')
  )
}
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    const r = next(specifier, context)
    const swap = Object.entries(STUBS).find(([end]) => r.url.endsWith(end))
    return swap ? { url: swap[1], shortCircuit: true } : r
  }
})

const sends: { type: string; payload?: unknown }[] = []
const invokes: { channel: string; args: unknown[] }[] = []
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: (m: { type: string; payload?: unknown }) => void sends.push(m),
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => (invokes.push({ channel, args }), Promise.resolve(null))
}
g.window ??= { tut, location: { search: '', hash: '#/overlay' }, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' }, classList: { add: () => {}, remove: () => {} } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, querySelector: () => null, hidden: false }
g.location ??= { search: '', hash: '#/overlay' }
// Renderer code reads these as bare globals too.
g.innerWidth ??= 1440
g.innerHeight ??= 900
g.addEventListener ??= () => {}
g.removeEventListener ??= () => {}
// tsx compiles .tsx with the classic runtime (React.createElement).
;(globalThis as { React?: unknown }).React = React
const h = React.createElement
// A server render reads every zustand store through useSyncExternalStore's server snapshot, which is the store's state
// at creation. Render the stores as they are now instead, as the overlay's live render would.
{
  const R = require('react') as { useSyncExternalStore: <T>(s: (cb: () => void) => () => void, get: () => T, server?: () => T) => T }
  const orig = R.useSyncExternalStore
  R.useSyncExternalStore = (s, get) => orig(s, get, get)
}

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 7_000_000 })

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
// Load order as the app's (the drawer feature first): diagrams/store reads the cards store at load, so cards/store must
// not be the first of that circle to load.
require('../src/renderer/src/features/drawer/store')
const { useDock, setDock } = require('../src/renderer/src/core/dock') as typeof import('../src/renderer/src/core/dock')
const { usePanel } = require('../src/renderer/src/features/drawer/v2/panelStore') as typeof import('../src/renderer/src/features/drawer/v2/panelStore')
const { LessonPanel } = require('../src/renderer/src/features/drawer/v2/LessonPanel') as typeof import('../src/renderer/src/features/drawer/v2/LessonPanel')
const { useComplete } = require('../src/renderer/src/features/complete/store') as typeof import('../src/renderer/src/features/complete/store')
const { usePill, UNDO_MS } = require('../src/renderer/src/features/pill/store') as typeof import('../src/renderer/src/features/pill/store')
const menu = require('../src/renderer/src/features/library/menuModel') as typeof import('../src/renderer/src/features/library/menuModel')

const ev = (type: string, payload: Record<string, unknown>): void => dispatch({ type, payload } as never)


const LAYOUT = {
  origin: { x: 0, y: 0 },
  width: 1440,
  height: 900,
  workArea: { x: 0, y: 25, width: 1440, height: 875 },
  notch: { hasNotch: false, x: 0, width: 0, height: 0, place: 'below' as const }
}

/** A "Just teach me" lesson (the panel's kind, like the demo's) on its first step. */
function startLesson(): void {
  ev('lesson.ready', {
    lesson: { id: 'lesson-nn', title: 'A lesson', sources: [], mode: 'lesson' },
    steps: [
      { id: 's1', index: 0, title: 'First step', kind: 'code' },
      { id: 's2', index: 1, title: 'Second step', kind: 'code' }
    ]
  })
  ev('step.started', { stepId: 's1', title: 'First step', instructions: 'Write the first line.', kind: 'code' })
  setDock({ open: true, collapsed: false })
  // What loading and starting asked main for (permissions, error context) is not this file's business.
  sends.length = 0
  invokes.length = 0
}

function clean(): void {
  ev('lesson.ended', { reason: 'new lesson' })
  mock.timers.runAll()
  usePanel.setState({ stageChecking: false })
  useComplete.setState({ card: undefined, ending: false })
}

/** The panel's markup, and where its lesson menu is. */
function panel(): { html: string; view?: string; screen?: string; trigger: number } {
  const html = renderToStaticMarkup(h(LessonPanel, { layout: LAYOUT as never }))
  return {
    html,
    view: /data-part="lesson-panel" data-view="([a-z]+)"/.exec(html)?.[1],
    screen: /data-screen="([^"]+)"/.exec(html)?.[1],
    trigger: html.indexOf('data-lesson-menu-trigger')
  }
}

/** The menu is drawn, in the header, and no inert (or aria-disabled) part holds it: it takes the click. */
function assertMenuLive(p: ReturnType<typeof panel>, state: string): void {
  assert.ok(p.trigger > 0, `${state}: the lesson menu is on the panel`)
  const header = p.html.indexOf('data-part="panel-header"')
  assert.ok(header >= 0 && header < p.trigger, `${state}: in the header`)
  const before = p.html.slice(0, p.trigger)
  assert.doesNotMatch(before, /\sinert=/, `${state}: nothing inert above the menu`)
  assert.doesNotMatch(before, /aria-disabled="true"/, `${state}: nothing disabled above the menu`)
  assert.match(p.html.slice(p.trigger - 400, p.trigger + 400), /aria-label="Lesson options: A lesson"/)
}

describe('the lesson panel keeps End lesson in reach in every state', () => {
  beforeEach(() => {
    clean()
    startLesson()
  })

  test('the running lesson’s menu offers End lesson (with or without the newer engine commands)', () => {
    const t = { lessonId: 'lesson-nn', title: 'A lesson', running: true, where: 'lesson' as const }
    assert.ok(menu.menuOptions(t, { reset: true, remove: true }).includes('end'))
    assert.ok(menu.menuOptions(t, { reset: false, remove: false }).includes('end'))
  })

  test('Working', () => {
    const p = panel()
    assert.equal(p.view, 'working')
    assertMenuLive(p, 'working')
  })

  test('Checking', () => {
    usePanel.setState({ stageChecking: true })
    const p = panel()
    assert.equal(p.view, 'checking')
    assertMenuLive(p, 'checking')
  })

  test('Not yet', () => {
    ev('card', { stepId: 's1', kind: 'answer', title: 'Not yet', body: 'Add the missing line.', verdict: 'not_done', checkedAt: Date.now() })
    const p = panel()
    assert.equal(p.view, 'notyet')
    assertMenuLive(p, 'not yet')
  })

  test('Hint', () => {
    ev('card', { stepId: 's1', kind: 'hint', title: 'Hint', body: 'Start from the first line.' })
    const p = panel()
    assert.equal(p.view, 'hint')
    assertMenuLive(p, 'hint')
  })

  test('Step done', () => {
    ev('step.passed', { stepId: 's1', summary: 'Good.' })
    const p = panel()
    assert.equal(p.view, 'passed')
    assertMenuLive(p, 'step done')
  })

  test('the lesson-complete screen in the panel', () => {
    useComplete.setState({ card: { title: 'Lesson complete', body: 'You built it.' } as never })
    const p = panel()
    assert.equal(p.screen, 'complete')
    assertMenuLive(p, 'complete')
  })

  test('waiting on miyagi (busy): checks wait, End does not', () => {
    useLesson.setState({ busy: { at: Date.now(), retryInS: 5 } })
    const p = panel()
    assert.match(p.html, /data-gate="wait"/)
    assertMenuLive(p, 'busy')
  })

  test('paused under a blocking card (VS Code closed): the body is inert, the menu is not', () => {
    useLesson.setState({ blockers: { editor_closed: { kind: 'editor_closed', title: 'VS Code closed' } as never } })
    const p = panel()
    assert.match(p.html, /data-gate="paused"/)
    assert.ok(p.html.indexOf(' inert=') > p.trigger, 'the paused body comes after the live header')
    assertMenuLive(p, 'paused')
  })
})

describe('End lesson from the panel menu', () => {
  beforeEach(() => {
    clean()
    startLesson()
  })

  /** Anything that would open, show or focus a miyagi window (Library, Settings, an app window). */
  const opensWindow = (): string[] => invokes.map((i) => i.channel).filter((c) => /(^|:)(open|show|focus)|library|settings|window/.test(c))

  test('sends end_lesson and hands the keyboard back to the learner’s app once', () => {
    menu.endLesson({ where: 'lesson' })
    assert.deepEqual(sends, [{ type: 'end_lesson', payload: {} }])
    assert.equal(invokes.filter((i) => i.channel === 'check:handback').length, 1, 'one hand-back')
    assert.deepEqual(opensWindow(), [], 'no miyagi window')
  })

  test('from an app window (Home, Progress) it only ends: that window keeps the keyboard', () => {
    menu.endLesson({ where: 'home' })
    assert.deepEqual(sends, [{ type: 'end_lesson', payload: {} }])
    assert.equal(invokes.filter((i) => i.channel === 'check:handback').length, 0)
  })

  test('Change lesson is the one that opens the Library (End lesson never does)', () => {
    menu.endLesson({ where: 'lesson' })
    assert.deepEqual(opensWindow(), [])
    menu.changeLesson()
    assert.deepEqual(sends.map((s) => s.type), ['end_lesson', 'end_lesson'])
  })

  test('the engine’s answer returns the island to idle: lesson gone, dock free, Undo for a while', () => {
    setDock({ open: false, collapsed: true }) // the Mini pill
    menu.endLesson({ where: 'lesson' })
    ev('lesson.ended', { reason: 'stopped', lessonId: 'lesson-nn' })
    const l = useLesson.getState()
    assert.equal(l.lesson, undefined)
    assert.equal(l.stepId, undefined)
    assert.deepEqual({ open: useDock.getState().open, collapsed: useDock.getState().collapsed }, { open: false, collapsed: false })
    assert.equal(usePill.getState().undo, true, '"Lesson saved · Undo"')
    mock.timers.tick(UNDO_MS)
    assert.equal(usePill.getState().undo, false, 'then the idle pill')
  })
})

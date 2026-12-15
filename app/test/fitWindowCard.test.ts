/**
 * fit_window / fit_window_no (the "Put VS Code beside the panel?" step card): the engine stays quiet on both presses,
 * so each button closes the card at once. No spinner for PENDING_MS, and the buttons never block each other.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import type { Payload } from '../src/common/wire'

// Vite-only modules (import.meta.glob scenarios, the feature registry, assets) resolve to small stand-ins.
const dir = mkdtempSync(join(tmpdir(), 'fit-window-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
// features/cards' panel routing (import.meta.glob, the drawer) is not under test: nothing is routed to a panel.
const PANEL = stub('panel.mjs', 'export const isRouted = () => false\nexport const panelShown = () => false')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './panel' && context.parentURL?.includes('/features/cards/store')) return { url: PANEL, shortCircuit: true }
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

const sends: { type: string; payload: Record<string, unknown> }[] = []
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: () => () => {},
  emit: () => {},
  ready: () => {},
  send: (m: { type: string; payload: Record<string, unknown> }) => void sends.push(m),
  invoke: (): Promise<unknown> => Promise.resolve(null)
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 2_000_000 })

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { cardAct, useCards } = require('../src/renderer/src/features/cards/store') as typeof import('../src/renderer/src/features/cards/store')
const { setupWaiting, waitingOnSetup } = require('../src/renderer/src/features/cards/setupHold') as typeof import('../src/renderer/src/features/cards/setupHold')
const { planSetup, PLAN_ACTIONS } = require('../src/renderer/src/features/cards/setupPlan') as typeof import('../src/renderer/src/features/cards/setupPlan')

type Card = Payload<'card'>

/** The engine's Blender card (engine data: the app's name comes only from the engine, never from UI code). */
const openCard = (extra: Partial<Card> = {}): Card => ({
  kind: 'setup', title: 'Blender is ready', body: 'Open the lesson scene to start.', actions: ['open_in_app'],
  setup: { editorNeeded: false, items: [], resources: [], actionLabels: { open_in_app: 'Open in Blender' }, holdVideo: false },
  ...extra
})

const actions = (): { type: string; payload: Record<string, unknown> }[] => sends.filter((m) => m.type === 'action')


const fitCard = (title = 'Put VS Code beside the panel?'): Card => ({ kind: 'step', title, body: '', actions: ['fit_window', 'fit_window_no'] })

describe('fit_window cards', () => {
  beforeEach(() => {
    sends.length = 0
    dispatch({ type: 'lesson.ended', payload: {} } as never)
    mock.timers.runAll()
  })
  afterEach(() => mock.timers.runAll())

  for (const kind of ['fit_window', 'fit_window_no'] as const) {
    test(`${kind} sends one action and closes the card with no pending spinner`, () => {
      dispatch({ type: 'card', payload: fitCard() } as never)
      assert.ok(useCards.getState().card)
      cardAct(kind)
      assert.deepEqual(actions().map((m) => m.payload), [{ kind }])
      assert.equal(useCards.getState().pending, undefined)
      mock.timers.tick(1_200)
      assert.equal(useCards.getState().card, undefined)
    })
  }

  test('a card sent by the engine after the press is not swallowed', () => {
    dispatch({ type: 'card', payload: fitCard() } as never)
    cardAct('fit_window')
    dispatch({ type: 'card', payload: { kind: 'step', title: 'Leave full screen to fit beside miyagi', body: '', actions: [] } } as never)
    mock.timers.tick(1_200)
    assert.equal(useCards.getState().card?.title, 'Leave full screen to fit beside miyagi')
  })
})

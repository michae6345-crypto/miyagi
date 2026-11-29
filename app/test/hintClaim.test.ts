/**
 * Tester report, Nov 28 build, item 3: "⌃⌥H (hint) was inconsistent". The Hint key is never claimed by the cards store:
 * it used to bring a closed off-track card back instead of asking for a hint, so the same key did two things.
 * Offline: no engine, no window.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'hint-claim-'))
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
  send: () => {},
  invoke: (): Promise<unknown> => Promise.resolve(null)
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

const { dispatch, emitUi } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useCards } = require('../src/renderer/src/features/cards/store') as typeof import('../src/renderer/src/features/cards/store')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')

describe('the Hint key', () => {
  test('is never claimed, even with a closed off-track card: action hint goes to the engine', () => {
    dispatch({ type: 'lesson.ended', payload: {} } as never)
    const off = { stepId: 's1', severity: 'warn', title: 'Not yet', body: 'Add the return.', actions: ['hint'] }
    useLesson.setState({ stepId: 's1', offtrack: off } as never)
    useCards.setState({ offtrackOpen: false, card: undefined, success: undefined } as never)
    assert.equal(emitUi('shortcut', 'hint'), false)
    assert.equal(useCards.getState().offtrackOpen, false, 'the closed card stays closed')
  })
})

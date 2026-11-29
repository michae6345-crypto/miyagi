/**
 * Tester report, Nov 28 build, item 3: "⌃⌥H (hint) was inconsistent; S, D, E worked."
 *   - a hint that just arrived stays on the panel: only a NEW diagnosis (an off-track not seen before, a check that
 *     turned to fail) puts "Not yet" over it, never the engine re-sending the same off-track or a fail's new detail
 *   - a tip that names a key with no binding says how to get one instead (item 2)
 * The Hint key never being claimed by the cards store: test/hintClaim.test.ts. Offline: no engine, no window.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'hint-key-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

const sent: unknown[] = []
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
  send: (c: unknown) => void sent.push(c),
  invoke: (): Promise<unknown> => Promise.resolve(null)
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 })

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const panel = require('../src/renderer/src/features/drawer/v2/panelStore') as typeof import('../src/renderer/src/features/drawer/v2/panelStore')
const { bodyWithKeys, NO_KEY_BODY } = require('../src/renderer/src/features/tips/tips') as typeof import('../src/renderer/src/features/tips/tips')

const ev = (type: string, payload: Record<string, unknown>): void => dispatch({ type, payload } as never)
const facts = () => panel.panelFacts(useLesson.getState() as never, panel.usePanel.getState())
const OFF = { stepId: 's1', severity: 'warn', title: 'Not yet', body: 'Add the return.', actions: ['hint'] }

describe('a hint stays until something new is found', () => {
  beforeEach(() => {
    ev('lesson.ended', {})
    mock.timers.runAll()
    useLesson.setState({ stepId: 's1' } as never)
    ev('step.started', { stepId: 's1' })
  })

  test('the same off-track sent again does not hide the hint; a new one does', () => {
    ev('offtrack', OFF)
    mock.timers.tick(1000)
    ev('card', { stepId: 's1', kind: 'hint', title: 'Look at line 2', body: 'Return the sum.' })
    mock.timers.tick(1000)
    ev('offtrack', { ...OFF, targets: [] }) // re-sent once its box is measured: the same card
    assert.equal(panel.usePanel.getState().hint?.title, 'Look at line 2')
    assert.ok(facts().hint && !facts().notyetFresh, 'the hint is still the view')
    mock.timers.tick(1000)
    ev('offtrack', { ...OFF, title: 'Wrong name', body: 'Call it add.' })
    assert.ok(facts().notyetFresh, 'a new diagnosis wins over the hint')
  })

  test('a failing check re-sent with a new detail does not hide the hint; one that turns to fail does', () => {
    ev('check.updated', { stepId: 's1', checkId: 'c1', label: 'Runs', status: 'fail', detail: 'exit 1' })
    mock.timers.tick(1000)
    ev('card', { stepId: 's1', kind: 'hint', title: 'Look at line 2', body: 'Return the sum.' })
    mock.timers.tick(1000)
    ev('check.updated', { stepId: 's1', checkId: 'c1', label: 'Runs', status: 'fail', detail: 'exit 2' })
    assert.ok(!facts().notyetFresh, 'same failure, new detail: the hint stays')
    ev('check.updated', { stepId: 's1', checkId: 'c1', label: 'Runs', status: 'pending' })
    mock.timers.tick(1000)
    ev('check.updated', { stepId: 's1', checkId: 'c1', label: 'Runs', status: 'fail', detail: 'exit 1' })
    assert.ok(facts().notyetFresh, 'it turned to fail again: Not yet')
  })

  test('a withdrawn off-track made again in the same step replaces the hint again', () => {
    ev('offtrack', OFF)
    mock.timers.tick(1000)
    ev('offtrack', { ...OFF, dismissAfterMs: 1 }) // withdrawn: the culprit went away
    mock.timers.tick(1000)
    ev('card', { stepId: 's1', kind: 'hint', title: 'Look at line 2', body: 'Return the sum.' })
    mock.timers.tick(1000)
    const before = panel.usePanel.getState().notYet.at
    ev('offtrack', OFF) // the same mistake again
    assert.ok(panel.usePanel.getState().notYet.at > before, 'notYet.at moved')
    assert.ok(facts().notyetFresh, 'Not yet over the stale hint')
  })

  test('a new step forgets what was seen', () => {
    assert.equal(panel.newOfftrack(OFF), true)
    assert.equal(panel.newOfftrack(OFF), false)
    ev('step.started', { stepId: 's1' })
    assert.equal(panel.newOfftrack(OFF), true)
  })
})

describe('tips with a key that is not bound', () => {
  const body = ['Press ', { key: 'launcher' as const }, ' in any app to ask miyagi.']
  test('say how to get a key instead of naming a dead one', () => {
    assert.deepEqual(bodyWithKeys(body, () => false), NO_KEY_BODY)
    assert.deepEqual(bodyWithKeys(body, () => true), body)
    assert.deepEqual(bodyWithKeys(['No keys here.'], () => false), ['No keys here.'])
    for (const p of NO_KEY_BODY) if (typeof p === 'string') assert.ok(p.split(/\s+/).length <= 12)
  })
})

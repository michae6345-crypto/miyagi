/**
 * The complete card of a big goal's finished part (MIC-162): card.nextPart makes the panel's "Continue with part 2: <title>"
 * button, which sends action next_part; a last part (no nextPart) has none. Offline, fake bridge.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Vite-only modules (import.meta.glob scenarios, the feature registry, assets) resolve to small stand-ins.
const dir = mkdtempSync(join(tmpdir(), 'complete-next-part-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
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
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: (m: { type: string; payload: Record<string, unknown> }) => void sends.push(m),
  invoke: () => Promise.resolve(null)
}
g.window = { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document = { documentElement: { dataset: { route: 'launcher' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location = { search: '' }

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useComplete, continueNextPart } = require('../src/renderer/src/features/complete/store') as typeof import('../src/renderer/src/features/complete/store')

const card = (extra: Record<string, unknown>): void =>
  dispatch({ type: 'card', payload: { kind: 'complete', title: 'A cipher', body: 'Done.', actions: ['end_lesson'], setup: { editorNeeded: false, items: [], actionLabels: { end_lesson: 'End lesson' } }, result: { passed: 3, skipped: 0, total: 3 }, ...extra } } as never)

beforeEach(() => {
  sends.length = 0
  useComplete.setState({ card: undefined, ending: false })
})

test('a finished part with a next part gets the engine\'s label, and Continue sends action next_part once', () => {
  card({ nextPart: { index: 2, total: 3, title: 'the command line' }, setup: { editorNeeded: false, items: [], actionLabels: { end_lesson: 'End lesson', next_part: 'Continue with part 2: the command line' } } })
  assert.equal(useComplete.getState().card?.nextPartLabel, 'Continue with part 2: the command line')
  continueNextPart()
  continueNextPart()
  assert.deepEqual(sends.map((m) => [m.type, m.payload]), [['action', { kind: 'next_part' }]])
})

test('the last part (or a goal that was one lesson) has no Continue button', () => {
  card({})
  assert.equal(useComplete.getState().card?.nextPartLabel, undefined)
})

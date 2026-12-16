// A passed step whose code the learner deleted (engine step.reopened) reads as not done again; its already:true pass
// brings it back. Eyuel, Dec 7.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'step-reopened-'))
writeFileSync(join(dir, 'empty.mjs'), 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
const EMPTY = pathToFileURL(join(dir, 'empty.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = { platform: { os: 'darwin', keys: {}, pillTop: 0 }, onEvent: noop, onStatus: noop, on: noop, onFeature: noop, emit: () => {}, ready: () => {}, send: () => {}, invoke: () => Promise.resolve(null) }
g.window = { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document = { documentElement: { dataset: { route: 'library' }, classList: { add: () => {}, remove: () => {} } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, querySelector: () => null, hidden: false }
g.location = { search: '' }

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const { stepStatuses } = require('../src/renderer/src/features/drawer/plan') as typeof import('../src/renderer/src/features/drawer/plan')

const send = (type: string, payload: Record<string, unknown>): void => dispatch({ type, payload } as never)
const steps = ['s1', 's2', 's3'].map((id, index) => ({ id, index, title: id })) as never
const x = { steps, stepId: 's3', passed: ['s1', 's2'], skipped: [] as string[] }

test('a reopened earlier step is not done in the drawer; its pass again makes it done', () => {
  assert.deepEqual(stepStatuses(x, { last: { s1: 'passed', s2: 'open' } }), ['done', 'locked', 'current'])
  assert.deepEqual(stepStatuses(x, { last: { s1: 'passed', s2: 'passed' } }), ['done', 'done', 'current'])
})

test('step.reopened: the step is not done; step.passed already: true makes it done again', () => {
  send('step.passed', { stepId: 's1' })
  send('step.passed', { stepId: 's2' })
  assert.deepEqual(useLesson.getState().passed, ['s1', 's2'])
  send('step.reopened', { stepId: 's2' })
  assert.deepEqual(useLesson.getState().passed, ['s1'])
  send('step.passed', { stepId: 's2', already: true })
  assert.deepEqual(useLesson.getState().passed, ['s1', 's2'])
})

test('an already pass of an earlier step leaves the current step current', () => {
  send('lesson.ready', { steps: [], complete: true })
  send('step.started', { stepId: 's3' })
  send('step.passed', { stepId: 's2', already: true })
  const o = { last: { s2: 'passed' } as Record<string, 'passed'>, ended: undefined }
  assert.deepEqual(stepStatuses({ steps, stepId: 's3', passed: ['s1', 's2'], skipped: [] }, o), ['done', 'done', 'current'])
})

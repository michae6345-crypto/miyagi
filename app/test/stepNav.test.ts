// Beta feedback Dec 6 (MIC-155): step navigation in the lesson panel (features/drawer/v2).
//   MIC-156  a done step the learner comes back to shows its content, with a small "Step done" badge (not Les-Passed)
//   MIC-157  Back is a 32 px button in the step row beside the dots (it was a small item in the keys row)
//   MIC-158  on an earlier step, "Continue to step N" jumps to the latest step reached; Next walks forward through
//            steps already reached, never past the latest
// Offline: the renderer stores run on a stub window and bridge (as checkAgain.test.ts); nothing is sent anywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const dir = mkdtempSync(join(tmpdir(), 'step-nav-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const sent: unknown[] = []
const tut = { platform: { os: 'darwin', keys: { back: '⌃⌥←' }, pillTop: 0 }, onEvent: noop, onStatus: noop, on: noop, onFeature: noop, emit: () => {}, ready: () => {}, send: (m: unknown) => sent.push(m), invoke: () => Promise.resolve(null) }
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '', hash: '' }
g.React = React // the components' JSX (classic runtime under tsx)

const { panelFacts } = require('../src/renderer/src/features/drawer/v2/panelStore') as typeof import('../src/renderer/src/features/drawer/v2/panelStore')
const { noteStarted, resetNav, stepNav, useStepNavStore, goToStep } = require('../src/renderer/src/features/drawer/v2/nav') as typeof import('../src/renderer/src/features/drawer/v2/nav')
const { DoneBadge, StepIntro } = require('../src/renderer/src/features/drawer/v2/StepBody') as typeof import('../src/renderer/src/features/drawer/v2/StepBody')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')

const steps = [{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's4' }]
const nav = (index: number, latestId: string | undefined, extra: Partial<Parameters<typeof stepNav>[0]> = {}) =>
  stepNav({ steps, index, latestId, latestIndex: latestId ? steps.findIndex((s) => s.id === latestId) : -1, holding: false, canGoto: true, ...extra })

// ---- MIC-156: a viewed past step shows its content, with the done badge ------------------------------------------

const lessonAt = (stepId: string, passed: string[], skipped: string[] = []) => ({ stepId, steps: steps.map((s) => ({ ...s, title: s.id })), passed, skipped, checks: [], offtrack: undefined }) as unknown as Parameters<typeof panelFacts>[0]
const noPanel = { hint: undefined, notYet: { card: undefined, at: 0 }, heldPass: undefined }

test('a done step the learner came back to is not the pass screen: it shows the step, marked done', () => {
  const f = panelFacts(lessonAt('s1', ['s1', 's2']), noPanel, 2) // the latest step reached is s3
  assert.equal(f.passed, false, 'Les-Passed would hide what the step asked')
  assert.equal(f.done, true)
})

test('a done step that is still the furthest one reached keeps the pass screen (an already pass, the last step)', () => {
  const f = panelFacts(lessonAt('s3', ['s1', 's2', 's3']), noPanel, 2)
  assert.equal(f.passed, true, 'no flash of the step with Check my work between two passes')
  assert.equal(f.done, false)
})

test('the fresh pass still shows the pass screen (held until Next step), not the badge', () => {
  const f = panelFacts(lessonAt('s3', ['s1', 's2']), { ...noPanel, heldPass: { stepId: 's2', at: 1 } })
  assert.equal(f.passed, true)
  assert.equal(f.done, false)
})

test('a skipped step is not done: no badge', () => {
  const f = panelFacts(lessonAt('s2', ['s1', 's2'], ['s2']), noPanel, 2)
  assert.equal(f.done, false)
  assert.equal(f.passed, false)
})

test('the step intro of a done step shows its title, its instructions and the "Step done" badge', () => {
  const html = renderToStaticMarkup(React.createElement(StepIntro, { title: 'Scale the pixels', instructions: 'Divide both sets by 255.', done: true }))
  assert.match(html, /Scale the pixels/)
  assert.match(html, /Divide both sets by 255/)
  assert.match(html, /data-part="panel-done-badge"/)
  assert.match(html, /Step done/)
  assert.match(html, /data-done="true"/)
})

test('a step not done has no badge', () => {
  const html = renderToStaticMarkup(React.createElement(StepIntro, { title: 'Build the model', instructions: 'Stack the layers.' }))
  assert.doesNotMatch(html, /panel-done-badge/)
})

test('the badge is small: one 20 px line, the green check in a 14 px circle', () => {
  const html = renderToStaticMarkup(React.createElement(DoneBadge))
  assert.match(html, /h-\[20px\]/)
  assert.match(html, /h-\[14px\] w-\[14px\]/)
})

// ---- MIC-158: the latest step, Next and Continue -----------------------------------------------------------------

test('the latest step is the furthest one started; going back never lowers it', () => {
  resetNav()
  noteStarted({ stepId: 's1', index: 0 })
  noteStarted({ stepId: 's2', index: 1 })
  noteStarted({ stepId: 's3', index: 2 })
  noteStarted({ stepId: 's2', index: 1 }) // Back
  noteStarted({ stepId: 's1', index: 0 }) // Back
  assert.deepEqual(useStepNavStore.getState(), { latestId: 's3', latestIndex: 2 })
  resetNav()
  assert.deepEqual(useStepNavStore.getState(), { latestId: undefined, latestIndex: -1 })
})

test('a new engine connection starts the latest step over (a restarted engine only knows the step it restored)', () => {
  const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
  resetNav()
  noteStarted({ stepId: 's3', index: 2 })
  dispatch({ type: 'engine.hello', payload: { version: 'x', contract: 'x', capabilities: ['goto_step'] } } as never)
  assert.equal(useStepNavStore.getState().latestIndex, -1, 'no Continue the engine would refuse')
  dispatch({ type: 'step.started', payload: { stepId: 's1', index: 0, title: 's1', instructions: '' } } as never)
  assert.deepEqual(useStepNavStore.getState(), { latestId: 's1', latestIndex: 0 })
})

test('on step 1 after going back from step 3: Continue goes to step 3, Next to step 2', () => {
  const n = nav(0, 's3')
  assert.equal(n.behind, true)
  assert.equal(n.latestId, 's3')
  assert.equal(n.latestIndex, 2) // "Continue to step 3"
  assert.equal(n.canForward, true)
  assert.equal(n.nextId, 's2')
  assert.equal(n.canBack, false) // step 1
})

test('Next stops at the latest step: on it there is no Next and no Continue', () => {
  const two = nav(1, 's3')
  assert.equal(two.nextId, 's3')
  const three = nav(2, 's3')
  assert.equal(three.behind, false)
  assert.equal(three.canForward, false)
  assert.equal(three.nextId, undefined)
  assert.equal(three.canBack, true)
})

test('never past the latest step, even when later steps exist', () => {
  const n = nav(2, 's3')
  assert.equal(n.canForward, false) // s4 exists but was never reached
})

test('while the pass screen is held its own Next step moves on: no Next beside Back', () => {
  const n = nav(1, 's3', { holding: true })
  assert.equal(n.canForward, false)
  assert.equal(n.behind, false)
})

test('an engine without goto_step: no Next, no Continue (the panel keeps Check my work)', () => {
  const n = nav(0, 's3', { canGoto: false })
  assert.equal(n.behind, false)
  assert.equal(n.canForward, false)
  assert.equal(n.canBack, false)
  assert.equal(nav(1, 's3', { canGoto: false }).canBack, true)
})

test('Continue sends goto_step with the latest step, only to an engine that lists goto_step', () => {
  sent.length = 0
  useLesson.setState({ hello: { version: 'x', contract: 'x', capabilities: [] } } as never)
  goToStep('s3')
  assert.equal(sent.length, 0, 'an older engine never gets it')
  useLesson.setState({ hello: { version: 'x', contract: 'x', capabilities: ['goto_step'] } } as never)
  goToStep('s3')
  assert.deepEqual(sent, [{ type: 'action', payload: { kind: 'goto_step', text: 's3' } }])
})

// ---- MIC-157: the bigger Back, beside the dots ---------------------------------------------------------------------

test('Back is a 32 px button in the step row beside the dots, with its keycap in the label', () => {
  const { Header } = require('../src/renderer/src/features/drawer/v2/Header') as typeof import('../src/renderer/src/features/drawer/v2/Header')
  const html = renderToStaticMarkup(
    React.createElement(Header, { lessonTitle: 'L', total: 4, index: 1, passed: [0], skipped: [], onCollapse: () => {}, nav: { canBack: true, canForward: true } })
  )
  const row = html.slice(html.indexOf('data-part="panel-step-nav"'))
  assert.ok(row.length < html.length, 'the step row exists')
  const back = row.match(/<button[^>]*data-part="panel-back"[^>]*>/)?.[0]
  assert.ok(back, 'Back sits in the step row')
  assert.match(back!, /h-\[32px\]/)
  assert.match(back!, /min-w-\[72px\]/)
  assert.match(back!, /aria-label="Back to the previous step \(⌃⌥←\)"/)
  assert.ok(row.indexOf('panel-back') < row.indexOf('data-step-dots') && row.indexOf('data-step-dots') < row.indexOf('panel-next'), 'Back, the dots, then Next')
  assert.match(html, /Step 2 of 4/)
})

test('Back is off on step 1, and the keys row no longer has its own Back', () => {
  const { Header } = require('../src/renderer/src/features/drawer/v2/Header') as typeof import('../src/renderer/src/features/drawer/v2/Header')
  const html = renderToStaticMarkup(React.createElement(Header, { lessonTitle: 'L', total: 4, index: 0, passed: [], skipped: [], onCollapse: () => {}, nav: { canBack: false, canForward: false } }))
  assert.match(html.match(/<button[^>]*data-part="panel-back"[^>]*>/)![0], /disabled=""/)
  const { KeysRow } = require('../src/renderer/src/features/drawer/v2/KeysRow') as typeof import('../src/renderer/src/features/drawer/v2/KeysRow')
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(KeysRow, { onHide: () => {} })), /data-key-button="back"/)
})

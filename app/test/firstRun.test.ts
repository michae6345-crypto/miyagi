/**
 * First-run polish (beta funnel): a guided step with nothing to click never says "Waiting for the engine" unless it is
 * the engine it waits on (onboarding/setupRail.ts waitLabel), and Home says what the start-up model says while no
 * engine answers ("miyagi is getting ready", never "offline" during a first start: library/home/data.ts downLine).
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/firstRun.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepRail, waitLabel } from '../src/renderer/src/features/onboarding/setupRail'
import { downLine } from '../src/renderer/src/features/library/home/data'

test('Move to Applications (no action, nothing to wait on) shows no primary', () => {
  assert.equal(waitLabel({ state: 'notyet' }), undefined)
})

test('the engine in Terminal waits on the engine; offline waits on a connection', () => {
  assert.equal(waitLabel({ state: 'notyet', wait: 'engine' }), 'Waiting for the engine')
  assert.equal(waitLabel({ state: 'notyet', wait: 'connection' }), 'Waiting for a connection')
})

test('the cloud paused or used up shows no wait (nothing will end it here)', () => {
  assert.equal(waitLabel({ state: 'notyet', wait: undefined }), undefined)
})

test('a row with its own fix, or one that is on, has no wait label', () => {
  assert.equal(waitLabel({ state: 'notyet', wait: 'engine', action: { id: 'retry-engine', label: 'Retry' } }), undefined)
  assert.equal(waitLabel({ state: 'passed', wait: 'engine' }), undefined)
  assert.equal(waitLabel({ state: 'watching', wait: 'engine' }), undefined)
})

test('the VS Code rail never promises that VS Code opens (the install runs in the background)', () => {
  const rail = stepRail({ id: 'companion', action: { id: 'install-companion', label: 'Install in VS Code' } })!
  for (const [, line] of rail.lines) assert.doesNotMatch(line, /VS Code opens/)
})

test('Home says miyagi is getting ready during a first start, never offline', () => {
  assert.equal(downLine('checking', '', 'miyagi'), 'miyagi is getting ready.')
  assert.equal(downLine('starting', 'miyagi is getting ready', 'miyagi'), 'miyagi is getting ready.')
  assert.equal(downLine('reconnecting', 'miyagi is reconnecting', 'miyagi'), 'miyagi is reconnecting.')
  assert.equal(downLine('failed', "miyagi couldn't start", 'miyagi'), "miyagi couldn't start.")
})

test('Home falls back to offline only when the start-up model has nothing to add', () => {
  assert.equal(downLine('ready', 'Ready', 'miyagi'), 'miyagi is offline.')
  assert.equal(downLine('limited', 'Free use is used up', 'miyagi'), 'miyagi is offline.')
  assert.equal(downLine('starting', '', 'miyagi'), 'miyagi is offline.')
})

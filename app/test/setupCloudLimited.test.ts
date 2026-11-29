/**
 * MIC-108 (Michael, Nov 28): with the cloud paused, used up or this install's access off, the engine step blocked setup
 * (no primary, "Start learning" disabled, and the setup window had no way out). Now those rows are gray and never block:
 * setup finishes, and the Review lede, You're ready and Home's lesson card say why lessons wait. Offline still waits for
 * a connection. The setup hints name what the learner does ("connect VS Code"), never "Turn on the engine".
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/setupCloudLimited.test.ts
 */
import './fakes/windowTut'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveRows, summarize, type Row, type RowInput } from '../src/renderer/src/features/onboarding/rowsDerive'
import { stepRail } from '../src/renderer/src/features/onboarding/setupRail'
import { limitedLine } from '../src/renderer/src/features/library/home/data'
import type { Permissions } from '../src/renderer/src/features/onboarding/store'

const ON: Permissions = { screen: 'granted', accessibility: 'granted', automation: 'unknown', external: false, at: 0 } as Permissions
const COMPANION_OK = { items: [{ id: 'companion', label: 'VS Code companion', state: 'ok' as const }] }

/** Everything green except what `over` changes: the engine up, the cloud token minted. */
const rows = (over: Partial<RowInput> = {}): Row[] =>
  deriveRows({ perms: ON, health: COMPANION_OK, asked: {}, installing: false, connected: true, cloud: { state: 'ok', configured: true, secure: true, hasToken: true }, os: 'mac', ...over })
const engine = (r: Row[]): Row => r.find((x) => x.id === 'engine')!

describe('the cloud paused, used up or off never blocks setup', () => {
  for (const status of ['paused', 'quota', 'unauthorized'] as const)
    test(`${status}: gray, setup can finish, the hint says why lessons wait`, () => {
      const r = rows({ cloudStatus: status })
      const e = engine(r)
      assert.equal(e.state, 'unknown', 'gray, like any row setup cannot change')
      assert.ok(e.limited, 'the reason, for the Review lede and the ready page')
      assert.equal(e.action, undefined, 'nothing to press in setup')
      const sum = summarize(r)
      assert.equal(sum.canStart, true, 'Start learning is on, the guided step offers Continue')
      assert.equal(sum.allOk, false, 'not every row is green')
      assert.equal(sum.hint, `Setup is done. ${e.limited}`, 'the Review lede is the reason, not "Turn on the engine"')
      assert.notEqual(sum.hint, e.detail, 'the lede and the row never say the same sentence')
      for (const line of [sum.hint, e.detail, `${e.limited} ${e.detail}`]) assert.ok(line.split(/\s+/).length <= 12, line)
    })

  test('paused says lessons wait, in plain words', () => {
    assert.equal(engine(rows({ cloudStatus: 'paused' })).detail, 'Lessons wait until miyagi is back.')
    assert.equal(summarize(rows({ cloudStatus: 'paused' })).hint, 'Setup is done. miyagi is paused for now.')
    assert.equal(engine(rows({ cloudStatus: 'paused' })).word, 'Paused')
    assert.equal(engine(rows({ cloudStatus: 'quota' })).word, 'Used up')
  })

  test('Home asks for no setup fix (homeModel setupFix skips gray rows; before: "Start miyagi" for a paused cloud)', () => {
    for (const status of ['paused', 'quota', 'unauthorized']) assert.equal(rows({ cloudStatus: status }).find((x) => x.state !== 'passed' && x.state !== 'unknown'), undefined, status)
  })

  test('offline still waits for a connection (it ends by itself)', () => {
    const e = engine(rows({ cloudStatus: 'offline' }))
    assert.equal(e.state, 'notyet')
    assert.equal(e.wait, 'connection')
    assert.equal(summarize(rows({ cloudStatus: 'offline' })).canStart, false)
  })

  test('the cloud ok: all set', () => {
    const sum = summarize(rows({ cloudStatus: 'ok' }))
    assert.equal(sum.allOk, true)
    assert.equal(sum.hint, 'All set.')
  })
})

describe("Home's lesson card says why lessons wait", () => {
  // errors/startup.ts bootOf's words for the 'limited' phase (paused, used up).
  test('paused, used up: one line from the start-up model', () => {
    assert.equal(limitedLine('limited', 'miyagi is paused', 'Try again a little later.'), 'miyagi is paused. Try again a little later.')
    assert.equal(limitedLine('limited', 'Free use is used up', 'It comes back tomorrow.'), 'Free use is used up. It comes back tomorrow.')
  })

  test('nothing to say when ready, starting or failed', () => {
    assert.equal(limitedLine('ready', 'Ready', 'Lessons build in the cloud.'), undefined)
    assert.equal(limitedLine('starting', 'miyagi is getting ready', 'Starting the engine.'), undefined)
    assert.equal(limitedLine('failed', "miyagi couldn't start", 'It stopped.'), undefined)
  })
})

describe('setup hints say what the learner does', () => {
  const sumOf = (over: Partial<RowInput>): string => summarize(rows(over)).hint
  const off: Permissions = { ...ON, screen: 'denied', accessibility: 'denied' }
  const noCompanion = { items: [{ id: 'companion', label: 'VS Code companion', state: 'missing' as const }] }

  test('the grants are turned on, VS Code is connected', () => {
    assert.equal(sumOf({ perms: { ...ON, accessibility: 'denied' } }), 'Turn on Accessibility to start.')
    assert.equal(sumOf({ perms: off }), 'Turn on Screen Recording and Accessibility to start.')
    assert.equal(sumOf({ health: noCompanion }), 'Connect VS Code to start.')
    assert.equal(sumOf({ perms: { ...ON, accessibility: 'denied' }, health: noCompanion }), 'Turn on Accessibility and connect VS Code to start.')
  })

  test('the engine is never "turned on": it is waited for, or not ready yet', () => {
    assert.equal(sumOf({ connected: false, localEngine: { state: 'starting' } }), 'Waiting for the engine.')
    assert.equal(sumOf({ connected: false, localEngine: { state: 'failed' } }), "The engine isn't ready yet.")
    assert.equal(sumOf({ health: noCompanion, connected: false, localEngine: { state: 'starting' } }), 'Connect VS Code to start.')
  })

  test('no hint says "Turn on VS Code" or "Turn on the engine"', () => {
    const cases: Array<Partial<RowInput>> = [{ health: noCompanion }, { connected: false, localEngine: { state: 'failed' } }, { perms: off, health: noCompanion }]
    for (const c of cases) assert.doesNotMatch(sumOf(c), /Turn on (VS Code|the engine)/)
  })

  test('the Accessibility rail does not say which side the button is on', () => {
    const rail = stepRail({ id: 'accessibility' })!
    for (const [, line] of rail.lines) assert.doesNotMatch(line, /\b(left|right)\b/)
  })
})

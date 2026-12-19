/**
 * The starter lesson after setup (MIC-196, features/starter flow.ts): the steps, what passes them, the push-to-talk
 * fallback (the hold itself passes, no helper needed) and "shown once".
 * Run: node --import tsx --import ./test/setup.mjs --test test/starter.test.ts
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chordDown, createSeen, HOLD_MS, holdProgress, initialStarter, reduceStarter, SEEN_KEY, type StarterEvent, type StarterState } from '../src/renderer/src/features/starter/flow'

const run = (events: StarterEvent[], s: StarterState = initialStarter()): StarterState => events.reduce(reduceStarter, s)

function memory(seed: Record<string, string> = {}): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; data: Record<string, string> } {
  const data = { ...seed }
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) }
}

describe('the click step', () => {
  it('passes on the button bon points at, cheers, then moves to the hold', () => {
    const s = run([{ type: 'target', at: 1000 }])
    assert.equal(s.step, 'click')
    assert.deepEqual(s.passed, ['click'])
    assert.equal(s.cheer, true)
    assert.equal(s.firstPassAt, 1000)
    const n = reduceStarter(s, { type: 'next' })
    assert.equal(n.step, 'hold')
    assert.equal(n.cheer, false)
  })

  it('a wrong button is Not yet and never passes', () => {
    const s = run([{ type: 'other' }, { type: 'other' }])
    assert.equal(s.miss, 2)
    assert.deepEqual(s.passed, [])
    assert.equal(reduceStarter(s, { type: 'next' }), s, 'nothing passed: next does nothing')
  })

  it('a second click while it cheers changes nothing (no double pass, first pass time kept)', () => {
    const s = run([{ type: 'target', at: 1000 }, { type: 'target', at: 2000 }, { type: 'other' }])
    assert.deepEqual(s.passed, ['click'])
    assert.equal(s.firstPassAt, 1000)
    assert.equal(s.miss, 0)
  })

  it('keys and ticks do nothing on the click step', () => {
    const s = run([{ type: 'keys', down: true, at: 0 }, { type: 'tick', at: 5000 }, { type: 'ptt', phase: 'listening', at: 1 }])
    assert.deepEqual(s.passed, [])
  })
})

describe('the hold step (push to talk)', () => {
  const hold = initialStarter('hold')

  it('starts with the click step already passed', () => {
    assert.deepEqual(hold.passed, ['click'])
  })

  it('the key hold itself passes after HOLD_MS: no helper, no mic, no engine needed', () => {
    const s = run([{ type: 'keys', down: true, at: 100 }, { type: 'tick', at: 100 + HOLD_MS - 1 }], hold)
    assert.deepEqual(s.passed, ['click'])
    const p = reduceStarter(s, { type: 'tick', at: 100 + HOLD_MS })
    assert.deepEqual(p.passed, ['click', 'hold'])
    assert.equal(p.cheer, true)
    assert.equal(reduceStarter(p, { type: 'next' }).step, 'done')
  })

  it('letting go early resets the hold; a tap is not a hold', () => {
    const s = run([{ type: 'keys', down: true, at: 0 }, { type: 'keys', down: false, at: 200 }, { type: 'tick', at: 2000 }], hold)
    assert.deepEqual(s.passed, ['click'])
    assert.equal(s.holdAt, undefined)
  })

  it('a repeated keydown keeps the first down time', () => {
    const s = run([{ type: 'keys', down: true, at: 0 }, { type: 'keys', down: true, at: 500 }, { type: 'tick', at: HOLD_MS }], hold)
    assert.deepEqual(s.passed, ['click', 'hold'])
  })

  it("main's helper hearing the hold (listening or sending) passes it too; idle or error does not", () => {
    assert.deepEqual(reduceStarter(hold, { type: 'ptt', phase: 'listening', at: 1 }).passed, ['click', 'hold'])
    assert.deepEqual(reduceStarter(hold, { type: 'ptt', phase: 'sending', at: 1 }).passed, ['click', 'hold'])
    assert.equal(reduceStarter(hold, { type: 'ptt', phase: 'error', at: 1 }), hold)
    assert.equal(reduceStarter(hold, { type: 'ptt', phase: 'idle', at: 1 }), hold)
  })

  it('the meter fills with the hold and stays full once passed', () => {
    const down = reduceStarter(hold, { type: 'keys', down: true, at: 0 })
    assert.equal(holdProgress(hold, 1000), 0)
    assert.equal(holdProgress(down, HOLD_MS / 2), 0.5)
    assert.equal(holdProgress(down, HOLD_MS * 3), 1)
    const passed = reduceStarter(down, { type: 'tick', at: HOLD_MS })
    assert.equal(holdProgress(passed, 0), 1)
  })

  it('reads the chord on a Mac (Control+Option) and on Windows (Ctrl+Win or Ctrl+Alt), never one key alone', () => {
    assert.equal(chordDown({ ctrlKey: true, altKey: true, metaKey: false }), true)
    assert.equal(chordDown({ ctrlKey: true, altKey: false, metaKey: true }), true)
    assert.equal(chordDown({ ctrlKey: true, altKey: false, metaKey: false }), false)
    assert.equal(chordDown({ ctrlKey: false, altKey: true, metaKey: true }), false)
  })
})

describe('shown once (createSeen)', () => {
  it('is due on a fresh Mac and not after a pass, also after a restart', () => {
    const store = memory()
    const a = createSeen(store)
    assert.equal(a.due(), true)
    a.mark({ outcome: 'passed', startedAt: 10, firstPassAt: 20, endedAt: 30 })
    assert.equal(a.due(), false)
    const b = createSeen(store) // a relaunch reads the same storage
    assert.equal(b.due(), false)
    assert.deepEqual(b.record(), { outcome: 'passed', startedAt: 10, firstPassAt: 20, endedAt: 30 })
  })

  it('a skip counts as seen', () => {
    const a = createSeen(memory())
    a.mark({ outcome: 'skipped', endedAt: 1 })
    assert.equal(a.due(), false)
  })

  it('the first outcome stays: a later skip never overwrites a pass', () => {
    const store = memory()
    const a = createSeen(store)
    a.mark({ outcome: 'passed', endedAt: 1 })
    a.mark({ outcome: 'skipped', endedAt: 2 })
    assert.equal(a.record()?.outcome, 'passed')
    assert.equal(JSON.parse(store.data[SEEN_KEY]).outcome, 'passed')
  })

  it('no storage (the stage, a private window): once per run, in memory', () => {
    const a = createSeen()
    assert.equal(a.due(), true)
    a.mark({ outcome: 'skipped', endedAt: 1 })
    assert.equal(a.due(), false)
  })

  it('a broken or throwing storage never blocks setup: it reads as due and marking does not throw', () => {
    assert.equal(createSeen(memory({ [SEEN_KEY]: '{nope' })).due(), true)
    assert.equal(createSeen(memory({ [SEEN_KEY]: '{"outcome":"weird"}' })).due(), true)
    const bad = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
    const a = createSeen(bad)
    assert.equal(a.due(), true)
    assert.doesNotThrow(() => a.mark({ outcome: 'passed', endedAt: 1 }))
    assert.equal(a.due(), false, 'remembered for this run')
  })
})

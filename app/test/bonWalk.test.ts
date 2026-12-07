/**
 * bon explains code line by line, offline: features/bon-walk/store.ts. Each `bon.walk` step is one stop of bon's tour
 * (a loop on that line, its note in the bubble); Next moves to the next line and its words; the walk ends with the
 * last line, a new step or the lesson's end. Through the real bus and bon's real stores.
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { dispatch } from '../src/renderer/src/core/bus'
import { forget, usePointing } from '../src/renderer/src/features/buddy/pointing'
import { reply, sendHome, useTalk } from '../src/renderer/src/features/buddy/talk'
import { endWalk, HOLD_MS, NOTE_CHARS, useWalk } from '../src/renderer/src/features/bon-walk/store'

const send = (type: string, payload: unknown = {}): void => dispatch({ type, payload } as never)
const rect = (y: number) => ({ x: 100, y, w: 300, h: 18 })
const step = (i: number, line: number, text: string, withRect = true) =>
  send('bon.walk', { askId: 'w1', index: i, step: { line, end: line, text, ...(withRect ? { rect: rect(400 + 18 * i) } : {}) } })
const ids = (): (string | undefined)[] => usePointing.getState().marks.map((m) => m.id)
const said = (): string | undefined => useTalk.getState().say

describe('line by line (bon-walk)', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    endWalk()
    forget()
    sendHome()
  })
  afterEach(() => {
    endWalk()
    forget()
    sendHome()
    mock.timers.reset()
  })

  test('the first line is circled and said as soon as it arrives', () => {
    step(0, 17, 'Defines how far the network is from the equation.')
    assert.deepEqual(ids(), ['walk-w1-0'])
    assert.equal(usePointing.getState().marks[0].label, 'Line 17')
    assert.equal(said(), 'Defines how far the network is from the equation.')
  })

  test('more lines join the tour; Next moves bon to the next line and its words', () => {
    step(0, 17, 'Line seventeen does this.')
    step(1, 18, 'Line eighteen does that.')
    step(2, 19, 'Line nineteen runs it.')
    assert.deepEqual(ids(), ['walk-w1-0', 'walk-w1-1', 'walk-w1-2'])
    assert.equal(usePointing.getState().total, 3)
    reply('next', usePointing.getState().marks[0].key)
    assert.deepEqual(ids(), ['walk-w1-1', 'walk-w1-2'])
    assert.equal(said(), 'Line eighteen does that.')
  })

  test('a step sent twice is one stop; a late note never brings back a passed line', () => {
    step(0, 17, 'First.')
    step(0, 17, 'First.')
    step(1, 18, 'Second.')
    assert.equal(useWalk.getState().lines.length, 2)
    reply('next', usePointing.getState().marks[0].key)
    step(2, 19, 'Third.')
    assert.deepEqual(ids(), ['walk-w1-1', 'walk-w1-2'])
  })

  test('the walk ends after its last line, on a new step, and a new walk replaces the old one', () => {
    step(0, 17, 'Only line.')
    send('bon.walk', { askId: 'w1', done: true, total: 1, title: 'One line' })
    assert.equal(useWalk.getState().done, true)
    reply('got', usePointing.getState().marks[0].key)
    assert.equal(useWalk.getState().askId, undefined)
    assert.equal(said(), undefined)

    step(0, 17, 'Again.')
    send('step.started', { stepId: 's2' })
    assert.deepEqual(ids(), [])
    assert.equal(useWalk.getState().lines.length, 0)

    step(0, 17, 'Old walk.')
    send('bon.walk', { askId: 'w2', index: 0, step: { line: 5, end: 5, text: 'New walk.', rect: rect(300) } })
    assert.deepEqual(ids(), ['walk-w2-0'])
    assert.equal(said(), 'New walk.')
  })

  test('a line with no place on screen keeps its words but draws nothing', () => {
    step(0, 17, 'No rect here.', false)
    assert.deepEqual(ids(), [])
    assert.equal(useWalk.getState().lines[0].text, 'No rect here.')
  })

  test('notes are cut to the bubble, empty or broken steps are dropped, and the loops hold long enough to read', () => {
    step(0, 17, 'x'.repeat(200))
    assert.equal(useWalk.getState().lines[0].text.length, NOTE_CHARS)
    send('bon.walk', { askId: 'w1', index: 1, step: { line: 18, end: 18, text: '   ' } })
    send('bon.walk', { index: 2, step: { line: 19, end: 19, text: 'no askId' } })
    assert.equal(useWalk.getState().lines.length, 1)
    mock.timers.tick(HOLD_MS - 1000)
    assert.deepEqual(ids(), ['walk-w1-0'])
  })
})

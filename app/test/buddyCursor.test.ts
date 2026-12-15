/**
 * bon at the learner's cursor (Linear MIC-169, Eyuel's beta note): asked "where is the terminal", bon comes to the
 * pointer first, then to the thing, and says the engine's one line in its bubble beside the circle.
 * Pure parts (trip.ts viaPointer, brief) and the answer wiring (talk.ts, through the real bus).
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { dispatch } from '../src/renderer/src/core/bus'
import type { Mark } from '../src/renderer/src/features/buddy/marks'
import { annotate, forget } from '../src/renderer/src/features/buddy/pointing'
import { sendHome, useTalk } from '../src/renderer/src/features/buddy/talk'
import { beside, brief, BRIEF_MAX, VIA, viaPointer } from '../src/renderer/src/features/buddy/trip'

const bounds = { x: 0, y: 0, w: 1440, h: 900 }
const send = (type: string, payload: unknown = {}): void => dispatch({ type, payload } as never)
const talk = useTalk.getState
/** The mark the engine (orchestrator/vscode_nav.py) sends for "where is the terminal": the panel toggle, timed, no text. */
const navMark = (over: Partial<Mark> = {}): Mark => ({ id: 'nav-a1-terminal', x: 1300, y: 6, w: 28, h: 28, why: 'point', askId: 'a1', label: 'Terminal', keys: ['⌃`'], ...over })

describe('bon goes by the pointer first (trip.ts viaPointer)', () => {
  const pointer = { x: 400, y: 500 }
  const to = { x: 1250, y: 40 }

  test('an asked-for mark, bon at home: it stops beside the pointer', () => {
    assert.deepEqual(viaPointer({ fromHome: true, asked: true, pointer, to, bounds }), beside(pointer, bounds))
  })

  test('straight there when bon is already out, nobody asked, or the pointer is unknown', () => {
    assert.equal(viaPointer({ fromHome: false, asked: true, pointer, to, bounds }), undefined, 'already by the pointer (it listened)')
    assert.equal(viaPointer({ fromHome: true, asked: false, pointer, to, bounds }), undefined, 'the step’s own target')
    assert.equal(viaPointer({ fromHome: true, asked: true, to, bounds }), undefined)
  })

  test('no twitch: the pointer already by the mark', () => {
    const near = { x: to.x - 30 - VIA.nearPx / 3, y: to.y - 30 }
    assert.equal(viaPointer({ fromHome: true, asked: true, pointer: near, to, bounds }), undefined)
  })
})

describe('a short explanation in the bubble (trip.ts brief)', () => {
  test('two short sentences fit; a lone backtick is a key and stays', () => {
    assert.equal(brief('Click here to open the terminal, or press ⌃`.'), 'Click here to open the terminal, or press ⌃`.')
    assert.equal(brief('A venv keeps packages apart. Each project gets its own. Then pip installs into it.'), 'A venv keeps packages apart. Each project gets its own.')
    assert.equal(brief('Run `pip install pandas` here.'), 'Run pip install pandas here.')
  })

  test('cut at a word, never past BRIEF_MAX', () => {
    const out = brief('word '.repeat(80))
    assert.ok(out.length <= BRIEF_MAX + 1 && out.endsWith('…'))
    assert.equal(brief(''), '')
  })
})

describe('bon says the answer beside what it points at (talk.ts)', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    forget()
    sendHome()
  })
  afterEach(() => {
    forget()
    sendHome()
    mock.timers.reset()
  })

  test('"where is the terminal": the circle, then the one line in bon’s bubble at it', () => {
    send('bon.answer', { askId: 'a1', pending: true, question: 'where is the terminal' })
    annotate({ marks: [navMark()], holdMs: 12_000 })
    send('bon.answer', { askId: 'a1', question: 'where is the terminal', title: 'bon', lines: ['Click here to open the terminal, or press ⌃`.'] })
    assert.deepEqual([talk().say, talk().sayFor, talk().summoned], ['Click here to open the terminal, or press ⌃`.', 'id:nav-a1-terminal', true])
  })

  test('an answer with no mark of its own stays in the panel; errors and pending say nothing', () => {
    annotate({ marks: [navMark({ askId: 'other' })], holdMs: 12_000 })
    send('bon.answer', { askId: 'a1', lines: ['A list is ordered.'] })
    assert.equal(talk().say, undefined)
    send('bon.answer', { askId: 'other', pending: true })
    send('bon.answer', { askId: 'other', error: 'failed' })
    assert.equal(talk().say, undefined)
  })
})

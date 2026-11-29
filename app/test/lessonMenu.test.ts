/**
 * The lesson "..." menu (features/library/menuOptions.ts): which options each card shows, and what library.reset sends.
 * Run: node --import tsx --import ./test/setup.mjs --test test/lessonMenu.test.ts
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { capsFrom, CONFIRM_MIN_MS, MENU_COPY, menuOptions, resetPayload, tapOutcome, TWO_TAP, type MenuTarget } from '../src/renderer/src/features/library/menuOptions'
import { V2_COMMANDS } from '../src/common/wire'

const ALL = { reset: true, remove: true }
const NONE = { reset: false, remove: false }
const card = (t: Partial<MenuTarget>): MenuTarget => ({ title: 'A lesson', where: 'library', ...t })

describe('lesson menu options', () => {
  it('a Library card offers Reset and Remove, never Change (it is not running)', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), ALL), ['reset', 'remove'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', where: 'detail' }), ALL), ['reset', 'remove'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', where: 'home' }), ALL), ['reset', 'remove'])
  })

  it('Progress offers Reset only: removing belongs to the Library and Home', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', where: 'progress' }), ALL), ['reset'])
  })

  it('the running lesson offers Reset, Change and End, never Remove', () => {
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', running: true, where: 'lesson' }), ALL), ['reset', 'change', 'end'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', lessonId: 'lesson-x', running: true, where: 'home' }), ALL), ['reset', 'change', 'end'])
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', running: true, where: 'progress' }), ALL), ['reset', 'change', 'end'])
  })

  it('End lesson is only for the running lesson', () => {
    for (const where of ['library', 'detail', 'home', 'progress'] as const) assert.ok(!menuOptions(card({ libraryId: 'abc_1', where }), ALL).includes('end'), where)
  })

  it('hides what the engine does not list; a card with nothing to offer has no menu', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), NONE), [])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), { reset: true, remove: false }), ['reset'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), { reset: false, remove: true }), ['remove'])
    // Change and End lesson need no new command (end_lesson): they stay for the running lesson on an older engine
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', running: true, where: 'lesson' }), NONE), ['change', 'end'])
  })

  it('never offers a lesson it cannot name', () => {
    assert.deepEqual(menuOptions(card({ libraryId: '../etc' }), ALL), [])
    assert.deepEqual(menuOptions(card({}), ALL), [])
  })
})

describe('two-tap rows', () => {
  const T0 = 1_000_000
  it('End, Reset and Remove arm on the first tap and act on the second; Change acts at once', () => {
    for (const o of ['end', 'reset', 'remove'] as const) {
      assert.equal(tapOutcome(o, undefined, 0, T0, 1), 'arm', o)
      assert.equal(tapOutcome(o, o, T0, T0 + 1000, 1), 'confirm', o)
    }
    assert.equal(tapOutcome('change', undefined, 0, T0, 1), 'run')
  })

  it('one double-click is not two decisions: it arms, never ends', () => {
    assert.equal(tapOutcome('end', undefined, 0, T0, 1), 'arm')
    assert.equal(tapOutcome('end', 'end', T0, T0 + 80, 2), 'ignore')
    // a lone second click of a double-click that armed nothing never arms by itself
    assert.equal(tapOutcome('end', undefined, 0, T0, 2), 'ignore')
    // a second tap faster than a real decision (Enter held, a bounce) waits too
    assert.equal(tapOutcome('end', 'end', T0, T0 + CONFIRM_MIN_MS - 1, 0), 'ignore')
    assert.equal(tapOutcome('end', 'end', T0, T0 + CONFIRM_MIN_MS, 0), 'confirm')
  })

  it('another row armed does not confirm this one: the tap arms it instead', () => {
    assert.equal(tapOutcome('end', 'reset', T0, T0 + 1000, 1), 'arm')
    assert.ok(TWO_TAP.has('end') && !TWO_TAP.has('change'))
  })

  it('End lesson reads as the rest of the app: "End lesson", then "Tap to end"', () => {
    assert.equal(MENU_COPY.end, 'End lesson')
    assert.equal(MENU_COPY.endArmed, 'Tap to end')
  })
})

describe('library.reset payload', () => {
  it('carries the ids it has, and only valid ones', () => {
    assert.deepEqual(resetPayload(card({ libraryId: 'abc_1' })), { id: 'abc_1' })
    assert.deepEqual(resetPayload(card({ lessonId: 'lesson-x' })), { lessonId: 'lesson-x' })
    assert.deepEqual(resetPayload(card({ libraryId: 'abc_1', lessonId: 'lesson-x' })), { id: 'abc_1', lessonId: 'lesson-x' })
    assert.deepEqual(resetPayload(card({ libraryId: 'a/b', lessonId: 'lesson-x' })), { lessonId: 'lesson-x' })
    assert.equal(resetPayload(card({ libraryId: 'a b' })), undefined)
    assert.equal(resetPayload(card({ lessonId: 'x'.repeat(201) })), undefined)
  })
})

describe('menu caps and copy', () => {
  it('takes either main’s library:caps or the window’s engine.hello', () => {
    assert.deepEqual(capsFrom({ reset: true }, () => false), { reset: true, remove: false })
    assert.deepEqual(capsFrom({}, (t) => t === 'library.remove'), { reset: false, remove: true })
  })

  it('both commands are gated v2 commands', () => {
    const v2 = new Set<string>(V2_COMMANDS)
    assert.ok(v2.has('library.reset') && v2.has('library.remove'))
  })

  it('copy is calm: short, no em dashes, lowercase brand', () => {
    for (const line of Object.values(MENU_COPY)) {
      assert.ok(!line.includes(String.fromCharCode(0x2014)), line)
      assert.ok(line.split(/\s+/).length <= 12, line)
      assert.ok(!/Miyagi/.test(line), line)
    }
  })
})

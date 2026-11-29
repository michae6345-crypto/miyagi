/**
 * The v4 Progress charts (features/progress/v4/model.ts), Eyuel's test Nov 28: a new learner's 12 weeks began on Sep 7,
 * and the guide's "15 min" sat on today's "13".
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { addDays, dayKey, EMPTY_V4, firstActive, guideLabel, mondayOf, textBox, weeks12, weeksTitle, type V4 } from '../src/renderer/src/features/progress/v4/model'

// Sunday Nov 29 2026, noon.
const NOW = new Date(2026, 10, 29, 12).getTime()
const THIS_MON = mondayOf(NOW)
const days = (entries: [number, number][]): V4 => ({
  ...EMPTY_V4,
  activitySeen: true,
  minutesKnown: true,
  days: new Map(entries.map(([back, minutes]) => [dayKey(addDays(NOW, -back)), { date: dayKey(addDays(NOW, -back)), minutes, steps: minutes ? 1 : 0 }]))
})

describe('12-week range', () => {
  test('a brand-new learner (nothing yet): the chart starts this week, not twelve weeks back', () => {
    const w = weeks12({ ...EMPTY_V4 }, NOW)
    assert.equal(w.length, 12)
    assert.equal(w[0].key, dayKey(THIS_MON))
    assert.equal(w[0].now, true)
    assert.equal(w[0].label, 'Now')
    assert.ok(w.slice(1).every((b) => b.future && !b.label))
    assert.ok(!w.some((b) => b.label.startsWith('Sep')))
  })

  test('first practice today: one Now bar first, the rest to come', () => {
    const w = weeks12(days([[0, 13]]), NOW)
    assert.equal(w[0].key, dayKey(THIS_MON))
    assert.equal(w[0].value, 13)
    assert.equal(w.filter((b) => !b.future).length, 1)
  })

  test('started three weeks ago: starts on that Monday, labeled with its date', () => {
    const v = days([
      [20, 10],
      [0, 5]
    ])
    assert.equal(firstActive(v), new Date(2026, 10, 9).getTime())
    const w = weeks12(v, NOW)
    assert.equal(w[0].key, dayKey(mondayOf(addDays(NOW, -20))))
    assert.equal(w[0].label, 'Nov 9')
    assert.equal(w[0].value, 10)
    assert.equal(w[2].now, true)
    assert.equal(w[2].value, 5)
    assert.equal(w.filter((b) => b.future).length, 9)
  })

  test('a long history: the last 12 weeks, ending on Now, nothing to come', () => {
    const w = weeks12(days([[200, 30], [0, 15]]), NOW)
    assert.equal(w[0].key, dayKey(addDays(THIS_MON, -77)))
    assert.equal(w[11].now, true)
    assert.equal(w.some((b) => b.future), false)
  })

  test('the heading says "Since you started" until there are 12 weeks of history', () => {
    const fresh = weeksTitle(weeks12(days([[0, 13]]), NOW), 'minutes')
    assert.deepEqual(fresh, { heading: 'Since you started', label: 'Weeks since you started, minutes a week' })
    const three = weeksTitle(weeks12(days([[20, 10]]), NOW), 'steps')
    assert.equal(three.heading, 'Since you started')
    assert.equal(three.label, 'Weeks since you started, steps a week')
    // Started exactly 11 weeks back: the 12 slots are all history, no week to come.
    const full = weeksTitle(weeks12(days([[77, 5]]), NOW), 'minutes')
    assert.deepEqual(full, { heading: 'Last 12 weeks', label: 'Last 12 weeks, minutes a week' })
    assert.equal(weeksTitle(weeks12(days([[200, 30]]), NOW), 'minutes').heading, 'Last 12 weeks')
  })

  test('days with nothing in them do not count as a first day', () => {
    assert.equal(firstActive(days([[40, 0], [3, 0]])), undefined)
  })
})

describe('guide label layout', () => {
  const o = { width: 684, top: 18, base: 120 }

  test('nothing in the way: above the line at the preferred end', () => {
    assert.deepEqual(guideLabel(60, '15 min', { ...o, prefer: 'end', avoid: [] }), { line: true, at: { x: 684, y: 55, anchor: 'end' } })
  })

  test("today's value right where the label would go: it moves to the other end", () => {
    // Today's bar is the last one (x 624..684): its "13" sits just over the 15 min line.
    const thirteen = textBox(654, 62 - 7, '13', 'middle')
    const p = guideLabel(60, '15 min', { ...o, prefer: 'end', avoid: [thirteen] })
    assert.equal(p.line, true)
    assert.equal(p.at?.anchor, 'start')
    assert.equal(p.at?.x, 0)
  })

  test('both ends taken above: under the line instead', () => {
    const left = textBox(30, 55, '14', 'middle')
    const right = textBox(654, 55, '13', 'middle')
    const p = guideLabel(60, '15 min', { ...o, prefer: 'end', avoid: [left, right] })
    assert.equal(p.at?.y, 73)
  })

  test('no room anywhere: the line stays, the label goes', () => {
    const block = { x: -50, y: 0, w: 800, h: 200 }
    assert.deepEqual(guideLabel(60, '15 min', { ...o, prefer: 'end', avoid: [block] }), { line: true })
  })

  test('a line off the chart is not drawn', () => {
    assert.deepEqual(guideLabel(5, '15 min', { ...o, prefer: 'end', avoid: [] }), { line: false })
    assert.deepEqual(guideLabel(130, '15 min', { ...o, prefer: 'end', avoid: [] }), { line: false })
  })

  test('the label never collides with a value it was moved for', () => {
    const thirteen = textBox(654, 55, '13', 'middle')
    const p = guideLabel(60, '15 min', { ...o, prefer: 'end', avoid: [thirteen] })
    assert.ok(p.at)
    const b = textBox(p.at.x, p.at.y, '15 min', p.at.anchor)
    assert.ok(b.x + b.w < thirteen.x || b.x > thirteen.x + thirteen.w)
  })
})

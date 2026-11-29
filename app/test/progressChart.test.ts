/**
 * The v4 Progress charts (features/progress/v4/model.ts, Bars.tsx), Eyuel's test Nov 28 (MIC-105): a new learner's 12
 * weeks began on Sep 7, the guide's "15 min" sat on today's "13", and in the first week the weekly chart was one bar.
 */
import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { addDays, dayKey, EMPTY_V4, firstActive, mondayOf, nextSteps, weekBars, weekHeadline, weeks12, weeksTitle, weeksWorthShowing, type V4 } from '../src/renderer/src/features/progress/v4/model'

// The test loader compiles JSX the classic way (React.createElement), as test/appsSidebar.test.ts does.
;(globalThis as { React?: unknown }).React = React
let Bars: typeof import('../src/renderer/src/features/progress/v4/Bars').Bars
let barLayout: typeof import('../src/renderer/src/features/progress/v4/Bars').barLayout
before(async () => {
  ;({ Bars, barLayout } = await import('../src/renderer/src/features/progress/v4/Bars'))
})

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

describe('the weekly chart shows from the second week', () => {
  test('nothing yet, or only this week: left out (its one bar would repeat the week)', () => {
    assert.equal(weeksWorthShowing(weeks12({ ...EMPTY_V4 }, NOW)), false)
    assert.equal(weeksWorthShowing(weeks12(days([[0, 13]]), NOW)), false)
    // Started on Monday of this week: still one week.
    assert.equal(weeksWorthShowing(weeks12(days([[6, 20], [0, 13]]), NOW)), false)
  })
  test('a second week: shown', () => {
    assert.equal(weeksWorthShowing(weeks12(days([[7, 20], [0, 13]]), NOW)), true)
    assert.equal(weeksWorthShowing(weeks12(days([[200, 30], [0, 15]]), NOW)), true)
  })
  test('two weeks with nothing in them: left out', () => {
    assert.equal(weeksWorthShowing(weeks12(days([[8, 0]]), NOW)), false)
  })
})

describe('bar charts: no guide line, no label on a bar', () => {
  // Eyuel's week (Nov 22..28 seen on a Sunday): a 15 under the old 15 min line, today's 13 under it.
  const eyuel = days([[6, 15], [4, 31], [3, 9], [1, 18], [0, 13]])
  const html = (weekly: boolean, v: V4): string =>
    renderToStaticMarkup(React.createElement(Bars, { bars: weekly ? weeks12(v, NOW) : weekBars(v, NOW), minutes: true, weekly, height: weekly ? 122 : 150 }))

  test('no dashed line and no "min" / "hr" guide text in either chart', () => {
    for (const weekly of [false, true]) {
      const h = html(weekly, eyuel)
      assert.doesNotMatch(h, /stroke-dasharray/)
      assert.doesNotMatch(h, />\d+ (min|hr)</)
    }
  })

  test('every value sits above its own bar, inside the chart, and values never touch each other', () => {
    for (const weekly of [false, true]) {
      const marks = barLayout(weekly ? weeks12(eyuel, NOW) : weekBars(eyuel, NOW), weekly, weekly ? 122 : 150)
      const shown = marks.filter((m) => m.value)
      assert.ok(shown.length > 0)
      for (const m of shown) {
        const y = m.base - m.h - 7
        assert.ok(y > 0, `value ${m.bar.value} above the top`)
        // The value's text box (11.5 px) ends above the bar's top.
        assert.ok(y + 2 <= m.base - m.h, `value ${m.bar.value} on its bar`)
      }
      for (let i = 1; i < shown.length; i++) {
        const a = shown[i - 1]
        const b = shown[i]
        const wA = String(a.bar.value).length * 11.5 * 0.6
        const wB = String(b.bar.value).length * 11.5 * 0.6
        assert.ok(a.x + a.w / 2 + wA / 2 < b.x + b.w / 2 - wB / 2, 'values overlap')
      }
    }
  })

  test("the daily chart labels every day with something in it, today's 13 included", () => {
    const h = html(false, eyuel)
    for (const n of [15, 31, 9, 18, 13]) assert.match(h, new RegExp(`>${n}<`))
  })
})

describe('the band: one number for the week (Adrian picked c, Nov 28)', () => {
  test('before `activity` arrives: no number at all (never a 0 that then jumps)', () => {
    assert.deepEqual(weekHeadline({ ...EMPTY_V4 }, NOW), { state: 'waiting' })
  })
  test("Eyuel's first day: 13 min and the steps that grew bon", () => {
    const v = { ...days([[0, 13]]), week: { minutes: 13, steps: 4, mastered: 0 } }
    assert.deepEqual(weekHeadline(v, NOW), { state: 'some', minutes: 13, steps: 4 })
  })
  test('without the engine week: summed from the last 7 days', () => {
    assert.deepEqual(weekHeadline(days([[6, 15], [0, 13]]), NOW), { state: 'some', minutes: 28, steps: 2 })
  })
  test('steps only when minutes are not tracked', () => {
    const v = { ...days([[0, 13]]), minutesKnown: false }
    const h = weekHeadline(v, NOW)
    assert.equal(h.state, 'some')
    assert.equal(h.state === 'some' ? h.minutes : -1, undefined)
  })
  test('a learner back after a quiet week: "nothing yet", never "0 min"', () => {
    assert.deepEqual(weekHeadline(days([[20, 30]]), NOW), { state: 'none' })
  })
})

describe("the tracks' Next says how far along it is", () => {
  const near = [
    { label: 'Broadcasting', done: 2, need: 4, mastered: false },
    { id: 'nn.layer', label: 'Layers as `matrices`', done: 3, need: 5, mastered: false }
  ]
  test('by label, ignoring case and backticks', () => {
    assert.equal(nextSteps('broadcasting', near)?.done, 2)
    assert.equal(nextSteps('Layers as matrices', near)?.id, 'nn.layer')
  })
  test('a skill with no steps yet: nothing (the name alone)', () => {
    assert.equal(nextSteps('Loss', near), undefined)
  })
})

describe('Progress says each number once (MIC-105)', () => {
  const page = readFileSync(new URL('../src/renderer/src/features/progress/v4/Page.tsx', import.meta.url), 'utf8')
  test('no second row of numbers, no recent passes, no rail plans, no closest-to-mastered list', () => {
    for (const gone of ['practiced in all', 'practiced this week', 'Recently passed', 'Closest to mastered', 'Browse plans', 'skills mastered.']) {
      assert.ok(!page.includes(gone), `"${gone}" is back on the page`)
    }
  })
  test('one band with bon, the week and its bars; the weeks chart behind weeksWorthShowing', () => {
    assert.match(page, /data-progress-band/)
    assert.match(page, /weekHeadline\(v4, now\)/)
    assert.match(page, /const many = v4\.activitySeen && weeksWorthShowing\(w12\)/)
  })
  test('the lede is first run only', () => {
    assert.match(page, /const lede = first \?[^\n]*: ''/)
  })
})

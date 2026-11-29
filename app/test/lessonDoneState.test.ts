// Demo test 1 (Nov 28): a finished lesson is done everywhere in the app. Which lessons continue is the engine's one
// rule (progress.superseded): Home's Continue shows exactly the rows it sent, so an interrupted replay it kept shows and
// a plain finished lesson (no row sent) does not. The sidebar's Recent keeps a finished lesson with the green tick; a
// lesson marked done by hand is not a finish (features/dashboard/continue.ts, features/shell/recent.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { LibraryItem } from '../../shared/contracts/events'
import { continueList, isFinished } from '../src/renderer/src/features/dashboard/continue'
import { readDashboard, type DashData } from '../src/renderer/src/features/dashboard/types'
import { libraryRecent } from '../src/renderer/src/features/shell/recent'

const item = (id: string, extra: Partial<LibraryItem> = {}): LibraryItem =>
  ({ id, title: `Lesson ${id}`, steps: 6, tools: [], ready: true, ...extra }) as LibraryItem

const dash = (completed: DashData['completed'], inProgress: DashData['inProgress'] = []): DashData =>
  ({ skills: [], completed, inProgress }) as unknown as DashData

test('an interrupted replay the engine kept shows on Home Continue, also with a finish before it', () => {
  const items = [item('nn', { progress: { stepIndex: 2, stepTitle: 'Train', total: 6 } })]
  const data = dash([{ lessonId: 'L', title: 'Lesson nn', finishedAt: 100_000, libraryId: 'nn' }],
    [{ lessonId: 'L', title: 'Lesson nn', stepIndex: 2, stepCount: 6, lastActiveAt: 500_000, libraryId: 'nn' }] as DashData['inProgress'])
  assert.deepEqual(continueList(data, items).map((c) => [c.libraryId, c.stepIndex]), [['nn', 2]])
  assert.equal(isFinished(data, { libraryId: 'nn', title: 'x' }), true)
})

test('a plain finished lesson: the engine sends no row, so Home has no Continue', () => {
  const data = dash([{ lessonId: 'L', title: 'Lesson nn', finishedAt: 100_000, libraryId: 'nn' }])
  assert.deepEqual(continueList(data, [item('nn')]), [])
})

test('a lesson marked done by hand is not a finish: no tick in Recent, isFinished false', () => {
  const data = readDashboard({ skills: [], completed: [{ lessonId: 'L', title: 'Lesson nn', finishedAt: 100, libraryId: 'nn', manual: true }] })
  assert.equal(data?.completed[0].manual, true)
  assert.equal(isFinished(data, { libraryId: 'nn', title: 'Lesson nn' }), false)
  const items = [item('nn', { updatedAt: '2026-11-28T10:00:00Z', progress: { stepIndex: 2, stepTitle: 'x', total: 6 } })]
  assert.deepEqual(libraryRecent(items, data?.completed), [{ id: 'nn', title: 'Lesson nn', passed: false }])
  assert.deepEqual(libraryRecent([item('nn')], data?.completed), [])
})

test('a lesson never finished still continues', () => {
  const items = [item('a', { progress: { stepIndex: 2, stepTitle: 'Train', total: 6 } })]
  const rows = continueList(dash([]), items)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].stepIndex, 2)
})

test('Recent keeps a finished lesson with the tick, newest first', () => {
  const items = [
    item('nn', { updatedAt: '2026-11-28T10:00:00Z' }),
    item('git', { updatedAt: '2026-11-28T11:00:00Z', progress: { stepIndex: 1, stepTitle: 'x', total: 10 } }),
    item('fresh', { updatedAt: '2026-11-28T12:00:00Z' })
  ]
  const done = [{ libraryId: 'nn', finishedAt: Date.parse('2026-11-28T13:00:00Z') }] // ms, as DashDone has it
  assert.deepEqual(libraryRecent(items, done), [
    { id: 'nn', title: 'Lesson nn', passed: true },
    { id: 'git', title: 'Lesson git', passed: false }
  ])
  assert.deepEqual(libraryRecent(items).map((r) => r.id), ['git'])
})

test('Recent orders a finish (ms) against updatedAt (ms): an older finish stays below a newer lesson', () => {
  const items = [item('nn', { updatedAt: '2026-11-28T10:00:00Z' }), item('git', { updatedAt: '2026-11-28T11:00:00Z', progress: { stepIndex: 1, stepTitle: 'x', total: 10 } })]
  const done = [{ libraryId: 'nn', finishedAt: Date.parse('2026-11-28T10:30:00Z') }]
  assert.deepEqual(libraryRecent(items, done).map((r) => r.id), ['git', 'nn'])
})

test('isFinished matches the title only when the finished row has no library id', () => {
  const two = dash([{ lessonId: 'L1', title: 'Lesson a', finishedAt: 1, libraryId: 'a' }])
  assert.equal(isFinished(two, { libraryId: 'b', title: 'Lesson a' }), false) // same title, another saved lesson
  assert.equal(isFinished(two, { libraryId: 'a', title: 'Renamed' }), true)
  const noId = dash([{ lessonId: 'L1', title: 'Lesson a', finishedAt: 1 }])
  assert.equal(isFinished(noId, { libraryId: 'b', title: 'lesson  A' }), true)
})

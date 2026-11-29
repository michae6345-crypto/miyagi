/**
 * Main's start guard (src/main/freshStart.ts RunGuard) and the lesson menu's in-place "Restart from step 1" (G3, demo
 * test 1): the engine ends the running lesson ("new lesson") and starts the same one again; its lesson.building,
 * lesson.ready and step.started must reach the windows, or the overlay goes blank.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Incoming, Outgoing } from '../src/common/wire'
import { RunGuard } from '../src/main/freshStart'

const ev = (type: string, payload: unknown): Incoming => ({ type, payload }) as Incoming
const cmd = (type: string, payload: unknown): Outgoing => ({ type, payload }) as Outgoing
const ready = (id: string): Incoming => ev('lesson.ready', { lesson: { id, title: 'A neural net' }, steps: [] })
const step1 = ev('step.started', { stepId: 'nn1', index: 0, title: 'Step 1' })

test('a restart of this run’s lesson is a start: the restarted lesson reaches the windows', () => {
  const g = new RunGuard()
  g.command(cmd('library.start', { id: 'text-nn' }))
  assert.ok(g.admit(ready('lesson-nn')))
  g.command(cmd('library.reset', { lessonId: 'lesson-nn' }))
  assert.ok(g.admit(ev('lesson.ended', { lessonId: 'lesson-nn', reason: 'new lesson' })))
  assert.ok(g.admit(ev('lesson.building', { message: 'Loading the lesson', progress: 0.5 })))
  assert.ok(g.admit(ready('lesson-nn')), 'the second lesson.ready passes')
  assert.ok(g.admit(step1), 'step 1 passes')
  assert.equal(g.state().lessonId, 'lesson-nn')
})

test('a reset of another lesson (a Library card) is not a start: no old replay slips in', () => {
  const g = new RunGuard()
  g.command(cmd('library.start', { id: 'text-nn' }))
  g.admit(ready('lesson-nn'))
  g.command(cmd('library.reset', { lessonId: 'lesson-other' }))
  assert.equal(g.state().pending, false)
  g.command(cmd('library.reset', { id: 'abc_1' }))
  assert.equal(g.state().pending, false)
})

test('an error answer to the restart ends the wait', () => {
  const g = new RunGuard()
  g.command(cmd('library.start', { id: 'text-nn' }))
  g.admit(ready('lesson-nn'))
  g.command(cmd('library.reset', { lessonId: 'lesson-nn' }))
  g.admit(ev('lesson.ended', { lessonId: 'lesson-nn', reason: 'new lesson' }))
  g.admit(ev('error', { message: 'That lesson isn’t on this Mac any more.' }))
  assert.equal(g.state().pending, false)
  assert.ok(!g.admit(step1))
})

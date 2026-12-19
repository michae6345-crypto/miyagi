/**
 * The wait after library:start (features/library/startWait.ts, used by the Library window and the dashboard): a slow
 * start that is working never says "No answer"; only an error tied to the start fails it; main's reply says whether
 * miyagi is still starting or the engine can't start saved lessons.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Incoming } from '../src/common/wire'
import { dispatch } from '../src/renderer/src/core/bus'
import { outcomeText, readStartReply, startFailText, waitForStart } from '../src/renderer/src/features/library/startWait'

const send = (type: string, payload: unknown): void => dispatch({ type, payload } as unknown as Incoming)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

test('lesson.ready ends the wait', async () => {
  const w = waitForStart(200)
  send('lesson.ready', {})
  assert.equal(await w, 'ready')
})

test('a slow start that keeps building is not a timeout', async () => {
  const w = waitForStart(60)
  for (let i = 0; i < 4; i++) {  // 160 ms in all, longer than the idle window
    await sleep(40)
    send('lesson.building', { message: 'Loading', progress: 0.5 })
  }
  send('status', { state: 'thinking' })
  await sleep(40)
  send('lesson.ready', {})
  assert.equal(await w, 'ready')
})

test('no sign of life at all times out', async () => {
  assert.equal(await waitForStart(30), 'timeout')
})

test('an unrelated error after the load began is ignored; the load failing is not', async () => {
  const w = waitForStart(200)
  send('lesson.building', { message: 'Loading', progress: 0.1 })
  send('error', { message: 'something else' })
  send('lesson.ready', {})
  assert.equal(await w, 'ready')
  const f = waitForStart(200)
  send('lesson.building', { message: 'Loading', progress: 0.1 })
  send('lesson.building', { message: 'Failed', progress: 0, failed: true })
  assert.equal(await f, 'error')
})

test('an error before the load began fails the start (the lesson is not on this Mac)', async () => {
  const w = waitForStart(200)
  send('error', { message: 'That lesson is gone.' })
  assert.equal(await w, 'error')
})

test('an idle status does not keep a dead start alive', async () => {
  const w = waitForStart(40)
  await sleep(25)
  send('status', { state: 'idle' })
  assert.equal(await w, 'timeout')
})

test('busy status alone, with no lesson.building for this start, does not keep it alive', async () => {
  const w = waitForStart(40)
  let settled = false
  void w.then(() => { settled = true })
  for (let i = 0; i < 8; i++) {  // 200 ms of another task's thinking, far past the idle window
    await sleep(25)
    send('status', { state: 'thinking' })
  }
  assert.ok(settled, 'timed out during the unrelated status events')
  assert.equal(await w, 'timeout')
})

test('a start that keeps signalling but never gets ready stops at the overall cap', async () => {
  const w = waitForStart(40, 120)
  let settled = false
  void w.then(() => { settled = true })
  for (let i = 0; i < 12; i++) {  // 300 ms of building, past the 120 ms cap
    await sleep(25)
    send('lesson.building', { message: 'Loading', progress: 0.5 })
    send('status', { state: 'busy' })
  }
  assert.ok(settled, 'stopped at the cap while it was still building')
  assert.equal(await w, 'timeout')
})

test("main's reply: offline says miyagi is still starting, an older main's boolean still works", () => {
  assert.deepEqual(readStartReply({ ok: true }), { ok: true })
  assert.deepEqual(readStartReply(true), { ok: true })
  assert.deepEqual(readStartReply({ ok: false, reason: 'offline' }), { ok: false, reason: 'offline' })
  assert.deepEqual(readStartReply(false), { ok: false, reason: 'unsupported' })
  assert.deepEqual(readStartReply(undefined), { ok: false, reason: 'unsupported' })
  assert.match(startFailText('offline'), /still starting/)
  assert.match(startFailText('unsupported'), /can’t start saved lessons/)
  assert.match(outcomeText('timeout'), /No answer/)
})

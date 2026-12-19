/**
 * main/engine.ts send(): a v2 command the engine didn't list in engine.hello is dropped. For the ones a learner presses
 * to start a lesson (library.start, plan.start) the windows get one calm error line instead of a silent wait: "out of
 * date" once the engine said hello without it, "not ready" before any hello. Background v2 commands stay silent.
 * A real `ws` server on 127.0.0.1 stands in for the engine.
 *
 *   cd app && node --import tsx --import ./test/setup.mjs --test --test-force-exit test/engineUnsupported.test.ts
 */
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { WebSocketServer } from 'ws'
import type { Incoming } from '../src/common/wire'
import { cmd } from '../src/common/wire'
import { ENGINE_NOT_READY, ENGINE_OUT_OF_DATE, EngineLink } from '../src/main/engine'
import { errorLine } from '../src/renderer/src/features/errors/copy'

const links: EngineLink[] = []
const servers: WebSocketServer[] = []
after(() => {
  for (const l of links) l.stop()
  for (const s of servers) s.close()
})
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 3000; Date.now() < end; await wait(20)) if (ok()) return
  assert.fail(`timed out waiting for ${what}`)
}

async function setup(hello?: string[]): Promise<{ link: EngineLink; got: string[]; events: Incoming[] }> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  servers.push(wss)
  await new Promise<void>((r) => wss.once('listening', () => r()))
  const got: string[] = []
  wss.on('connection', (ws) => {
    if (hello) ws.send(JSON.stringify({ type: 'engine.hello', payload: { version: 't', capabilities: hello } }))
    ws.on('message', (raw) => got.push((JSON.parse(String(raw)) as { type: string }).type))
  })
  const link = new EngineLink(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`)
  links.push(link)
  const events: Incoming[] = []
  link.onEvent((e) => events.push(e))
  let open = false
  link.onStatus((c) => (open = c))
  await until(() => open, 'the link to open')
  if (hello) await until(() => events.some((e) => e.type === 'engine.hello'), 'engine.hello')
  return { link, got, events }
}
const errors = (events: Incoming[]): string[] => events.filter((e) => e.type === 'error').map((e) => String((e.payload as { message: string }).message))

test('an engine that said hello without library.start / plan.start: the press says the engine is out of date', async () => {
  const { link, got, events } = await setup(['library.list'])
  link.send(cmd('library.start', { id: 'abc' }))
  link.send(cmd('plan.start', { catalogId: 'x', reqId: 'r1' }))
  link.send(cmd('library.list', {}))
  await until(() => got.includes('library.list'), 'library.list to arrive')
  assert.ok(!got.includes('library.start') && !got.includes('plan.start'), 'unannounced commands are still not sent')
  assert.deepEqual(errors(events), [ENGINE_OUT_OF_DATE, ENGINE_OUT_OF_DATE])
  // The pill shows it as written (not the generic fallback).
  assert.equal(errorLine(ENGINE_OUT_OF_DATE), ENGINE_OUT_OF_DATE)
  assert.ok(ENGINE_OUT_OF_DATE.split(/\s+/).length <= 12)
})

test('background v2 commands the engine did not list stay silent', async () => {
  const { link, events } = await setup(['library.start'])
  link.send(cmd('library.list', {}))
  link.send(cmd('link.get', { url: 'https://example.com', reqId: 'q' }))
  link.send(cmd('panel.state', { open: true } as never))
  await wait(100)
  assert.deepEqual(errors(events), [])
})

test('an announced library.start goes out with no error', async () => {
  const { link, got, events } = await setup(['library.start'])
  link.send(cmd('library.start', { id: 'abc' }))
  await until(() => got.includes('library.start'), 'library.start to arrive')
  assert.deepEqual(errors(events), [])
})

test('before any engine.hello: the press says miyagi is not ready yet', async () => {
  const { link, events } = await setup()
  link.send(cmd('library.start', { id: 'abc' }))
  assert.deepEqual(errors(events), [ENGINE_NOT_READY])
  assert.equal(errorLine(ENGINE_NOT_READY), ENGINE_NOT_READY)
})

test('offline: a library.start fails visibly like learn does, never silently', async () => {
  const { link, events } = await setup(['library.start'])
  for (const s of servers) for (const c of s.clients) c.terminate()
  let open = true
  link.onStatus((c) => (open = c))
  await until(() => !open, 'the link to drop')
  link.send(cmd('library.start', { id: 'abc' }))
  assert.deepEqual(errors(events), ["miyagi isn't connected yet. Try again in a moment."])
})

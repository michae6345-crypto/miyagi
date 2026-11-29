/**
 * Offline-safe (MIYAGI_OFFLINE_SAFE=1), offline: the lesson panel never says "Offline. Checks and help wait." The engine
 * gets MIYAGI_NET_PROBE=0 (no network blocker), main answers offline-safe:get, and the errors store ignores the Mac's
 * own offline signal while the mode is on. Off: all three as before.
 */
import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { makeHarness } from './harness'

const dir = mkdtempSync(join(tmpdir(), 'offline-safe-gate-'))
const EMPTY = pathToFileURL(join(dir, 'empty.mjs')).href
writeFileSync(join(dir, 'empty.mjs'), 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

// A window whose main says offline-safe is on, and whose `offline` / `online` listeners the test can fire.
const listeners = new Map<string, (() => void)[]>()
const invokes: string[] = []
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: () => {},
  invoke: (channel: string): Promise<unknown> => (invokes.push(channel), Promise.resolve(channel === 'offline-safe:get' ? true : null))
}
const g = globalThis as unknown as Record<string, unknown>
g.window ??= {
  tut,
  devicePixelRatio: 2,
  innerWidth: 1440,
  innerHeight: 900,
  addEventListener: (name: string, fn: () => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
}
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

const fire = (name: string): void => (listeners.get(name) ?? []).forEach((fn) => fn())
const { launcherEnv, pythonEnv } = require('../src/main/localEngine') as typeof import('../src/main/localEngine')
const feature = (require('../src/main/features/offlineSafe') as { default: typeof import('../src/main/features/offlineSafe').default }).default
const errors = require('../src/renderer/src/features/errors/store') as typeof import('../src/renderer/src/features/errors/store')

describe('the engine never sends the network blocker', () => {
  test('on: MIYAGI_NET_PROBE=0 over the packaged cloud pin, for both runtimes', () => {
    for (const e of [
      pythonEnv({ MIYAGI_OFFLINE_SAFE: '1' }, '/h', '/py', 8787, true),
      launcherEnv({ MIYAGI_OFFLINE_SAFE: '1' }, true)
    ]) assert.equal(e.MIYAGI_NET_PROBE, '0')
  })
  test('off: the packaged app still probes the cloud', () => {
    assert.equal(pythonEnv({}, '/h', '/py', 8787, true).MIYAGI_NET_PROBE, 'miyagi-cloud.onrender.com:443')
    assert.equal(launcherEnv({}, true).MIYAGI_NET_PROBE, 'miyagi-cloud.onrender.com:443')
  })
})

describe('main tells the renderer', () => {
  afterEach(() => {
    delete process.env.MIYAGI_OFFLINE_SAFE
  })
  test('offline-safe:get follows the mode', async () => {
    const h = makeHarness()
    try {
      feature.setup(h.ctx)
      assert.equal(await h.invoke('offline-safe:get'), false)
      process.env.MIYAGI_OFFLINE_SAFE = '1'
      assert.equal(await h.invoke('offline-safe:get'), true)
    } finally {
      h.close()
    }
  })
})

describe('the Mac going offline', () => {
  test('on: the store asks main once and stays online through an offline event', async () => {
    await new Promise((r) => setImmediate(r)) // the load-time invoke settles
    assert.equal(invokes.filter((c) => c === 'offline-safe:get').length, 1)
    fire('offline')
    assert.equal(errors.useErrors.getState().online, true)
    assert.equal(errors.useErrors.getState().wasOffline, false)
  })
  test('off: an offline event is offline, as before', () => {
    errors.setOfflineSafe(false)
    fire('offline')
    assert.equal(errors.useErrors.getState().online, false)
    fire('online')
    assert.equal(errors.useErrors.getState().online, true)
  })
})

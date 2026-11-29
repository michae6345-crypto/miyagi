/**
 * Offline-safe, more (review fixes), offline: the update check makes no request, the flag file is trusted only when it
 * is a private regular file, the flag-file path strips MIYAGI_STAGE on the launcher runtime, off mode changes nothing,
 * and the age step still blocks while no cloud token exists.
 */
import assert from 'node:assert/strict'
import { authRestored } from '../src/main/features/auth'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import agegate from '../src/main/features/agegate'
import auth, { accessToken, needsLogin } from '../src/main/features/auth'
import updates from '../src/main/features/updates'
import { enginePins, launcherEnv } from '../src/main/localEngine'
import { offlineSafe } from '../src/main/offlineSafe'
import { FakeCloud, FakeSupabase, makeHarness, stubFetch, type Harness } from './harness'

const home0 = process.env.HOME
let h: Harness | undefined
let restore: (() => void) | undefined
afterEach(() => {
  delete process.env.MIYAGI_OFFLINE_SAFE
  delete process.env.MIYAGI_UPDATE_URL
  if (home0 === undefined) delete process.env.HOME
  else process.env.HOME = home0
  h?.close()
  h = undefined
  restore?.()
  restore = undefined
})

function flagHome(mode: number | 'symlink'): string {
  const home = mkdtempSync(join(tmpdir(), 'osafe-'))
  mkdirSync(join(home, 'miyagi'))
  const f = join(home, 'miyagi', 'offline-safe')
  if (mode === 'symlink') {
    writeFileSync(join(home, 'real'), '')
    symlinkSync(join(home, 'real'), f)
  } else {
    writeFileSync(f, '')
    chmodSync(f, mode)
  }
  return home
}

describe('the flag file', () => {
  test('a private regular file counts', () => assert.equal(offlineSafe({}, flagHome(0o600)), true))
  test('group or world writable does not', () => {
    assert.equal(offlineSafe({}, flagHome(0o666)), false)
    assert.equal(offlineSafe({}, flagHome(0o620)), false)
    assert.equal(offlineSafe({}, flagHome(0o602)), false)
  })
  test('a symlink does not', () => assert.equal(offlineSafe({}, flagHome('symlink')), false))
  test('via the flag file, the launcher runtime gets DEMO=1 and no MIYAGI_STAGE', () => {
    process.env.HOME = flagHome(0o600)
    const e = launcherEnv({ MIYAGI_STAGE: '1' }, true)
    assert.equal(e.DEMO, '1')
    assert.equal(e.MIYAGI_OFFLINE_SAFE, '1')
    assert.equal('MIYAGI_STAGE' in e, false)
  })
})

describe('off mode', () => {
  test('launcherEnv is the inherited env plus the pins, nothing else', () => {
    process.env.HOME = mkdtempSync(join(tmpdir(), 'osafe-empty-'))
    const env = { PATH: '/usr/bin', MIYAGI_STAGE: '1' }
    assert.deepEqual(launcherEnv(env, true), { ...env, ...enginePins(env, true) })
  })
})

describe('the app side', () => {
  test('the update check makes no request', async () => {
    process.env.MIYAGI_OFFLINE_SAFE = '1'
    process.env.MIYAGI_UPDATE_URL = 'https://updates.test/latest.json'
    const fetched: string[] = []
    const before = globalThis.fetch
    globalThis.fetch = (async (u: string | URL | Request) => {
      fetched.push(String(u))
      return new Response('{}')
    }) as typeof fetch
    try {
      h = makeHarness()
      updates.setup(h.ctx)
      const v = (await h.invoke('updates:check')) as { phase: string }
      assert.equal(v.phase, 'off')
      assert.deepEqual(fetched, [])
    } finally {
      globalThis.fetch = before
    }
  })

  test('no cloud token without a session: accessToken() is undefined', async () => {
    process.env.MIYAGI_OFFLINE_SAFE = '1'
    restore = stubFetch(new FakeSupabase(), new FakeCloud())
    h = makeHarness()
    auth.setup(h.ctx)
    await authRestored()
    assert.equal(await accessToken(), undefined)
  })

  test('the age step still blocks the gate', () => {
    process.env.MIYAGI_OFFLINE_SAFE = '1'
    restore = stubFetch(new FakeSupabase(), new FakeCloud())
    h = makeHarness()
    agegate.setup(h.ctx) // no age.json in the fresh userData
    auth.setup(h.ctx)
    assert.equal(needsLogin(), true)
  })
})

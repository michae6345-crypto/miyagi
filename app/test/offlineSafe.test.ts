/**
 * Hidden offline-safe mode (MIYAGI_OFFLINE_SAFE=1), offline: the engine gets DEMO=1 and never MIYAGI_STAGE, a failed
 * sign-in refresh does not put up the sign-in wall, and the update check stays off.
 */
import assert from 'node:assert/strict'
import { authRestored } from '../src/main/features/auth'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import auth, { accessToken, needsLogin } from '../src/main/features/auth'
import { gateView } from '../src/main/gate'
import { launcherEnv, pythonEnv } from '../src/main/localEngine'
import { offlineSafe } from '../src/main/offlineSafe'
import { FakeCloud, FakeSupabase, makeHarness, stubFetch, writeSession, type Harness } from './harness'

describe('the engine env', () => {
  test('on: DEMO=1 is added and MIYAGI_STAGE is removed', () => {
    for (const e of [
      pythonEnv({ MIYAGI_OFFLINE_SAFE: '1', MIYAGI_STAGE: '1' }, '/h', '/py', 8787, true),
      launcherEnv({ MIYAGI_OFFLINE_SAFE: '1', MIYAGI_STAGE: '1' }, true)
    ]) {
      assert.equal(e.DEMO, '1')
      assert.equal(e.MIYAGI_OFFLINE_SAFE, '1')
      assert.equal('MIYAGI_STAGE' in e, false)
    }
  })
  test('off: no DEMO is added, and a stage flag is left alone', () => {
    const e = pythonEnv({ MIYAGI_STAGE: '1' }, '/h', '/py', 8787, true)
    assert.equal(e.DEMO, undefined)
    assert.equal(e.MIYAGI_STAGE, '1')
  })
  test('the flag file turns it on, without touching this process', () => {
    const home = mkdtempSync(join(tmpdir(), 'osafe-'))
    assert.equal(offlineSafe({}, home), false)
    mkdirSync(join(home, 'miyagi'))
    writeFileSync(join(home, 'miyagi', 'offline-safe'), '')
    assert.equal(offlineSafe({}, home), true)
    assert.equal(process.env.DEMO, undefined)
  })
})

describe('sign-in', () => {
  const ALICE = { sub: 'user-alice', email: 'alice@example.com', name: 'Alice Test' }
  let h: Harness | undefined
  let restore: (() => void) | undefined
  beforeEach(() => {
    process.env.MIYAGI_OFFLINE_SAFE = '1'
  })
  afterEach(() => {
    delete process.env.MIYAGI_OFFLINE_SAFE
    h?.close()
    restore?.()
  })

  test('an expired session whose refresh cannot reach the network does not block', async () => {
    const supa = new FakeSupabase()
    supa.refreshMode = 'network'
    restore = stubFetch(supa, new FakeCloud())
    h = makeHarness()
    writeSession(h.dir, supa.session(ALICE, -120))
    auth.setup(h.ctx)
    await authRestored()
    await accessToken()
    assert.equal(needsLogin(), false)
    assert.equal(gateView().login, true)
  })
  test('no stored session at all: still no sign-in wall', () => {
    restore = stubFetch(new FakeSupabase(), new FakeCloud())
    h = makeHarness()
    auth.setup(h.ctx)
    assert.equal(needsLogin(), false)
  })
})

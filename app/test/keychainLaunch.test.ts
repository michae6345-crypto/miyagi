/**
 * Nov 29 (Eyuel): with a Keychain item an earlier build made, every launch froze under the "miyagi Safe Storage" prompt
 * and asked again and again. Now auth.bin is read with the async safeStorage (main/secureStore.ts): setup returns at
 * once (the launch never waits on the Keychain), and a refused Keychain starts signed out, asked once, nothing thrown.
 * Offline: a fake Supabase behind a stubbed fetch, a temp userData.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import agegate from '../src/main/features/agegate'
import auth, { accessToken, authRestored, needsLogin } from '../src/main/features/auth'
import { gateView } from '../src/main/gate'
import { resetSecureStorageForTests } from '../src/main/secureStore'
import { FakeCloud, FakeSupabase, hitCallback, lockSignInPort, makeHarness, startGoogle, stubFetch, writeSession } from './harness'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron') as { safeStorage: Record<string, unknown> }
const ss = electron.safeStorage
const realAvail = ss.isAsyncEncryptionAvailable
const supa = new FakeSupabase()
const restore = stubFetch(supa, new FakeCloud())
let unlockPort: () => Promise<void> = async () => undefined
before(async () => {
  unlockPort = await lockSignInPort()
})
after(async () => {
  ss.isAsyncEncryptionAvailable = realAvail
  restore()
  await unlockPort()
})

test('a slow Keychain never blocks setup; the stored session arrives when it answers', async () => {
  resetSecureStorageForTests()
  let answer: (v: boolean) => void = () => undefined
  let asks = 0
  ss.isAsyncEncryptionAvailable = () => (asks++, new Promise<boolean>((r) => (answer = r)))
  const h = makeHarness()
  try {
    writeSession(h.dir, supa.session({ sub: 'user-a', email: 'a@example.com', name: 'A' }, 3600))
    agegate.setup(h.ctx)
    await h.invoke('agegate:set', { band: '18+', confirmed: '2026-11-21' })
    const t = Date.now()
    auth.setup(h.ctx) // returns while the Keychain is still "asking"
    assert.ok(Date.now() - t < 500)
    assert.equal(needsLogin(), true, 'not signed in yet: the login part waits')
    answer(true)
    await authRestored()
    assert.equal(needsLogin(), false)
    assert.equal(gateView().login, true)
    assert.ok(await accessToken())
    assert.equal(asks, 1)
  } finally {
    h.close()
  }
})

test('refused (Deny, or an earlier build): signed out, asked once, auth.bin left for a later launch', async () => {
  resetSecureStorageForTests()
  let asks = 0
  ss.isAsyncEncryptionAvailable = async () => (asks++, false)
  const h = makeHarness()
  try {
    writeSession(h.dir, supa.session({ sub: 'user-b', email: 'b@example.com', name: 'B' }, 3600))
    agegate.setup(h.ctx)
    await h.invoke('agegate:set', { band: '18+', confirmed: '2026-11-21' })
    auth.setup(h.ctx)
    await authRestored()
    assert.equal(needsLogin(), true, 'the login shows: sign in again')
    assert.equal(await accessToken(), undefined)
    assert.equal(asks, 1, 'one ask for this launch')
    assert.ok(existsSync(join(h.dir, 'auth.bin')), 'not deleted: Always Allow on a later launch brings it back')
  } finally {
    h.close()
  }
})

test('sign in, then sign out, while the Keychain still asks: the old stored session never comes back', async () => {
  resetSecureStorageForTests()
  let answer: (v: boolean) => void = () => undefined
  ss.isAsyncEncryptionAvailable = () => new Promise<boolean>((r) => (answer = r))
  const h = makeHarness()
  try {
    writeSession(h.dir, supa.session({ sub: 'user-old', email: 'old@example.com', name: 'Old' }, 3600))
    agegate.setup(h.ctx)
    await h.invoke('agegate:set', { band: '18+', confirmed: '2026-11-21' })
    auth.setup(h.ctx)
    const g = await startGoogle(h)
    supa.codes.set('code-race', { challenge: g.challenge, user: { sub: 'user-new', email: 'new@example.com', name: 'New' } })
    await hitCallback(g.callback, { code: 'code-race' })
    await g.result
    await h.invoke('auth:sign-out')
    answer(true) // the Keychain answers only now
    await authRestored()
    assert.equal(await h.invoke('auth:get'), null, 'still signed out: the sign-out this run wins')
    assert.equal(await accessToken(), undefined)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(existsSync(join(h.dir, 'auth.bin')), false, 'the sign-out removed auth.bin: the next launch is signed out too')
  } finally {
    h.close()
  }
})

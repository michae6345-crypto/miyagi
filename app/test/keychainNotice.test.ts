/**
 * Linear MIC-186: Deny on the Keychain prompt at sign-in left miyagi signed in for this run only, and every later
 * launch asked to sign in again with no reason. Now a refused save of auth.bin is reported (main/secureStore.ts), the
 * keychain feature (src/main/features/keychain.ts) tells the renderer, and Try again asks the Keychain again.
 *   save refused     → notice on, the session still works this run
 *   Try again works  → notice off, auth.bin written
 *   save OK          → no notice
 * Offline: a fake Supabase behind a stubbed fetch, a temp userData, the fake safeStorage.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/keychainNotice.test.ts
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import agegate from '../src/main/features/agegate'
import auth, { accessToken, authRestored } from '../src/main/features/auth'
import keychain from '../src/main/features/keychain'
import { onSecureSave, resetSecureStorageForTests, retrySecure, saveRefused, writeSecure } from '../src/main/secureStore'
import { FakeCloud, FakeSupabase, hitCallback, lockSignInPort, makeHarness, startGoogle, stubFetch, type Harness } from './harness'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron') as { safeStorage: Record<string, unknown> }
const ss = electron.safeStorage
const realAvail = ss.isAsyncEncryptionAvailable
const realEnc = ss.encryptStringAsync
const supa = new FakeSupabase()
const restore = stubFetch(supa, new FakeCloud())
let unlockPort: () => Promise<void> = async () => undefined
before(async () => {
  unlockPort = await lockSignInPort()
})
after(async () => {
  ss.isAsyncEncryptionAvailable = realAvail
  ss.encryptStringAsync = realEnc
  restore()
  await unlockPort()
})

/** The Keychain's answer: 'allow', or 'deny' (encrypt refused, as macOS does after Deny). Counts encrypt asks. */
let keychainAnswer: 'allow' | 'deny' = 'allow'
let encAsks = 0
beforeEach(() => {
  resetSecureStorageForTests()
  keychainAnswer = 'allow'
  encAsks = 0
  ss.isAsyncEncryptionAvailable = async () => true
  ss.encryptStringAsync = async (s: string) => {
    encAsks++
    if (keychainAnswer === 'deny') throw new Error('User canceled the Keychain prompt')
    return Buffer.from(`enc:${s}`, 'utf8')
  }
})

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 50))
const view = (h: Harness): Promise<unknown> => h.invoke('keychain:get')
const lastBroadcast = (h: Harness): unknown => h.broadcasts.filter(([c]) => c === 'keychain').at(-1)?.[1]

async function signIn(h: Harness, sub: string): Promise<void> {
  agegate.setup(h.ctx)
  await h.invoke('agegate:set', { band: '18+', confirmed: '2026-11-21' })
  keychain.setup(h.ctx)
  auth.setup(h.ctx)
  await authRestored()
  const g = await startGoogle(h)
  supa.codes.set(`code-${sub}`, { challenge: g.challenge, user: { sub, email: `${sub}@example.com`, name: sub } })
  await hitCallback(g.callback, { code: `code-${sub}` })
  await g.result
  await settle()
}

test('Deny at sign-in: the notice is on, and the session still works this run', async () => {
  keychainAnswer = 'deny'
  const h = makeHarness()
  try {
    await signIn(h, 'user-deny')
    assert.deepEqual(await view(h), { refused: true })
    assert.deepEqual(lastBroadcast(h), { refused: true }, 'the renderer hears it without asking')
    assert.ok(await accessToken(), 'signed in for this run')
    assert.ok(await h.invoke('auth:get'))
    assert.equal(existsSync(join(h.dir, 'auth.bin')), false, 'nothing saved')
  } finally {
    h.close()
  }
})

test('Try again, allowed this time: the notice clears and auth.bin holds the session', async () => {
  keychainAnswer = 'deny'
  const h = makeHarness()
  try {
    await signIn(h, 'user-retry')
    assert.deepEqual(await view(h), { refused: true })
    keychainAnswer = 'allow'
    assert.deepEqual(await h.invoke('keychain:retry'), { refused: false })
    assert.deepEqual(lastBroadcast(h), { refused: false })
    const saved = readFileSync(join(h.dir, 'auth.bin'), 'utf8')
    assert.ok(saved.startsWith('enc:') && saved.includes('user-retry@example.com'), 'the session is saved, encrypted')
    assert.ok(await accessToken())
  } finally {
    h.close()
  }
})

test('Try again, denied again: the notice stays, still signed in', async () => {
  keychainAnswer = 'deny'
  const h = makeHarness()
  try {
    await signIn(h, 'user-twice')
    const before = encAsks
    assert.deepEqual(await h.invoke('keychain:retry'), { refused: true })
    assert.equal(encAsks, before + 1, 'Try again really asked the Keychain again')
    assert.ok(await accessToken())
  } finally {
    h.close()
  }
})

test('the save works: no notice, ever', async () => {
  const h = makeHarness()
  try {
    await signIn(h, 'user-ok')
    assert.deepEqual(await view(h), { refused: false })
    assert.equal(h.broadcasts.some(([c, p]) => c === 'keychain' && (p as { refused: boolean }).refused), false)
    assert.ok(existsSync(join(h.dir, 'auth.bin')))
  } finally {
    h.close()
  }
})

test('sign out after a refused save clears the notice', async () => {
  keychainAnswer = 'deny'
  const h = makeHarness()
  try {
    await signIn(h, 'user-out')
    assert.deepEqual(await view(h), { refused: true })
    await h.invoke('auth:sign-out')
    await settle()
    assert.deepEqual(await view(h), { refused: false })
  } finally {
    h.close()
  }
})

// ---- secureStore on its own ------------------------------------------------------------------------------------------

test('secureStore: a refused launch answer is asked again on Try again only', async () => {
  let asks = 0
  let allow = false
  const api = {
    isAsyncEncryptionAvailable: async () => (asks++, allow),
    encryptStringAsync: async (s: string) => Buffer.from(`enc:${s}`),
    decryptStringAsync: async () => ({ shouldReEncrypt: false, result: '' }),
    getSelectedStorageBackend: () => 'keychain'
  }
  const h = makeHarness()
  const file = join(h.dir, 'auth.bin')
  const heard: boolean[] = []
  const off = onSecureSave((f, refused) => f === file && heard.push(refused))
  try {
    assert.equal(await writeSecure(file, 'one', api as never), false)
    assert.equal(await writeSecure(file, 'two', api as never), false)
    assert.equal(asks, 1, 'plain saves never ask twice in one launch')
    assert.equal(saveRefused(file), true)
    allow = true
    assert.equal(await retrySecure(file, api as never), true)
    assert.equal(asks, 2, 'Try again asked once more')
    assert.equal(readFileSync(file, 'utf8'), 'enc:two', 'the latest refused text is the one saved')
    assert.equal(saveRefused(file), false)
    assert.deepEqual(heard, [true, true, false])
    assert.equal(await retrySecure(file, api as never), true, 'nothing waits: nothing to do')
    assert.equal(asks, 2)
  } finally {
    off()
    h.close()
  }
})

test('secureStore: a retry queued behind a sign-out never writes the old session back', async () => {
  const api = {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: async (s: string) => Buffer.from(`enc:${s}`),
    decryptStringAsync: async () => ({ shouldReEncrypt: false, result: '' }),
    getSelectedStorageBackend: () => 'keychain'
  }
  const h = makeHarness()
  const file = join(h.dir, 'auth.bin')
  try {
    await writeSecure(file, 'session', api as never)
    api.isAsyncEncryptionAvailable = async () => true
    const out = writeSecure(file, undefined, api as never)
    const retry = retrySecure(file, api as never)
    await Promise.all([out, retry])
    assert.equal(existsSync(file), false)
    assert.equal(saveRefused(file), false)
  } finally {
    h.close()
  }
})

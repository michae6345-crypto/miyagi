/**
 * Nov 29 (Eyuel): the Keychain asked for the login password about three times per launch, and the launch froze under
 * each prompt (sync safeStorage on the main thread). main/secureStore.ts: async safeStorage, asked once per launch,
 * a refusal means starting without the stored file (never another ask this run), writes one at a time per file.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/secureStore.test.ts
 */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSecure, resetSecureStorageForTests, secureReady, writeSecure } from '../src/main/secureStore'

type Fake = {
  asks: number
  allow: boolean
  isAsyncEncryptionAvailable: () => Promise<boolean>
  encryptStringAsync: (s: string) => Promise<Buffer>
  decryptStringAsync: (b: Buffer) => Promise<{ shouldReEncrypt: boolean; result: string }>
  getSelectedStorageBackend: () => 'keychain'
}
const fake = (allow: boolean): Fake => {
  const f: Fake = {
    asks: 0,
    allow,
    isAsyncEncryptionAvailable: async () => (f.asks++, f.allow),
    encryptStringAsync: async (s) => {
      if (!f.allow) throw new Error('refused')
      return Buffer.from(`enc:${s}`)
    },
    decryptStringAsync: async (b) => {
      const s = b.toString()
      if (!f.allow || !s.startsWith('enc:')) throw new Error('refused')
      return { shouldReEncrypt: false, result: s.slice(4) }
    },
    getSelectedStorageBackend: () => 'keychain'
  }
  return f
}
const dir = (): string => mkdtempSync(join(tmpdir(), 'miyagi-secure-'))

beforeEach(() => resetSecureStorageForTests())

test('refused (Deny, Cancel, an earlier build): asked once, every read starts without the file, nothing written', async () => {
  const f = fake(false)
  const file = join(dir(), 'auth.bin')
  writeFileSync(file, 'enc:{"a":1}')
  for (let i = 0; i < 5; i++) assert.equal(await readSecure(file, f as never), undefined)
  assert.equal(await writeSecure(join(dir(), 'install.bin'), 'x', f as never), false)
  assert.equal(f.asks, 1, 'one Keychain ask per launch, whatever the number of stores and calls')
})

test('allowed: round trip, 0600, asked once', async () => {
  const f = fake(true)
  const file = join(dir(), 'install.bin')
  assert.equal(await writeSecure(file, '{"token":"mi_x"}', f as never), true)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(readFileSync(file, 'utf8'), 'enc:{"token":"mi_x"}')
  assert.equal(await readSecure(file, f as never), '{"token":"mi_x"}')
  assert.equal(await secureReady(f as never), true)
  assert.equal(f.asks, 1)
})

test('writes to one file go one at a time and the last call wins; undefined removes it', async () => {
  const f = fake(true)
  const file = join(dir(), 'auth.bin')
  const a = writeSecure(file, 'first', f as never)
  const b = writeSecure(file, undefined, f as never)
  const c = writeSecure(file, 'last', f as never)
  await Promise.all([a, b, c])
  assert.equal(await readSecure(file, f as never), 'last')
  await writeSecure(file, undefined, f as never)
  assert.equal(existsSync(file), false)
})

test('a missing file is no ask at all; a file we cannot decrypt reads as none (never throws)', async () => {
  const f = fake(true)
  assert.equal(await readSecure(join(dir(), 'nope.bin'), f as never), undefined)
  assert.equal(f.asks, 0)
  const junk = join(dir(), 'auth.bin')
  writeFileSync(junk, 'not ours')
  assert.equal(await readSecure(junk, f as never), undefined)
})

test('auth and cloud never call the sync safeStorage API (it reads the Keychain on the main thread); settings never touches it', () => {
  for (const f of ['auth', 'cloud']) {
    const src = readFileSync(join(__dirname, '..', 'src', 'main', 'features', `${f}.ts`), 'utf8')
    assert.doesNotMatch(src, /safeStorage\.(isEncryptionAvailable|decryptString|encryptString)\(/, f)
    assert.match(src, /readSecure/, f)
  }
  // No own key since Nov 29 (#312): settings never touches the Keychain at all.
  const settings = readFileSync(join(__dirname, '..', 'src', 'main', 'features', 'settings.ts'), 'utf8')
  assert.doesNotMatch(settings, /safeStorage|secureStorageAvailable|secureReady|readSecure|writeSecure/, 'settings')
})

test('a read never writes, even when the key was rotated: a newer write is never overwritten with old text', async () => {
  const f = fake(true)
  const file = join(dir(), 'auth.bin')
  writeFileSync(file, 'enc:old')
  let release: () => void = () => undefined
  f.decryptStringAsync = (b) =>
    new Promise((r) => {
      release = () => r({ shouldReEncrypt: true, result: b.toString().slice(4) })
    })
  const read = readSecure(file, f as never)
  await new Promise((r) => setTimeout(r, 5))
  await writeSecure(file, 'new', f as never) // a sign-in while the read waits
  release()
  assert.equal(await read, 'old')
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(readFileSync(file, 'utf8'), 'enc:new')
})

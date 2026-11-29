/**
 * Nov 29 (Eyuel): the Keychain asked for the login password about three times per launch. main/secureStore.ts asks
 * safeStorage once per launch for auth.bin and install.bin (settings.ts never asks now): a refusal is not asked again this run.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/secureStore.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resetSecureStorageForTests, secureStorageAvailable } from '../src/main/secureStore'

test('refused (Deny, Cancel, an earlier build): asked once, then false all launch', () => {
  resetSecureStorageForTests()
  let asks = 0
  const kc = { isEncryptionAvailable: () => (asks++, false), getSelectedStorageBackend: () => 'keychain' as const }
  for (let i = 0; i < 6; i++) assert.equal(secureStorageAvailable(kc as never), false)
  assert.equal(asks, 1)
})

test('allowed: asked once, true all launch', () => {
  resetSecureStorageForTests()
  let asks = 0
  const kc = { isEncryptionAvailable: () => (asks++, true), getSelectedStorageBackend: () => 'keychain' as const }
  for (let i = 0; i < 6; i++) assert.equal(secureStorageAvailable(kc as never), true)
  assert.equal(asks, 1)
})

test('a read that throws counts as unavailable, once', () => {
  resetSecureStorageForTests()
  let asks = 0
  const kc = {
    isEncryptionAvailable: () => {
      asks++
      throw new Error('keychain')
    },
    getSelectedStorageBackend: () => 'keychain' as const
  }
  assert.equal(secureStorageAvailable(kc as never), false)
  assert.equal(secureStorageAvailable(kc as never), false)
  assert.equal(asks, 1)
  resetSecureStorageForTests()
})

test('auth and cloud use the shared check; settings never asks the Keychain (no own key since Nov 29)', () => {
  for (const f of ['auth', 'cloud']) {
    const src = readFileSync(new URL(`../src/main/features/${f}.ts`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /safeStorage\.isEncryptionAvailable\(/, f)
    assert.match(src, /secureStorageAvailable/, f)
  }
  const settings = readFileSync(new URL('../src/main/features/settings.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(settings, /safeStorage|secureStorageAvailable/, 'settings')
})

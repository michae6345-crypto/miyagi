/**
 * Linear MIC-186, the renderer side: features/keychain/store.ts follows main's view, and Try again shows "still"
 * only when the Keychain refused again. The words obey the brand (lowercase miyagi, 12 words or fewer a sentence).
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/keychainNoticeStore.test.ts
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

let retryAnswer = { refused: false }
const invoked: string[] = []
let onKeychain: (v: unknown) => void = () => undefined
const g = globalThis as Record<string, unknown>
g.window = {
  tut: {
    platform: { os: 'darwin', keys: {}, pillTop: 0 },
    onEvent: () => () => {},
    onStatus: () => () => {},
    on: () => () => {},
    emit: () => {},
    ready: () => {},
    send: () => {},
    invoke: (channel: string): Promise<unknown> => {
      invoked.push(channel)
      if (channel === 'keychain:get') return Promise.resolve({ refused: true })
      if (channel === 'keychain:retry') return Promise.resolve(retryAnswer)
      return Promise.resolve(null)
    },
    onFeature: (channel: string, cb: (v: unknown) => void) => {
      if (channel === 'keychain') onKeychain = cb
      return () => {}
    }
  },
  addEventListener: () => {},
  removeEventListener: () => {}
}
g.document = { hasFocus: () => true }
g.location = { hash: '', search: '', pathname: '/' }

// eslint-disable-next-line @typescript-eslint/no-require-imports
const S = require('../src/renderer/src/features/keychain/store') as typeof import('../src/renderer/src/features/keychain/store')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { KEYCHAIN_COPY } = require('../src/renderer/src/features/keychain/copy') as typeof import('../src/renderer/src/features/keychain/copy')

test('the view at load and every broadcast; a working save clears it', async () => {
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(invoked.includes('keychain:get'))
  assert.equal(S.useKeychain.getState().refused, true)
  onKeychain({ refused: false })
  assert.equal(S.useKeychain.getState().refused, false)
  onKeychain({ refused: true })
  onKeychain('junk')
  assert.equal(S.useKeychain.getState().refused, true)
})

test('Try again refused again: still; then allowed: the notice and the still line go', async () => {
  S.take({ refused: true })
  retryAnswer = { refused: true }
  await S.retrySave()
  assert.deepEqual({ ...S.useKeychain.getState() }, { refused: true, busy: false, still: true })
  retryAnswer = { refused: false }
  await S.retrySave()
  assert.deepEqual({ ...S.useKeychain.getState() }, { refused: false, busy: false, still: false })
})

test('copy: lowercase brand, 12 words or fewer a sentence, says Keychain and Try again', () => {
  for (const line of [KEYCHAIN_COPY.text, KEYCHAIN_COPY.still]) {
    assert.doesNotMatch(line, /Miyagi/)
    for (const s of line.split(/(?<=\.)\s+/)) assert.ok(s.split(/\s+/).length <= 12, s)
  }
  assert.equal(KEYCHAIN_COPY.text, "miyagi couldn't save your sign-in. Allow Keychain access to stay signed in.")
  assert.equal(KEYCHAIN_COPY.retry, 'Try again')
})

/**
 * No own key (Michael, Nov 29): every model call goes through miyagi-cloud.
 *   - main: settings.ts wipes an old keys.bin at launch (unread, no prompt), has no settings:save / settings:test, and
 *     config.keys carries every provider name empty;
 *   - packaged engines are pinned MIYAGI_CLOUD_ONLY=1 (server/config.py ignores environment provider keys);
 *   - the renderer shows no key field, row or button anywhere.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { safeStorage } from './fakes/electron'
import * as le from '../src/main/localEngine'
import settingsFeature from '../src/main/features/settings'
import { OWN_KEY_FILES, removeFiles } from '../src/main/features/settings/erase'
import { emptyView, fullPayload, KEY_NAMES } from '../src/renderer/src/features/settings/keys'
import { PANELS } from '../src/renderer/src/features/settings/panels'
import { NAV4 } from '../src/renderer/src/features/settings/v4/PageNav'

/** A permissive fake MainContext: only what settings.ts touches is real. */
function boot(dir: string) {
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const sent: { type: string; payload: Record<string, string> }[] = []
  const opens: (() => void)[] = []
  const noop = (): undefined => undefined
  const win = { on: noop, setBounds: noop, isDestroyed: () => false, hide: noop, focus: noop, webContents: { on: noop } }
  const ctx = {
    app: { getPath: () => dir, getVersion: () => '0.0.0-test' },
    createWindow: () => win,
    overlay: { getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }) },
    overlayOptions: () => ({}),
    raise: noop,
    reportBounds: noop,
    islandSize: () => ({ w: 10, h: 10 }),
    yieldIsland: noop,
    broadcast: noop,
    handle: (c: string, fn: (...a: unknown[]) => unknown) => handlers.set(c, fn),
    engine: { onOpen: (fn: () => void) => opens.push(fn), onEvent: noop, send: (c: never) => sent.push(c) }
  }
  ;(settingsFeature as unknown as { setup: (c: unknown) => void }).setup(ctx)
  return { handlers, sent, connect: () => opens.forEach((f) => f()) }
}

describe('main: no own key', () => {
  test('first launch after the upgrade: keys.bin is deleted, unread and without a prompt; other files stay', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-nobyok-'))
    try {
      writeFileSync(join(dir, 'keys.bin'), safeStorage.encryptString(JSON.stringify({ anthropic: 'sk-ant-test-not-a-real-key-0000' })))
      writeFileSync(join(dir, 'keys.bin.tmp'), 'x')
      writeFileSync(join(dir, 'install.bin'), 'token stays')
      writeFileSync(join(dir, 'prefs.json'), '{}')
      const decrypt = safeStorage.decryptString
      let decrypted = 0
      safeStorage.decryptString = (b: Buffer) => (decrypted++, decrypt(b))
      try {
        boot(dir)
      } finally {
        safeStorage.decryptString = decrypt
      }
      assert.equal(existsSync(join(dir, 'keys.bin')), false)
      assert.equal(existsSync(join(dir, 'keys.bin.tmp')), false)
      assert.equal(existsSync(join(dir, 'install.bin')), true)
      assert.equal(existsSync(join(dir, 'prefs.json')), true)
      assert.equal(decrypted, 0, 'the old key is never read')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('no settings:save or settings:test; settings:get says no key is set', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-nobyok-'))
    try {
      const { handlers } = boot(dir)
      assert.equal(handlers.has('settings:save'), false)
      assert.equal(handlers.has('settings:test'), false)
      const view = (await handlers.get('settings:get')!()) as { keys: Record<string, { set: boolean }> }
      for (const k of KEY_NAMES) assert.equal(view.keys[k].set, false, k)
      assert.equal(existsSync(join(dir, 'keys.bin')), false, 'nothing writes keys.bin')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('config.keys on connect carries every provider name, empty (the install token is added by engine.ts)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-nobyok-'))
    try {
      const { sent, connect } = boot(dir)
      connect()
      assert.equal(sent.length, 1)
      assert.equal(sent[0].type, 'config.keys')
      assert.deepEqual(sent[0].payload, { anthropic: '', gemini: '', elevenlabs: '' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('settings:delete still removes the sign-in files and any leftover keys file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-nobyok-'))
    try {
      const { handlers, sent } = boot(dir)
      writeFileSync(join(dir, 'keys.bin'), 'x') // written after launch (an older build running at once)
      writeFileSync(join(dir, 'auth.bin'), 'x')
      const r = (await handlers.get('settings:delete')!()) as { ok: boolean; signIn?: boolean }
      assert.equal(r.ok, true)
      assert.deepEqual(sent.at(-1), { type: 'data.delete', payload: {} }, 'the engine part of Delete my data')
      assert.equal(r.signIn, true)
      assert.equal(existsSync(join(dir, 'keys.bin')), false)
      assert.equal(existsSync(join(dir, 'auth.bin')), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('keys.ts: the payload and the view are always empty', () => {
    assert.deepEqual(fullPayload(), { anthropic: '', gemini: '', elevenlabs: '' })
    for (const k of KEY_NAMES) assert.deepEqual(emptyView()[k], { set: false })
    assert.deepEqual([...OWN_KEY_FILES], ['keys.bin', 'keys.bin.tmp'])
    assert.equal(removeFiles(mkdtempSync(join(tmpdir(), 'miyagi-nobyok-')), OWN_KEY_FILES), true)
  })
})

describe('engine pin: packaged builds are cloud only', () => {
  test('packaged: MIYAGI_CLOUD_ONLY=1 whatever the environment says', () => {
    for (const e of [le.pythonEnv({ MIYAGI_CLOUD_ONLY: '0' }, '/h', '/p', 8787, true), le.launcherEnv({ MIYAGI_CLOUD_ONLY: '0' }, true), le.launcherEnv({ MIYAGI_CLOUD_URL: 'off' }, true)]) {
      assert.equal(e.MIYAGI_CLOUD_ONLY, '1')
    }
  })
  test('npm run dev: not pinned, so a dev engine can still use its .env key', () => {
    assert.equal(le.pythonEnv({}, '/h', '/p', 8787, false).MIYAGI_CLOUD_ONLY, undefined)
  })
})

describe('renderer: no key field anywhere', () => {
  test('Settings has no Your own key panel (sheet and page)', () => {
    assert.ok(!PANELS.some((p) => p.id === 'account'))
    assert.ok(!NAV4.flatMap((g) => g.items).some((i) => i.id === 'account'))
  })

  test('no own-key copy, key input or settings:save call in the renderer', () => {
    const root = join(__dirname, '../src/renderer/src')
    const files: string[] = []
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) files.push(p)
      }
    }
    walk(root)
    const banned = [/Use (your|my) own key/, /['"`>]Your own key/, /Bring your own (API )?key/i, /settings:save/, /settings:test/, /Add a key/, /console\.anthropic\.com/]
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      for (const re of banned) assert.ok(!re.test(text), `${f.slice(root.length)} matches ${re}`)
    }
  })
})

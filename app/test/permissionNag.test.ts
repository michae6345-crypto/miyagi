/**
 * Nov 28, the Screen Recording nag (Michael, notarized DMG): macOS kept asking "miyagi would like to record this
 * computer's screen" after he had allowed it, even with miyagi quit.
 *   - main/promptGate.ts: one prompt per kind per launch; never another request while this process reads "not granted"
 *   - main/permissions.ts: after that one prompt, a restart is offered ("Quit and reopen miyagi to finish"), not a prompt
 *   - main/localEngine.ts enginePins: the engine gets this app's pid, so it stops when the app is gone
 *     (server/screen/parent_watch.py; the engine side is tested in server/screen/tests/test_permission_nag.py)
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/permissionNag.test.ts
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createPromptGate, type PromptKind } from '../src/main/promptGate'

describe('promptGate: one request per kind per launch', () => {
  test('granted: no request at all', async () => {
    const asked: PromptKind[] = []
    const g = createPromptGate({ granted: () => true, request: (k) => void asked.push(k) })
    assert.equal(await g.ask('screen'), 'granted')
    assert.deepEqual(asked, [])
  })

  test('not granted: the first ask requests, every later ask does not, however many clicks', async () => {
    const asked: PromptKind[] = []
    const g = createPromptGate({ granted: () => false, request: (k) => void asked.push(k) })
    assert.equal(await g.ask('screen'), 'asked')
    for (let i = 0; i < 25; i++) assert.equal(await g.ask('screen'), 'waiting')
    assert.deepEqual(asked, ['screen'])
    assert.equal(g.asked('screen'), true)
    assert.equal(g.asked('accessibility'), false)
  })

  test('Accessibility is limited to one dialog per launch too (Nov 28 checkoff): the pane is the way back', async () => {
    const asked: PromptKind[] = []
    const g = createPromptGate({ granted: () => false, request: (k) => void asked.push(k) })
    assert.equal(await g.ask('screen'), 'asked')
    assert.equal(await g.ask('accessibility'), 'asked')
    assert.equal(await g.ask('screen'), 'waiting')
    for (let i = 0; i < 10; i++) assert.equal(await g.ask('accessibility'), 'waiting')
    assert.deepEqual(asked, ['screen', 'accessibility'])
  })

  test('a read that throws counts as not granted, a request that throws still counts as used', async () => {
    let calls = 0
    const g = createPromptGate({
      granted: () => {
        throw new Error('no read')
      },
      request: () => {
        calls++
        throw new Error('refused')
      }
    })
    assert.equal(await g.ask('screen'), 'asked')
    assert.equal(await g.ask('screen'), 'waiting')
    assert.equal(calls, 1)
  })

  test('granted after the one request (this process sees it after a restart): granted, still no new request', async () => {
    let on = false
    let calls = 0
    const g = createPromptGate({ granted: () => on, request: () => void calls++ })
    await g.ask('screen')
    on = true
    assert.equal(await g.ask('screen'), 'granted')
    assert.equal(calls, 1)
  })
})

describe('the engine knows its app (parent-death watch)', () => {
  test('macOS and Linux: MIYAGI_PARENT_PID is this app; Windows: not set', async () => {
    const le = await import('../src/main/localEngine')
    assert.equal(le.enginePins({}, true, 'darwin', 4242).MIYAGI_PARENT_PID, '4242')
    assert.equal(le.enginePins({}, false, 'darwin', 4242).MIYAGI_PARENT_PID, '4242')
    assert.equal(le.enginePins({}, true, 'win32', 4242).MIYAGI_PARENT_PID, undefined)
    // an inherited value never wins: it would watch some other process
    if (process.platform !== 'win32') {
      assert.equal(le.launcherEnv({ MIYAGI_PARENT_PID: '1' }, true).MIYAGI_PARENT_PID, String(process.pid))
      assert.equal(le.pythonEnv({ MIYAGI_PARENT_PID: '1' }, '/h', '/p', 8787, true).MIYAGI_PARENT_PID, String(process.pid))
    }
  })
})

describe('main/permissions.ts: after the one prompt, a restart, never another prompt', { skip: process.platform !== 'darwin' && 'macOS reads only' }, () => {
  test('asked this launch: the restart is offered only once the learner went to the switch, never while the dialog is up or after Deny', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as Record<string, unknown> & { BrowserWindow: Record<string, unknown> }
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    if (!electron.ipcMain) Object.defineProperty(electron, 'ipcMain', { value: { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => handlers.set(ch, fn) }, enumerable: true })
    if (!electron.BrowserWindow.fromWebContents) electron.BrowserWindow.fromWebContents = () => undefined
    const sp = electron.systemPreferences as Record<string, unknown>
    sp.getMediaAccessStatus = () => 'denied'
    sp.isTrustedAccessibilityClient = () => true
    const { setupPermissions } = await import('../src/main/permissions')
    const { mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    let asked = false
    const perms = setupPermissions({
      engineExternal: () => false,
      broadcast: () => undefined,
      trusted: () => true,
      probe: async () => undefined,
      asked: (k) => asked && k === 'screen',
      grantsFile: join(mkdtempSync(join(tmpdir(), 'miyagi-nag-')), 'perm-grants.json'),
      build: 'b1',
      place: 'applications'
    })
    assert.equal((await perms.readFull()).relaunch, undefined)
    asked = true
    // the one prompt went out: dialog up, or Deny pressed. Still the usual Allow row, no restart offer.
    assert.equal((await perms.readFull()).relaunch, undefined)
    // the System Settings pane opened (the fake shell opens nothing): now only a restart can show the grant
    assert.equal(await handlers.get('feat:permissions:open')!({ sender: { id: 1 } }, 'screen'), true)
    assert.deepEqual((await perms.readFull()).relaunch, ['screen'])
  })
})

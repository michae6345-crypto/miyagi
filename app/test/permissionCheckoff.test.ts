/**
 * Nov 28, permission checkoff (Michael, Eyuel): setup rows that never turned green after a grant, a Restart that should
 * not be needed, Accessibility dialogs on every click, and Screen Recording switched off mid-lesson going unseen.
 * Every transition, offline:
 *   not asked → asked → granted (seen by a fresh process: on, no restart; engine restart hook once) → row done
 *   asked, no fresh answer → restart offer (fallback)       denied → the way to System Settings
 *   on → switched off mid-lesson (the slow guard) → denied → back on → the hook again
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/permissionCheckoff.test.ts
 */
import './fakes/windowTut'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPromptGate, type PromptKind } from '../src/main/promptGate'
import { BACKOFF_AFTER, throttledProbe, type Fresh } from '../src/main/permissionProbe'
import { deriveRows, summarize, type RowInput } from '../src/renderer/src/features/onboarding/rowsDerive'
import { lessonWatching } from '../src/renderer/src/features/onboarding/lessonWatch'
import type { Permissions } from '../src/renderer/src/features/onboarding/store'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron') as Record<string, unknown> & { BrowserWindow: Record<string, unknown> }
const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
if (!electron.ipcMain) Object.defineProperty(electron, 'ipcMain', { value: { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => handlers.set(ch, fn) }, enumerable: true })
else {
  const im = electron.ipcMain as { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => void }
  const orig = im.handle.bind(im)
  im.handle = (ch, fn) => (handlers.set(ch, fn), orig(ch, fn))
}
if (!electron.BrowserWindow.fromWebContents) electron.BrowserWindow.fromWebContents = () => undefined

const grantsFile = (): string => join(mkdtempSync(join(tmpdir(), 'miyagi-checkoff-')), 'perm-grants.json')

describe('prompt gate: one dialog per kind per launch', () => {
  test('Accessibility asks once, then never again however many clicks', async () => {
    const asked: PromptKind[] = []
    const g = createPromptGate({ granted: () => false, request: (k) => void asked.push(k) })
    assert.equal(await g.ask('accessibility'), 'asked')
    for (let i = 0; i < 20; i++) assert.equal(await g.ask('accessibility'), 'waiting')
    assert.deepEqual(asked, ['accessibility'])
  })

  test('granted by a fresh process (this one still reads off): no request at all', async () => {
    const asked: PromptKind[] = []
    let freshOn = false
    const g = createPromptGate({ granted: (k) => k === 'screen' && freshOn, request: (k) => void asked.push(k) })
    freshOn = true
    assert.equal(await g.ask('screen'), 'granted')
    assert.deepEqual(asked, [])
  })
})

describe('throttledProbe.hurry and get(force)', () => {
  test('hurry drops the back-off so a grant shows within the base window', async () => {
    let t = 0
    let calls = 0
    const p = throttledProbe(async () => (calls++, { screen: 'denied' } as Fresh), 1000, () => t)
    for (let i = 0; i <= 2 * BACKOFF_AFTER; i++) {
      await p.get()
      t += 1000
    }
    const before = calls
    t += 1000
    await p.get()
    assert.equal(calls, before, 'backed off to 30 s')
    p.hurry()
    await p.get()
    assert.equal(calls, before + 1, 'hurry: probes again at the base rate')
    await p.get(true)
    assert.equal(calls, before + 2, 'force: probes now')
  })
})

describe('main/permissions.ts transitions', { skip: process.platform !== 'darwin' && 'macOS reads only' }, () => {
  const sp = electron.systemPreferences as Record<string, unknown>

  test('not asked → granted in System Settings: on with no restart, engine hook once, prompt gate sees it', async () => {
    let mainScreen = 'not-determined'
    sp.getMediaAccessStatus = () => mainScreen
    sp.isTrustedAccessibilityClient = () => true
    const { setupPermissions, latestPermissions } = await import('../src/main/permissions')
    let fresh: Fresh | undefined = { screen: 'denied', accessibility: 'granted' }
    const hooks: string[] = []
    const perms = setupPermissions({ engineExternal: () => false, broadcast: () => undefined, trusted: () => true, probe: async () => fresh, onFreshGrant: (k) => void hooks.push(k), grantsFile: grantsFile(), build: 'b1', place: 'applications' })
    const sender = { id: 101, once: () => undefined }
    await handlers.get('feat:permissions:watch')!({ sender }, true)
    let p = await perms.refresh()
    assert.equal(p.screen, 'not-determined')
    assert.equal(hooks.length, 0)
    // The switch: main still reads off (cached), a fresh process reads on.
    mainScreen = 'denied'
    fresh = { screen: 'granted', accessibility: 'granted' }
    await handlers.get('feat:permissions:open')!({ sender }, 'screen') // hurry
    await new Promise((r) => setTimeout(r, 1050))
    p = await perms.refresh()
    assert.equal(p.screen, 'granted')
    assert.deepEqual(p.stale, ['screen'])
    assert.equal(p.relaunch, undefined)
    assert.deepEqual(hooks, ['screen'])
    assert.equal(latestPermissions()?.screen, 'granted', 'the prompt gate reads this: never a capture for a stale no')
    // Later reads: still on, no second hook, rows done.
    p = await perms.refresh()
    assert.deepEqual(hooks, ['screen'])
    const rows = deriveRows({ perms: p as unknown as Permissions, asked: { screen: 1 }, connected: true, os: 'mac' } as RowInput)
    assert.equal(rows.find((r) => r.id === 'screen')!.state, 'passed')
    await handlers.get('feat:permissions:watch')!({ sender }, false)
  })

  test('granted during setup (one engine restart), then off and on mid-lesson: still one restart this launch', async () => {
    sp.getMediaAccessStatus = () => 'denied' // main's cache from launch never changes
    sp.isTrustedAccessibilityClient = () => true
    const { setupPermissions, GUARD_MS } = await import('../src/main/permissions')
    let fresh: Fresh = { screen: 'denied', accessibility: 'granted' }
    const hooks: string[] = []
    const realNow = Date.now
    let t = realNow()
    Date.now = () => t
    try {
      const perms = setupPermissions({ engineExternal: () => false, broadcast: () => undefined, trusted: () => true, probe: async () => fresh, onFreshGrant: (k) => void hooks.push(k), grantsFile: grantsFile(), build: 'b1', place: 'applications', packaged: true })
      const sender = { id: 104, once: () => undefined }
      await handlers.get('feat:permissions:watch')!({ sender }, true)
      await perms.refresh()
      fresh = { screen: 'granted', accessibility: 'granted' }
      t += 1100
      assert.equal((await perms.refresh()).screen, 'granted')
      assert.deepEqual(hooks, ['screen'])
      fresh = { screen: 'denied', accessibility: 'granted' }
      t += GUARD_MS
      assert.equal((await perms.refresh()).screen, 'denied')
      fresh = { screen: 'granted', accessibility: 'granted' }
      t += 1100
      assert.equal((await perms.refresh()).screen, 'granted')
      assert.deepEqual(hooks, ['screen'], 'the engine already has the grant: a second restart would end the lesson')
      await handlers.get('feat:permissions:watch')!({ sender }, false)
    } finally {
      Date.now = realNow
    }
  })

  test('on → switched off mid-lesson: the slow guard sees it; back on → on again, and NO engine restart (it would end the lesson)', async () => {
    sp.getMediaAccessStatus = () => 'granted' // main's cached answer never changes
    sp.isTrustedAccessibilityClient = () => true
    const { setupPermissions, GUARD_MS } = await import('../src/main/permissions')
    let fresh: Fresh = { screen: 'granted', accessibility: 'granted' }
    const hooks: string[] = []
    let probes = 0
    const realNow = Date.now
    let t = realNow()
    Date.now = () => t
    try {
      const perms = setupPermissions({ engineExternal: () => false, broadcast: () => undefined, trusted: () => true, probe: async () => (probes++, fresh), onFreshGrant: (k) => void hooks.push(k), grantsFile: grantsFile(), build: 'b1', place: 'applications', packaged: true })
      const sender = { id: 102, once: () => undefined }
      await handlers.get('feat:permissions:watch')!({ sender }, true)
      await perms.refresh()
      const first = probes
      // Before GUARD_MS: no fresh read while everything is on.
      t += GUARD_MS - 1000
      await perms.refresh()
      assert.equal(probes, first)
      t += 1000
      assert.equal((await perms.refresh()).screen, 'granted')
      assert.equal(probes, first + 1, 'the guard read')
      assert.deepEqual(hooks, [], 'on since launch: no engine restart')
      // Switched off in System Settings mid-lesson.
      fresh = { screen: 'denied', accessibility: 'granted' }
      t += GUARD_MS
      assert.equal((await perms.refresh()).screen, 'denied')
      // A read with no new fresh answer stays off (no flip back to main's cached "granted").
      assert.equal((await perms.refresh()).screen, 'denied')
      // Back on.
      fresh = { screen: 'granted', accessibility: 'granted' }
      t += 1100
      assert.equal((await perms.refresh()).screen, 'granted')
      assert.deepEqual(hooks, [], 'main and the engine still read on: a restart would only lose the lesson')
      await handlers.get('feat:permissions:watch')!({ sender }, false)
    } finally {
      Date.now = realNow
    }
  })

  for (const packaged of [true, false])
    test(`on at launch, off at the first guard read: ${packaged ? 'packaged → off (a revocation)' : 'dev copy → stays on (its helper answers for Terminal)'}`, async () => {
      sp.getMediaAccessStatus = () => 'granted'
      sp.isTrustedAccessibilityClient = () => true
      const { setupPermissions, GUARD_MS } = await import('../src/main/permissions')
      const realNow = Date.now
      let t = realNow()
      Date.now = () => t
      try {
        const perms = setupPermissions({ engineExternal: () => false, broadcast: () => undefined, trusted: () => true, probe: async () => ({ screen: 'denied', accessibility: 'granted' }), grantsFile: grantsFile(), build: 'b1', place: 'applications', packaged })
        const sender = { id: 103, once: () => undefined }
        await handlers.get('feat:permissions:watch')!({ sender }, true)
        await perms.refresh() // the watch's own read, before any guard read
        t += GUARD_MS
        assert.equal((await perms.refresh()).screen, packaged ? 'denied' : 'granted')
        await handlers.get('feat:permissions:watch')!({ sender }, false)
      } finally {
        Date.now = realNow
      }
    })
})

describe('setup rows: every state has a next step, none needs a restart by default', () => {
  const base = (perms: Partial<Permissions>, asked: Record<string, number> = {}): ReturnType<typeof deriveRows> =>
    deriveRows({ perms: { screen: 'denied', accessibility: 'denied', automation: 'unknown', external: false, at: 0, ...perms } as Permissions, asked, connected: true, os: 'mac' } as RowInput)
  const row = (rows: ReturnType<typeof deriveRows>, id: string): ReturnType<typeof deriveRows>[number] => rows.find((r) => r.id === id)!

  test('not asked: Allow (screen), Open System Settings (accessibility)', () => {
    const rows = base({})
    assert.equal(row(rows, 'screen').action?.id, 'allow-screen')
    assert.equal(row(rows, 'accessibility').action?.id, 'open-accessibility')
  })

  test('asked and still off: Watching, the pane is the way back (never Restart by default)', () => {
    const rows = base({}, { screen: 1, accessibility: 1 })
    assert.equal(row(rows, 'screen').state, 'watching')
    assert.equal(row(rows, 'screen').action?.id, 'open-screen-pane')
    assert.equal(row(rows, 'screen').restart, undefined)
    assert.equal(row(rows, 'accessibility').action?.id, 'open-accessibility')
  })

  test('on: both rows passed, all set', () => {
    const rows = base({ screen: 'granted', accessibility: 'granted' })
    assert.equal(row(rows, 'screen').state, 'passed')
    assert.equal(row(rows, 'accessibility').state, 'passed')
    assert.ok(summarize(rows.filter((r) => r.id !== 'engine')).allOk)
  })

  test('main offers a restart (no fresh answer): Restart miyagi', () => {
    const rows = base({ relaunch: ['screen'] }, { screen: 1 })
    assert.equal(row(rows, 'screen').action?.id, 'relaunch')
    assert.equal(row(rows, 'screen').restart, true)
  })

  test('every Watching or Not yet line stays at 12 words or fewer', () => {
    for (const rows of [base({}), base({}, { screen: 1, accessibility: 1 })])
      for (const r of rows) assert.ok(r.detail.split(/\s+/).length <= 12, r.detail)
  })
})

describe('the overlay watches permissions during a lesson', () => {
  test('lessonWatching: only with a lesson and a step', () => {
    assert.equal(lessonWatching({}), false)
    assert.equal(lessonWatching({ lesson: { id: 'nn' } }), false)
    assert.equal(lessonWatching({ lesson: { id: 'nn' }, stepId: 's1' }), true)
  })
})

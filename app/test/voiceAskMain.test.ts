/**
 * Talk to bon in main (main/features/ptt.ts), offline: Electron and the helper process are fakes, nothing is spawned.
 *
 *   With push to talk off for launch (PTT_ENABLED false), the helper runs ONLY after the learner's opt-in
 *   (ptt:voice-ask true, kept in voice-ask.json); it is parked (quit, stdin closed, no respawn) when the opt-in goes off,
 *   resumed when it comes back, and started at launch when the file says on. Mic levels reach the windows only when
 *   asked for and only for the hold in flight. No paid ask.warm while the listener runs by the opt-in alone.
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/voiceAskMain.test.ts
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

const E = require('electron') as typeof import('./fakes/electron') & { ipcMain?: unknown }
// The shared electron fake has no ipcMain (permissionsRefresh.test.ts and engineIsolation.test.ts add their own the same
// way, only when it is missing): features/ptt.ts registers its capture handlers on it.
if (!E.ipcMain) Object.defineProperty(E, 'ipcMain', { value: { handle: () => undefined }, enumerable: true })
const { PTT_ENABLED } = require('../src/common/flags') as typeof import('../src/common/flags')
const F = require('../src/main/features/ptt') as typeof import('../src/main/features/ptt')
const O = require('../src/main/overlayHide') as typeof import('../src/main/overlayHide')

let userData = mkdtempSync(join(tmpdir(), 'voice-ask-main-'))
Object.assign(E.app, {
  getPath: () => userData,
  getAppPath: () => userData,
  requestSingleInstanceLock: () => true,
  hasSingleInstanceLock: () => true
})

type Child = EventEmitter & { stdout: EventEmitter & { setEncoding(): void }; stderr: EventEmitter; stdin: EventEmitter & { writable: boolean; write(l: string): void; end(): void; ended: boolean }; pid: number; killed: boolean; exitCode: number | null; kill(): void; lines: string[] }
const spawned: Child[] = []
function fakeChild(): Child {
  const c = new EventEmitter() as Child
  c.lines = []
  c.stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  c.stderr = new EventEmitter()
  c.stdin = Object.assign(new EventEmitter(), {
    writable: true,
    ended: false,
    write: (l: string) => void c.lines.push(l),
    end: () => {
      c.stdin.ended = true
    }
  })
  c.pid = 4242
  c.killed = false
  c.exitCode = null
  c.kill = () => {
    c.killed = true
  }
  return c
}
F.pttDeps.platform = () => 'darwin'
F.pttDeps.exists = () => true
F.pttDeps.spawn = (() => {
  const c = fakeChild()
  spawned.push(c)
  return c as never
}) as never

function rig() {
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const broadcasts: Array<[string, unknown]> = []
  const engineSent: Array<{ type: string }> = []
  const ctx = {
    platform: { os: 'mac' },
    handle: (ch: string, fn: (...a: unknown[]) => unknown) => {
      assert.ok(!handlers.has(ch), `${ch} registered twice`)
      handlers.set(ch, fn)
    },
    broadcast: (ch: string, p?: unknown) => void broadcasts.push([ch, p]),
    engine: { onEvent: () => undefined, connected: true, can: () => true, send: (m: { type: string }) => void engineSent.push(m) },
    overlay: { isDestroyed: () => false, webContents: {} }
  }
  F.default.setup(ctx as never)
  return { handlers, broadcasts, engineSent }
}
const say = (c: Child, o: object): void => void c.stdout.emit('data', `${JSON.stringify(o)}\n`)
const configs = (c: Child): Array<Record<string, unknown>> => c.lines.map((l) => JSON.parse(l)).filter((o) => o.cmd === 'config')
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('main: the Talk to bon opt-in runs the listener (PTT_ENABLED false)', () => {
  test('this build has push to talk off for launch', () => {
    assert.equal(PTT_ENABLED, false)
  })

  test('never opted in: no helper, only the opt-in handlers; on: it starts; off: parked; on again: resumed', async () => {
    const before = spawned.length
    const r = rig()
    assert.equal(spawned.length, before, 'nothing spawned at launch')
    assert.ok(r.handlers.has('ptt:voice-ask') && r.handlers.has('ptt:voice-ask-get'))
    assert.ok(!r.handlers.has('ptt:get'), 'the listener is not set up at all')
    assert.equal(await r.handlers.get('ptt:voice-ask-get')!(), false)

    assert.equal(await r.handlers.get('ptt:voice-ask')!(true), true)
    assert.equal(JSON.parse(readFileSync(join(userData, 'voice-ask.json'), 'utf8')).on, true)
    assert.equal(spawned.length, before + 1)
    const c = spawned[spawned.length - 1]
    assert.ok(r.handlers.has('ptt:get') && r.handlers.has('ptt:levels'))
    assert.deepEqual(r.broadcasts.find(([ch]) => ch === 'ptt:voice-ask'), ['ptt:voice-ask', true])
    const cfg = configs(c).pop()!
    assert.equal(cfg.enabled, true, 'the chord is listened for')
    assert.equal(cfg.levels, false, 'no levels until asked')

    // levels: asked for, then only the hold in flight's reach the windows
    await r.handlers.get('ptt:levels')!(true)
    assert.equal(configs(c).pop()!.levels, true)
    say(c, { type: 'ready', stt: 'speechanalyzer', locale: 'en-US', chord: 'control+option' })
    say(c, { type: 'ptt', state: 'down', id: 'h1' })
    say(c, { type: 'listening', id: 'h1' })
    say(c, { type: 'level', id: 'h1', v: 0.6 })
    say(c, { type: 'level', id: 'old', v: 0.9 })
    assert.deepEqual(r.broadcasts.filter(([ch]) => ch === 'ptt:level'), [['ptt:level', { id: 'h1', v: 0.6 }]])
    assert.ok(!r.engineSent.some((m) => m.type === 'ask.warm'), 'no paid warm-up for an opt-in listener')
    // ⌃⌥M (overlay-hide's global key) during a hold: the hold is cancelled in main (the tap may not see a hot key)
    const n0 = c.lines.length
    O.setOverlaysHidden(true)
    assert.ok(c.lines.slice(n0).some((l) => JSON.parse(l).cmd === 'cancel'))
    O.setOverlaysHidden(false)
    // a hold already released (sending): overlay-hide (menu bar, lesson end ...) never throws the question away
    say(c, { type: 'ptt', state: 'down', id: 'h2' })
    say(c, { type: 'listening', id: 'h2' })
    say(c, { type: 'ptt', state: 'up', id: 'h2' })
    const n1 = c.lines.length
    O.setOverlaysHidden(true)
    assert.ok(!c.lines.slice(n1).some((l) => JSON.parse(l).cmd === 'cancel'))
    O.setOverlaysHidden(false)
    assert.equal(configs(c).pop()!.warmCapture, false, 'no screen capture warm-up on ⌃⌥ while circle cannot run')

    // the dashboard's Talk to bon button: a hold with no keys, through the helper's hold command
    assert.equal(await r.handlers.get('ptt:talk')!(true), true)
    assert.deepEqual(JSON.parse(c.lines[c.lines.length - 1]), { cmd: 'hold', down: true })
    assert.equal(await r.handlers.get('ptt:talk')!(false), true)
    assert.deepEqual(JSON.parse(c.lines[c.lines.length - 1]), { cmd: 'hold', down: false })

    // off: parked, no respawn after it exits
    assert.equal(await r.handlers.get('ptt:voice-ask')!(false), false)
    assert.ok(c.lines.some((l) => JSON.parse(l).cmd === 'quit'))
    assert.equal(c.stdin.ended, true)
    c.exitCode = 0
    c.emit('exit', 0, null)
    await wait(1700)
    assert.equal(spawned.length, before + 1, 'no respawn while parked')
    assert.equal(JSON.parse(readFileSync(join(userData, 'voice-ask.json'), 'utf8')).on, false)
    const state = (await r.handlers.get('ptt:get')!()) as { phase: string; available: boolean }
    assert.equal(state.phase, 'idle')
    assert.equal(state.available, false, 'windows wait for the next ready before asking for a permission')

    assert.equal(await r.handlers.get('ptt:talk')!(true), false, 'no button holds while Talk to bon is off')

    // on again: the same listener resumes (no second set of handlers)
    await r.handlers.get('ptt:voice-ask')!(true)
    assert.equal(spawned.length, before + 2)
  })

  test('opted in at launch (voice-ask.json on): the listener starts with setup; a broken file is off', () => {
    userData = mkdtempSync(join(tmpdir(), 'voice-ask-main-'))
    writeFileSync(join(userData, 'voice-ask.json'), '{"on": true}')
    const before = spawned.length
    rig()
    assert.equal(spawned.length, before + 1)
    userData = mkdtempSync(join(tmpdir(), 'voice-ask-main-'))
    writeFileSync(join(userData, 'voice-ask.json'), '{"on": "yes"')
    rig()
    assert.equal(spawned.length, before + 1, 'a broken file never turns the mic on')
  })

  test('not a Mac: nothing at all', () => {
    F.pttDeps.platform = () => 'linux'
    const r = rig()
    F.pttDeps.platform = () => 'darwin'
    assert.equal(r.handlers.size, 0)
  })
})

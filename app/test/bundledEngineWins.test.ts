/**
 * MIC-187: a Mac that has both the old one-liner install (~/miyagi/engine/bin/miyagi-engine, no BUNDLED marker) and
 * an app that carries its own engine. The packaged app starts its bundled engine; `npm run dev` keeps the old order;
 * with no usable bundled Python the one-liner's launcher still runs. The old install is never deleted.
 * No engine is started: spawn is a fake, and the port is one nothing listens on.
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before, beforeEach, describe, test } from 'node:test'

// Same fake electron extras as engineIsolation.test.ts (localEngine.ts needs ipcMain, clipboard, a few app methods).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron') as Record<string, unknown> & { app: Record<string, unknown> }
if (!electron.ipcMain) Object.defineProperty(electron, 'ipcMain', { value: { handle: () => undefined }, enumerable: true })
if (!electron.clipboard) Object.defineProperty(electron, 'clipboard', { value: { writeText: () => undefined }, enumerable: true })
const fakeApp = electron.app
const sandbox = mkdtempSync(join(tmpdir(), 'miyagi-bundled-wins-'))
const paths = new Map<string, string>([
  ['appData', join(sandbox, 'Application Support')],
  ['userData', join(sandbox, 'Application Support', 'miyagi')]
])
Object.assign(fakeApp, {
  getVersion: () => '0.0.0-test',
  getName: () => 'miyagi',
  setName: () => undefined,
  getPath: (k: string) => {
    const p = paths.get(k)
    if (!p) throw new Error(`no fake path for ${k}`)
    return p
  },
  setPath: (k: string, v: string) => void paths.set(k, v),
  runningUnderARM64Translation: false
})

// eslint-disable-next-line @typescript-eslint/no-require-imports
const le = require('../src/main/localEngine') as typeof import('../src/main/localEngine')

after(() => rmSync(sandbox, { recursive: true, force: true }))

describe('pickEngineRuntime', () => {
  const pick = le.pickEngineRuntime
  test('packaged, both present: the bundled engine wins and the user install is noted', () => {
    assert.deepEqual(pick({ win: false, packaged: true, pythonBundled: true, userInstall: true }), { use: 'bundled', ignoredUserInstall: true })
  })
  test('dev run, both present: the user install, as before', () => {
    assert.deepEqual(pick({ win: false, packaged: false, pythonBundled: true, userInstall: true }), { use: 'user', ignoredUserInstall: false })
  })
  test('packaged, bundled Python missing or unusable: falls back to the user install', () => {
    assert.deepEqual(pick({ win: false, packaged: true, pythonBundled: false, userInstall: true }), { use: 'user', ignoredUserInstall: false })
  })
  test('no user install: bundled when it can run, else the launcher path', () => {
    assert.deepEqual(pick({ win: false, packaged: true, pythonBundled: true, userInstall: false }), { use: 'bundled', ignoredUserInstall: false })
    assert.deepEqual(pick({ win: false, packaged: false, pythonBundled: true, userInstall: false }), { use: 'bundled', ignoredUserInstall: false })
    assert.deepEqual(pick({ win: false, packaged: true, pythonBundled: false, userInstall: false }), { use: 'launcher', ignoredUserInstall: false })
  })
  test('Windows never uses a launcher', () => {
    assert.deepEqual(pick({ win: true, packaged: false, pythonBundled: true, userInstall: true }), { use: 'bundled', ignoredUserInstall: false })
  })
})

type FakeEngine = { setToken: () => void; onStatus: (fn: (up: boolean) => void) => void; reconnect: () => void; holdFailures: (on: boolean) => void; connected: boolean }
const fakeEngine = (): FakeEngine => ({ setToken: () => undefined, onStatus: () => undefined, reconnect: () => undefined, holdFailures: () => undefined, connected: false })

async function until(cond: () => boolean, ms = 4000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.fail('timed out waiting')
}

async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as { port: number }).port
  await new Promise<void>((r) => s.close(() => r()))
  return port
}

/** A Resources/engine like bundle-engine.mjs writes: source, a runnable (fake) Python, PYTHON.json, VERSION. */
function fakeBundle(dir: string, { python = true }: { python?: boolean } = {}): string {
  mkdirSync(join(dir, 'src', 'server'), { recursive: true })
  writeFileSync(join(dir, 'src', 'server', 'pyproject.toml'), '[project]\nname = "server"\n')
  writeFileSync(join(dir, 'src', 'server', 'NEW_ENGINE'), 'bundled\n')
  writeFileSync(join(dir, 'VERSION'), 'abc1234\n')
  if (python) {
    mkdirSync(join(dir, 'python', 'bin'), { recursive: true })
    writeFileSync(join(dir, 'python', 'bin', 'python3'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(dir, 'python', 'bin', 'python3'), 0o755)
    writeFileSync(join(dir, 'PYTHON.json'), JSON.stringify({ arch: 'universal2', precompiled: true }))
  }
  return dir
}

/** The old curl one-liner's layout: bin/miyagi-engine, venv/, src/ (no BUNDLED marker). */
function oneLinerInstall(home: string): void {
  mkdirSync(join(home, 'bin'), { recursive: true })
  writeFileSync(join(home, 'bin', 'miyagi-engine'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(home, 'bin', 'miyagi-engine'), 0o755)
  mkdirSync(join(home, 'venv', 'bin'), { recursive: true })
  writeFileSync(join(home, 'venv', 'bin', 'python'), '')
  mkdirSync(join(home, 'src', 'server'), { recursive: true })
  writeFileSync(join(home, 'src', 'server', 'pyproject.toml'), '[project]\nname = "server"\n')
  mkdirSync(join(home, 'src', 'demo', 'cache'), { recursive: true })
  writeFileSync(join(home, 'src', 'demo', 'cache', 'lesson.json'), '{}')
}

describe('a Mac with both the one-liner install and an app with its own engine', () => {
  let home = ''
  let resources = ''
  let port = 0
  let stop: () => void = () => undefined
  const saved: Record<string, string | undefined> = {}
  const envKeys = ['MIYAGI_HOME', 'MIYAGI_ENGINE', 'MIYAGI_AUTOSTART', 'MIYAGI_BUNDLE_DIR', 'DEMO', 'MIYAGI_CLOUD_URL', 'MIYAGI_STATE_DIR']
  const savedResources = (process as { resourcesPath?: string }).resourcesPath

  before(() => {
    for (const k of envKeys) saved[k] = process.env[k]
  })
  beforeEach(async () => {
    port = await freePort()
    home = mkdtempSync(join(sandbox, 'home-'))
    resources = mkdtempSync(join(sandbox, 'resources-'))
    for (const k of envKeys) delete process.env[k]
    process.env.MIYAGI_HOME = home
    ;(process as { resourcesPath?: string }).resourcesPath = resources
    oneLinerInstall(home)
  })
  afterEach(() => {
    stop()
    stop = () => undefined
    fakeApp.isPackaged = false
    ;(process as { resourcesPath?: string }).resourcesPath = savedResources
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  const boot = (): { spawned: Array<{ cmd: string; cwd?: string }>; states: Array<Record<string, unknown>> } => {
    const spawned: Array<{ cmd: string; cwd?: string }> = []
    const states: Array<Record<string, unknown>> = []
    const setup = le.setupLocalEngine as unknown as (...a: unknown[]) => () => void
    stop = setup(fakeEngine(), `ws://127.0.0.1:${port}`, (ch: string, p: unknown) => void (ch === 'engine-local' && states.push(p as Record<string, unknown>)), () => true, {
      platform: 'darwin',
      holder: async () => 'nobody',
      kill: () => undefined,
      alive: () => false,
      quitGraceMs: 50,
      quitConfirmMs: 50,
      pollMs: 60_000,
      spawn: (cmd: string, _args: string[], opts: { cwd?: string }) => {
        spawned.push({ cmd, cwd: opts.cwd })
        return Object.assign(new EventEmitter(), { pid: 99998, killed: true })
      }
    })
    return { spawned, states }
  }
  const log = (): string => readFileSync(join(home, 'logs', 'engine.log'), 'utf8')
  const ignoredLine = /not using the engine installed with the one-liner/g

  test('packaged: the bundled engine wins, the old install stays, engine.log says so once', async () => {
    fakeApp.isPackaged = true
    const bundle = fakeBundle(join(resources, 'engine'))
    const { spawned, states } = boot()
    await until(() => spawned.length > 0)
    assert.equal(spawned[0].cmd, join(bundle, 'python', 'bin', 'python3'))
    assert.equal(spawned[0].cwd, join(home, 'src'))
    assert.equal(states.at(-1)?.runtime, 'bundled')
    // The app's source is in src, the learner's cached lessons kept; launcher and venv untouched.
    assert.ok(existsSync(join(home, 'src', 'server', 'NEW_ENGINE')))
    assert.ok(existsSync(join(home, 'src', 'demo', 'cache', 'lesson.json')))
    assert.ok(existsSync(join(home, 'bin', 'miyagi-engine')))
    assert.ok(existsSync(join(home, 'venv', 'bin', 'python')))
    assert.equal(readFileSync(join(home, 'BUNDLED'), 'utf8').trim(), 'abc1234')
    assert.equal(log().match(ignoredLine)?.length, 1)

    // The next launch: still bundled, and no second note.
    stop()
    stop = () => undefined
    const again = boot()
    await until(() => again.spawned.length > 0)
    assert.equal(again.spawned[0].cmd, join(bundle, 'python', 'bin', 'python3'))
    assert.equal(log().match(ignoredLine)?.length, 1)
  })

  test('packaged, bundled Python missing: falls back to the one-liner launcher', async () => {
    fakeApp.isPackaged = true
    fakeBundle(join(resources, 'engine'), { python: false })
    const { spawned, states } = boot()
    await until(() => spawned.length > 0)
    assert.equal(spawned[0].cmd, join(home, 'bin', 'miyagi-engine'))
    assert.equal(states.at(-1)?.runtime, 'launcher')
    assert.ok(!existsSync(join(home, 'BUNDLED')))
    assert.ok(!existsSync(join(home, 'src', 'server', 'NEW_ENGINE')), 'the user install is left exactly as it was')
  })

  test('npm run dev (MIYAGI_AUTOSTART=1, MIYAGI_BUNDLE_DIR set): unchanged, the one-liner launcher', async () => {
    fakeApp.isPackaged = false
    process.env.MIYAGI_AUTOSTART = '1'
    process.env.MIYAGI_BUNDLE_DIR = fakeBundle(mkdtempSync(join(sandbox, 'dev-bundle-')))
    const { spawned } = boot()
    await until(() => spawned.length > 0)
    assert.equal(spawned[0].cmd, join(home, 'bin', 'miyagi-engine'))
    assert.ok(!existsSync(join(home, 'BUNDLED')))
  })

  test('engine mode dev (MIYAGI_ENGINE=dev) still starts nothing, packaged or not', async () => {
    fakeApp.isPackaged = true
    fakeBundle(join(resources, 'engine'))
    process.env.MIYAGI_ENGINE = 'dev'
    const { spawned, states } = boot()
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(spawned.length, 0)
    assert.equal(states.at(-1)?.state, 'external')
  })
})

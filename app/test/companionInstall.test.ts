/**
 * MIC-145: the VS Code companion installs in one click. Offline: the CLI call, the file system and the broadcast are
 * stubs (no VS Code, no network). Covers the shared install (features/companionInstall.ts), the setup row's states
 * (onboarding/rowsDerive.ts) and which CLI is ever called (features/vscodeCli.ts).
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/companionInstall.test.ts
 */
import './fakes/windowTut'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COMPANION_EXTENSIONS, createCompanionInstaller, findBundledVsix, installCompanionExtensions, readCompanionManifest, type Fs } from '../src/main/features/companionInstall'
import { findCodeCli, type CodeCli } from '../src/main/features/vscodeCli'
import { autoUpdateCompanion } from '../src/main/localEngine'
import { deriveRows, type RowInput } from '../src/renderer/src/features/onboarding/rowsDerive'
import { canSkip } from '../src/renderer/src/features/onboarding/steps'
import type { HealthItem } from '../../shared/contracts/events'

const DIR = '/Applications/miyagi.app/Contents/Resources/vscode'
const VSIX = `${DIR}/miyagi.companion-0.0.9.vsix`
const fs = (files: Record<string, string>): Fs => ({
  exists: (p) => p in files || Object.keys(files).some((f) => f.startsWith(p + '/')),
  readFile: (p) => {
    if (!(p in files)) throw new Error('ENOENT')
    return files[p]
  },
  readdir: (p) => Object.keys(files).filter((f) => f.startsWith(p + '/')).map((f) => f.slice(p.length + 1))
})
const MANIFEST = JSON.stringify({ id: 'miyagi.companion', version: '0.0.9', file: 'miyagi.companion-0.0.9.vsix' })
const CLI: CodeCli = { file: '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code', prefix: [], extraEnv: {} }

function installer(o: { cli?: CodeCli; vsix?: string; ok?: (args: string[]) => boolean }) {
  const calls: string[][] = []
  const sent: string[] = []
  const go = createCompanionInstaller({
    findCli: () => o.cli,
    findVsix: () => o.vsix,
    run: async (_cli, args) => {
      calls.push(args)
      return (o.ok ?? (() => true))(args)
    },
    broadcast: (s) => sent.push(s)
  })
  return { go, calls, sent }
}

test('no .vsix in this build: no-vsix, nothing run, nothing broadcast', async () => {
  const t = installer({ cli: CLI })
  assert.deepEqual(await t.go(), { ok: false, reason: 'no-vsix' })
  assert.deepEqual(t.calls, [])
  assert.deepEqual(t.sent, [])
  assert.equal(findBundledVsix(DIR, fs({})), undefined, 'a folder that is not there')
})

test('no VS Code on this Mac: no-vscode, nothing run', async () => {
  const t = installer({ vsix: VSIX })
  assert.deepEqual(await t.go(), { ok: false, reason: 'no-vscode' })
  assert.deepEqual(t.calls, [])
})

test('a good install broadcasts installing then done, and runs only the companion and the two Microsoft extensions', async () => {
  const t = installer({ cli: CLI, vsix: VSIX })
  assert.deepEqual(await t.go(), { ok: true })
  assert.deepEqual(t.sent, ['installing', 'done'])
  assert.deepEqual(t.calls, [['--install-extension', VSIX, '--force'], ['--install-extension', 'ms-python.python'], ['--install-extension', 'ms-toolsai.jupyter']])
  assert.deepEqual([...COMPANION_EXTENSIONS], ['ms-python.python', 'ms-toolsai.jupyter'])
})

test('a failed companion install broadcasts failed, skips the extensions, and a retry runs again', async () => {
  let fail = true
  const t = installer({ cli: CLI, vsix: VSIX, ok: () => !fail })
  assert.deepEqual(await t.go(), { ok: false, reason: 'failed' })
  assert.deepEqual(t.sent, ['installing', 'failed'])
  assert.equal(t.calls.length, 1)
  fail = false
  assert.deepEqual(await t.go(), { ok: true })
  assert.deepEqual(t.sent.slice(2), ['installing', 'done'])
})

test('a CLI that throws still ends in failed (the row never waits on an install that is over)', async () => {
  const sent: string[] = []
  const go = createCompanionInstaller({ findCli: () => CLI, findVsix: () => VSIX, run: () => Promise.reject(new Error('boom')), broadcast: (s) => sent.push(s) })
  assert.deepEqual(await go(), { ok: false, reason: 'failed' })
  assert.deepEqual(sent, ['installing', 'failed'])
})

test('MIC-172: a failed install opens VS Code, waits, and tries once more', async () => {
  let tries = 0
  const sent: string[] = []
  const opened: number[] = []
  const waits: number[] = []
  const go = createCompanionInstaller({
    findCli: () => CLI,
    findVsix: () => VSIX,
    // The .vsix step fails until VS Code has been opened (Luke's Mac, Dec 16).
    run: async (_cli, args) => (args[1] === VSIX ? (tries++, opened.length > 0) : true),
    broadcast: (s) => sent.push(s),
    openEditor: async () => (opened.push(1), true),
    settleMs: 7,
    wait: async (ms) => void waits.push(ms)
  })
  assert.deepEqual(await go(), { ok: true })
  assert.equal(tries, 2)
  assert.deepEqual(opened, [1])
  assert.deepEqual(waits, [7])
  assert.deepEqual(sent, ['installing', 'done'], 'one installing, one done: the retry is invisible')
})

test('MIC-172: VS Code would not open, or the retry fails too: failed, and only one retry', async () => {
  for (const opens of [false, true]) {
    let tries = 0
    const sent: string[] = []
    const go = createCompanionInstaller({
      findCli: () => CLI,
      findVsix: () => VSIX,
      run: async () => (tries++, false),
      broadcast: (s) => sent.push(s),
      openEditor: async () => opens,
      wait: async () => undefined
    })
    assert.deepEqual(await go(), { ok: false, reason: 'failed' })
    assert.equal(tries, opens ? 2 : 1)
    assert.deepEqual(sent, ['installing', 'failed'])
  }
})

test('a second click while installing joins the first: one install', async () => {
  const t = installer({ cli: CLI, vsix: VSIX })
  const [a, b] = [t.go(), t.go()]
  assert.equal(a, b)
  await a
  assert.equal(t.calls.length, 3)
})

test('the quiet update installs only our .vsix; skips what VS Code already has; never an extension it has', async () => {
  const calls: string[][] = []
  const run = async (args: string[]): Promise<boolean> => (calls.push(args), true)
  await installCompanionExtensions(run, { vsix: VSIX, companionOnly: true })
  assert.deepEqual(calls, [['--install-extension', VSIX, '--force']])
  calls.length = 0
  await installCompanionExtensions(run, { has: (id) => id === 'ms-python.python' })
  assert.deepEqual(calls, [['--install-extension', 'ms-toolsai.jupyter']])
  // outdated: replaced in a packaged build, never in a dev build
  assert.equal(autoUpdateCompanion({ state: 'outdated', version: '0.0.6', bundled: '0.0.9' }, true), true)
  assert.equal(autoUpdateCompanion({ state: 'outdated', version: '0.0.6', bundled: '0.0.9' }, false), false)
})

test('the bundled .vsix: the manifest names it; without one the miyagi*.vsix in the folder; a path in the manifest is refused', () => {
  assert.equal(findBundledVsix(DIR, fs({ [`${DIR}/companion.json`]: MANIFEST, [VSIX]: '' })), VSIX)
  assert.equal(findBundledVsix(DIR, fs({ [VSIX]: '', [`${DIR}/other.vsix`]: '' })), VSIX)
  const evil = JSON.stringify({ id: 'miyagi.companion', version: '1', file: '../x.vsix' })
  assert.equal(readCompanionManifest(DIR, fs({ [`${DIR}/companion.json`]: evil, [`${DIR}/../x.vsix`]: '' })), null)
  assert.equal(readCompanionManifest(DIR, fs({ [`${DIR}/companion.json`]: MANIFEST })), null, 'manifest without the file')
})

test('only Visual Studio Code is ever found: a Mac with another editor has no CLI to call', () => {
  const others = ['/Applications/Cursor.app/Contents/Resources/app/bin/cursor', '/Applications/Cursor.app/Contents/Resources/app/bin/code', '/usr/local/bin/code', '/opt/homebrew/bin/code']
  const deps = { platform: 'darwin', env: { PATH: '/usr/local/bin:/opt/homebrew/bin' }, home: '/Users/a', exists: (p: string) => others.includes(p), readdir: () => [] }
  assert.equal(findCodeCli(deps), undefined)
  const vs = '/Users/a/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
  assert.equal(findCodeCli({ ...deps, exists: (p) => p === vs })?.file, vs)
})

// ---- the setup row ----
const item = (state: HealthItem['state'], id = 'companion', running?: boolean): HealthItem => ({ id, label: id, state, fix: state === 'ok' ? undefined : 'install_companion', ...(running === undefined ? {} : { running }) })
const rowFor = (i: Partial<RowInput> & { companion: HealthItem['state']; running?: boolean; vscode?: HealthItem['state'] }) => {
  const items = [item(i.companion, 'companion', i.running), ...(i.vscode ? [item(i.vscode, 'vscode')] : [])]
  return deriveRows({ asked: {}, installing: false, connected: true, os: 'mac', health: { items }, ...i } as RowInput).find((r) => r.id === 'companion')!
}

test('no VS Code: the row offers Get VS Code, and never the install', () => {
  const r = rowFor({ companion: 'missing', vscode: 'missing' })
  assert.equal(r.action?.id, 'get-vscode')
  assert.equal(r.action?.label, 'Get VS Code')
})

test('the row goes Not yet, Installing, Watching, then passed only once a window answers', () => {
  assert.deepEqual([rowFor({ companion: 'missing' }).word, rowFor({ companion: 'missing' }).action?.id], ['Not yet', 'install-companion'])
  assert.equal(rowFor({ companion: 'missing', installing: true }).word, 'Installing')
  // health says ok as soon as the extension is on disk; running is false until a VS Code window answers
  const watching = rowFor({ companion: 'ok', running: false, asked: { companion: 1 } })
  assert.equal(watching.state, 'watching')
  assert.equal(watching.word, 'Watching')
  assert.equal(rowFor({ companion: 'ok', running: true, asked: { companion: 1 } }).state, 'passed')
  assert.equal(rowFor({ companion: 'ok', asked: { companion: 1 } }).state, 'passed', 'an older engine sends no running field')
})

test('a failed install leaves the row with the install button to retry', () => {
  const r = rowFor({ companion: 'missing', asked: { companion: 1 }, installing: false })
  assert.equal(r.action?.id, 'install-companion')
})

test('installed but VS Code never connects: one short line says what to do, never Watching forever', () => {
  const r = rowFor({ companion: 'ok', running: false, asked: { companion: 1 }, companionStale: true })
  assert.equal(r.state, 'notyet')
  assert.equal(r.detail, 'Open VS Code, or reload its window, to connect.')
  assert.ok(r.detail.split(/\s+/).length <= 12 && !/Cursor/i.test(r.detail))
  assert.equal(r.action?.id, 'install-companion', 'install again stays one click away')
  assert.equal(rowFor({ companion: 'ok', running: true, asked: { companion: 1 }, companionStale: true }).state, 'passed', 'connecting always wins')
})

test('MIC-172: after a failed install the row says so, offers Try again, and setup can skip it (never a dead end)', () => {
  const r = rowFor({ companion: 'missing', asked: { companion: 1 }, companionFailed: true })
  assert.equal(r.state, 'notyet')
  assert.notEqual(r.word, 'Watching')
  assert.equal(r.detail, "Couldn't install. Open VS Code, then try again.")
  assert.ok(r.detail.split(/\s+/).length <= 12)
  assert.deepEqual([r.action?.id, r.action?.label], ['install-companion', 'Try again'])
  assert.equal(canSkip(r), true)
  assert.equal(canSkip(rowFor({ companion: 'ok', running: false, asked: { companion: 1 }, companionStale: true })), true, 'never connected: skippable too')
  assert.equal(canSkip(rowFor({ companion: 'missing' })), false, 'not before trying')
  assert.equal(rowFor({ companion: 'ok', running: true, companionFailed: true }).state, 'passed', 'connecting always wins')
})

test('installed earlier, VS Code closed, nothing asked: not green', () => {
  const r = rowFor({ companion: 'ok', running: false })
  assert.equal(r.state, 'notyet')
  assert.equal(r.detail, 'Open VS Code to connect.')
})

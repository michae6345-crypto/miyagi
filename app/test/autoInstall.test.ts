/**
 * Auto-install (agents/auto-install.md), offline: nothing real is mounted, swapped, opened or fetched. The main
 * feature runs through createUpdates() with a fake exec (codesign, spctl, hdiutil, ditto, plutil act on a temp folder),
 * a fake fetch (the release JSON and the dmg bytes), and a fake spawn (the swap helper is recorded, never started).
 *
 *   rules           who may update itself, spctl and codesign verdicts, Info.plist, a stage from an earlier run
 *   download        hash match and mismatch, too big (header and stream), HTTP errors, abort
 *   verify chain    each step failing falls back to 'available' and deletes the staging; never in a loop
 *   state machine   check → downloading → ready; snooze; restart refused mid-lesson, then spawns relaunch on and
 *                   quits; before-quit spawns relaunch off once; offline-safe leaves a staged update alone; auto off
 *                   keeps the check-only card; a copy that can't update itself is check-only as before
 *   next launch     an old stage dropped, a newer one checked again, stray folders tidied; a newer release replaces
 *                   a staged one; onReleaseRead
 *   menu bar        Restart to update only while ready and no lesson
 *   words           card copy at most 12 words; the brand grep over the files this lane touched
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type { MainContext } from '../src/main/context'
import launch, { type LessonEvent } from '../src/main/features/launch'
import { createUpdates, onReleaseRead, updateReady } from '../src/main/features/updates'
import { download } from '../src/main/features/updates/download'
import type { Exec, ExecResult } from '../src/main/features/updates/exec'
import { resetGateForTests } from '../src/main/gate'
import { resetPrefsForTests } from '../src/main/prefs'
import {
  APP_DR,
  APP_ID,
  AUTO_COPY,
  AUTO_WHY,
  bundleOf,
  cardWanted,
  NOTICE_COPY,
  notarized,
  READY_COPY,
  readInfo,
  readyWanted,
  SAFE_PATH,
  selfUpdateAbility,
  stagedAtLaunch,
  swapScript,
  TEAM_DR,
  updatesLine,
  type HostFacts
} from '../src/renderer/src/features/updates/install'
import type { UpdateView } from '../src/renderer/src/features/updates/manifest'
import { trays } from './fakes/electron'
import { until } from './harness'

const API = 'https://api.github.com/repos/adrian-erlikhman/miyagi/releases/tags/mac'
const DMG_URL = 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg'
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length

let warns: string[] = []
const warn0 = console.warn
const info0 = console.info
beforeEach(() => {
  warns = []
  console.warn = (...a: unknown[]) => void warns.push(a.map(String).join(' '))
  console.info = () => undefined
})
afterEach(() => {
  console.warn = warn0
  console.info = info0
})

// ---- the rules (install.ts) -------------------------------------------------------------------------------------------

describe('who may update itself', () => {
  const ok: HostFacts = {
    packaged: true,
    platform: 'darwin',
    offlineSafe: false,
    bundle: '/Applications/miyagi.app',
    allowed: ['/Applications/miyagi.app', '/Users/me/Applications/miyagi.app'],
    writable: true,
    signed: true
  }
  const cases: [string, Partial<HostFacts>, ReturnType<typeof selfUpdateAbility>][] = [
    ['/Applications, signed', {}, { able: true }],
    ['~/Applications', { bundle: '/Users/me/Applications/miyagi.app' }, { able: true }],
    ['signature not checked yet', { signed: undefined }, { able: true }],
    ['unpackaged (a dev run)', { packaged: false }, { able: false, why: AUTO_WHY.place }],
    ['a mounted dmg', { bundle: '/Volumes/miyagi/miyagi.app' }, { able: false, why: AUTO_WHY.place }],
    ['App Translocation', { bundle: '/private/var/folders/x/y/T/AppTranslocation/ABCD/d/miyagi.app' }, { able: false, why: AUTO_WHY.place }],
    ['~/Downloads', { bundle: '/Users/me/Downloads/miyagi.app' }, { able: false, why: AUTO_WHY.place }],
    ['a renamed copy', { bundle: '/Applications/miyagi 2.app' }, { able: false, why: AUTO_WHY.place }],
    ['not a bundle', { bundle: undefined }, { able: false, why: AUTO_WHY.place }],
    ['not writable', { writable: false }, { able: false, why: AUTO_WHY.write }],
    ['the signature fails (a local dev build)', { signed: false }, { able: false, why: AUTO_WHY.sign }],
    ['offline-safe', { offlineSafe: true }, { able: false, why: AUTO_WHY.off }],
    ['Windows', { platform: 'win32' }, { able: false, why: AUTO_WHY.os }]
  ]
  for (const [name, over, want] of cases) test(name, () => assert.deepEqual(selfUpdateAbility({ ...ok, ...over }), want))

  test('the bundle from the main executable', () => {
    assert.equal(bundleOf('/Applications/miyagi.app/Contents/MacOS/miyagi'), '/Applications/miyagi.app')
    assert.equal(bundleOf('/Users/me/Applications/miyagi.app/Contents/MacOS/miyagi'), '/Users/me/Applications/miyagi.app')
    assert.equal(bundleOf('/opt/homebrew/bin/node'), undefined)
    assert.equal(bundleOf('miyagi.app/Contents/MacOS/miyagi'), undefined)
    assert.equal(bundleOf('/Applications/miyagi.app/Contents/Frameworks/x.framework/x'), undefined)
  })

  test('the requirements name our id and team', () => {
    assert.equal(APP_DR, 'anchor apple generic and identifier "dev.sandhacks.miyagi" and certificate leaf[subject.OU] = "RKDC6AKJA8"')
    assert.equal(TEAM_DR, 'anchor apple generic and certificate leaf[subject.OU] = "RKDC6AKJA8"')
  })
})

describe('reading spctl, codesign and Info.plist', () => {
  const r = (code: number, stderr: string): ExecResult => ({ code, stdout: '', stderr })
  test('Notarized Developer ID is accepted', () => {
    assert.equal(notarized(r(0, '/u/Miyagi-Mac.dmg: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: miyagi (RKDC6AKJA8)\n')), true)
    assert.equal(notarized({ code: 0, stdout: '/u/miyagi.app: accepted\nsource=Notarized Developer ID\n', stderr: '' }), true)
  })
  test('plain Developer ID, ad hoc, unsigned and every rejection are refused', () => {
    assert.equal(notarized(r(0, '/u/x.dmg: accepted\nsource=Developer ID\n')), false, 'signed, not notarized')
    assert.equal(notarized(r(3, '/u/miyagi.app: rejected\nsource=no usable signature\n')), false, 'unsigned')
    assert.equal(notarized(r(3, '/u/miyagi.app: rejected\n')), false, 'ad hoc')
    assert.equal(notarized(r(0, '/u/miyagi.app: rejected (the code is valid but does not seem to be an app)\nsource=Notarized Developer ID\n')), false)
    assert.equal(notarized(r(3, '/u/x.dmg: accepted\nsource=Notarized Developer ID\n')), false, 'a non-zero exit')
    assert.equal(notarized(r(0, 'source=Notarized Developer ID\n')), false, 'no verdict')
    assert.equal(notarized(r(0, '/u/x.dmg: accepted\nsource=Notarized Developer IDs\n')), false)
    assert.equal(notarized(r(-1, '')), false, 'a timeout')
  })
  test('Info.plist as plutil prints it', () => {
    assert.deepEqual(readInfo(JSON.stringify({ CFBundleIdentifier: APP_ID, CFBundleShortVersionString: '0.1.5' })), { id: APP_ID, version: '0.1.5' })
    assert.deepEqual(readInfo('not json'), {})
    assert.deepEqual(readInfo(JSON.stringify({ CFBundleShortVersionString: 5 })), { id: undefined, version: undefined })
  })
  test('a stage from an earlier run', () => {
    assert.equal(stagedAtLaunch(undefined, '0.1.1', false), 'none')
    assert.equal(stagedAtLaunch({ version: '0.1.5' }, '0.1.1', true), 'check')
    assert.equal(stagedAtLaunch({ version: '0.1.5' }, '0.1.5', true), 'drop', 'it went in')
    assert.equal(stagedAtLaunch({ version: '0.1.5' }, '0.1.9', true), 'drop', 'a dmg installed by hand')
    assert.equal(stagedAtLaunch({ version: '0.1.5' }, '0.1.1', false), 'drop', 'its folder is gone')
    assert.equal(stagedAtLaunch({ version: '../x' }, '0.1.1', true), 'drop')
  })
  test('the swap script is plain bash 3.2, takes values only as arguments, never sudo', () => {
    const s = swapScript()
    assert.ok(s.startsWith('#!/bin/bash\n'))
    assert.ok(!s.includes(APP_ID) && !s.includes('RKDC6AKJA8'), 'the id and team come in as arguments')
    assert.doesNotMatch(s, /\bsudo\b/)
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-swapsyntax-'))
    writeFileSync(join(dir, 'swap.sh'), s)
    execFileSync('/bin/bash', ['-n', join(dir, 'swap.sh')])
    rmSync(dir, { recursive: true, force: true })
  })
})

// ---- download ---------------------------------------------------------------------------------------------------------

describe('download', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'miyagi-dl-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const bytes = Buffer.from('a fake disk image '.repeat(4000))
  const sha = createHash('sha256').update(bytes).digest('hex')
  const serve = (b: BodyInit | null, init: ResponseInit = {}): typeof fetch => (async () => new Response(b, init)) as unknown as typeof fetch
  const opts = (over: Partial<Parameters<typeof download>[0]> = {}): Parameters<typeof download>[0] => ({
    url: DMG_URL,
    dir,
    name: 'Miyagi-Mac.dmg',
    fetch: serve(bytes),
    maxBytes: 1_000_000,
    timeoutMs: 10_000,
    userAgent: 'miyagi/0.1.1',
    ...over
  })
  const left = (): string[] => readdirSync(dir)

  test('the hash matches: the file is renamed into place', async () => {
    const r = await download(opts({ sha256: sha }))
    assert.deepEqual(r, { ok: true, file: join(dir, 'Miyagi-Mac.dmg'), bytes: bytes.length, sha256: sha })
    assert.deepEqual(left(), ['Miyagi-Mac.dmg'])
    assert.equal(statSync(join(dir, 'Miyagi-Mac.dmg')).mode & 0o777, 0o600)
  })
  test('no sha256 in the release: still downloaded and hashed', async () => {
    const r = await download(opts())
    assert.equal(r.ok && r.sha256, sha)
  })
  test('the hash does not match: nothing kept', async () => {
    assert.deepEqual(await download(opts({ sha256: 'f'.repeat(64) })), { ok: false, step: 'hash' })
    assert.deepEqual(left(), [])
  })
  test('too big: by its Content-Length, or as it streams', async () => {
    assert.deepEqual(await download(opts({ maxBytes: 100, fetch: serve(bytes, { headers: { 'content-length': String(bytes.length) } }) })), { ok: false, step: 'size' })
    assert.deepEqual(await download(opts({ maxBytes: 100 })), { ok: false, step: 'size' })
    assert.deepEqual(left(), [])
  })
  test('an HTTP error, or no body', async () => {
    assert.deepEqual(await download(opts({ fetch: serve('nope', { status: 404 }) })), { ok: false, step: 'download' })
    assert.deepEqual(await download(opts({ fetch: (async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch })), { ok: false, step: 'download' })
    assert.deepEqual(left(), [])
  })
  test('aborted mid-stream (quit, or auto turned off): stops at once, the .part removed', async () => {
    const ac = new AbortController()
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(1024))
        setTimeout(() => ac.abort(), 30)
        // never closes: a stalled server
      }
    })
    const r = await download(opts({ fetch: serve(stream), signal: ac.signal }))
    assert.deepEqual(r, { ok: false, step: 'aborted' })
    assert.deepEqual(left(), [])
  })

  // ---- MIC-180: a stalled or cut connection is dropped and the download goes on from where it was ----------------------

  /** A server that answers each request with the next handler; records the Range header each one asked for. */
  const script = (...legs: ((range: string | null) => Response | Promise<Response>)[]) => {
    const ranges: (string | null)[] = []
    const f = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null
      ranges.push(range)
      const next = legs[ranges.length - 1]
      if (!next) throw new TypeError('no more answers')
      return next(range)
    }) as unknown as typeof fetch
    return { f, ranges }
  }
  /** Sends `chunk` and then nothing ever again (a stalled connection). */
  const stalled = (chunk: Uint8Array, headers: Record<string, string> = {}): Response =>
    new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(chunk) }), { status: 200, headers })
  const fast = { stallMs: 40, sleep: async () => undefined }
  const total = String(bytes.length)

  test('a connection that stalls is dropped, and a Range request finishes the same file', async () => {
    const cut = 20_000
    const s = script(
      () => stalled(bytes.subarray(0, cut), { 'content-length': total }),
      () => new Response(bytes.subarray(cut), { status: 206, headers: { 'content-range': `bytes ${cut}-${bytes.length - 1}/${total}` } })
    )
    const r = await download(opts({ ...fast, fetch: s.f, sha256: sha }))
    assert.deepEqual(r, { ok: true, file: join(dir, 'Miyagi-Mac.dmg'), bytes: bytes.length, sha256: sha })
    assert.deepEqual(s.ranges, [null, `bytes=${cut}-`])
    assert.deepEqual(left(), ['Miyagi-Mac.dmg'])
  })

  test('a connection cut before its Content-Length goes on from there', async () => {
    const cut = 1_000
    const s = script(
      () => new Response(bytes.subarray(0, cut), { headers: { 'content-length': total } }),
      () => new Response(bytes.subarray(cut), { status: 206, headers: { 'content-range': `bytes ${cut}-${bytes.length - 1}/${total}` } })
    )
    const r = await download(opts({ ...fast, fetch: s.f, sha256: sha }))
    assert.equal(r.ok, true)
    assert.deepEqual(s.ranges, [null, `bytes=${cut}-`])
  })

  test('a server that ignores the Range (200) starts the file and the hash over', async () => {
    const s = script(
      () => stalled(bytes.subarray(0, 5_000), { 'content-length': total }),
      () => new Response(bytes, { status: 200, headers: { 'content-length': total } })
    )
    const r = await download(opts({ ...fast, fetch: s.f, sha256: sha }))
    assert.deepEqual(r, { ok: true, file: join(dir, 'Miyagi-Mac.dmg'), bytes: bytes.length, sha256: sha })
  })

  test('a 206 that does not start where we are is not appended: the file starts over', async () => {
    const s = script(
      () => stalled(bytes.subarray(0, 5_000), { 'content-length': total }),
      () => new Response(bytes.subarray(10), { status: 206, headers: { 'content-range': `bytes 10-${bytes.length - 1}/${total}` } }),
      () => new Response(bytes, { status: 200 })
    )
    const r = await download(opts({ ...fast, fetch: s.f, sha256: sha }))
    // The misaligned 206 is restarted from byte 0 and so can't match: only a whole file can pass the hash.
    assert.equal(r.ok ? r.sha256 : r.step, r.ok ? sha : 'hash')
    assert.deepEqual(left(), r.ok ? ['Miyagi-Mac.dmg'] : [])
  })

  test('a server that never answers the request counts as a stall too', async () => {
    const s = script(
      () => new Promise<Response>(() => undefined),
      () => new Response(bytes)
    )
    const r = await download(opts({ ...fast, fetch: s.f, sha256: sha }))
    assert.equal(r.ok, true)
    assert.equal(s.ranges.length, 2)
  })

  test('5xx, 429 and network errors are retried; a 404 is not', async () => {
    const s = script(
      () => new Response('busy', { status: 503 }),
      () => new Response('slow down', { status: 429 }),
      () => Promise.reject(new TypeError('fetch failed')),
      () => new Response(bytes)
    )
    assert.equal((await download(opts({ ...fast, fetch: s.f, sha256: sha }))).ok, true)
    const g = script(() => new Response('nope', { status: 404 }), () => new Response(bytes))
    assert.deepEqual(await download(opts({ ...fast, fetch: g.f })), { ok: false, step: 'download' })
    assert.equal(g.ranges.length, 1)
  })

  test('every connection stalls: gives up after `attempts`, nothing kept', async () => {
    const s = script(...Array.from({ length: 3 }, () => () => stalled(new Uint8Array(10))))
    assert.deepEqual(await download(opts({ ...fast, attempts: 3, fetch: s.f })), { ok: false, step: 'download' })
    assert.equal(s.ranges.length, 3)
    assert.deepEqual(left(), [])
  })

  test('the size cap holds across resumed connections', async () => {
    const s = script(
      () => stalled(bytes.subarray(0, 80)),
      () => new Response(bytes.subarray(80), { status: 206, headers: { 'content-range': `bytes 80-${bytes.length - 1}/${total}` } })
    )
    assert.deepEqual(await download(opts({ ...fast, maxBytes: 100, fetch: s.f })), { ok: false, step: 'size' })
    assert.deepEqual(left(), [])
  })

  test('quit while waiting to retry: stops at once', async () => {
    const ac = new AbortController()
    const s = script(() => stalled(new Uint8Array(10)), () => new Response(bytes))
    const sleep = (_ms: number, sig: AbortSignal) =>
      new Promise<void>((res) => {
        ac.abort()
        sig.addEventListener('abort', () => res(), { once: true })
      })
    assert.deepEqual(await download(opts({ stallMs: 40, sleep, fetch: s.f, signal: ac.signal })), { ok: false, step: 'aborted' })
    assert.deepEqual(left(), [])
  })
})

// ---- the main feature with fakes ----------------------------------------------------------------------------------------

type App = {
  root: string
  userData: string
  bundle: string
  calls: { tool: string; args: string[] }[]
  fetched: string[]
  spawned: { file: string; args: string[]; env: Record<string, string> }[]
  exits: (() => void)[]
  quits: () => number
  invoke: (channel: string, ...a: unknown[]) => Promise<unknown>
  view: () => UpdateView
  beforeQuit: () => void
  lesson: (e: LessonEvent) => void
  setRelease: (v: string) => void
  /** Offline-safe turned on or off while miyagi runs (~/miyagi/offline-safe made or removed). */
  setOffline: (on: boolean) => void
}

type Opts = {
  /** This app's version (default 0.1.1). */
  version?: string
  /** The release the check finds (default 0.2.0). */
  release?: string
  saved?: Record<string, unknown>
  /** Pre-made staging folders from an earlier run: version → the version its Info.plist says. */
  staged?: Record<string, string>
  fail?: string[]
  offline?: boolean
  inApplications?: boolean
  writable?: boolean
  dmgStatus?: number
  digest?: string
  contentLength?: string
}

/** A fake miyagi.app: Info.plist (as JSON, what the fake plutil prints) and the engine folder. */
function makeBundle(at: string, version: string, engine = true): void {
  mkdirSync(join(at, 'Contents', 'MacOS'), { recursive: true })
  if (engine) mkdirSync(join(at, 'Contents', 'Resources', 'engine'), { recursive: true })
  writeFileSync(join(at, 'Contents', 'Info.plist'), JSON.stringify({ CFBundleIdentifier: APP_ID, CFBundleShortVersionString: version }))
}

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function makeApp(o: Opts = {}): App {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'miyagi-auto-')))
  roots.push(root)
  const userData = join(root, 'userData')
  const bundle = join(root, 'Applications', 'miyagi.app')
  const tmp = join(root, 'tmp')
  mkdirSync(userData)
  mkdirSync(tmp)
  makeBundle(bundle, o.version ?? '0.1.1')
  if (o.saved) writeFileSync(join(userData, 'updates.json'), JSON.stringify(o.saved))
  for (const [v, says] of Object.entries(o.staged ?? {})) makeBundle(join(userData, 'updates', v, 'miyagi.app'), says)
  let release = o.release ?? '0.2.0'
  const dmg = Buffer.from(`miyagi ${release} disk image`)
  const fails = new Set(o.fail ?? [])

  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const quitFns: (() => void)[] = []
  const events: ((e: LessonEvent) => void)[] = []
  let quits = 0
  const ctx = {
    app: {
      isPackaged: true,
      getPath: () => userData,
      getVersion: () => o.version ?? '0.1.1',
      whenReady: () => Promise.resolve(),
      on: (ev: string, fn: () => void) => {
        if (ev === 'before-quit') quitFns.push(fn)
      },
      quit: () => void quits++
    },
    engine: { onEvent: (fn: (e: LessonEvent) => void) => void events.push(fn), onStatus: () => undefined },
    broadcast: () => undefined,
    handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn)
  } as unknown as MainContext

  const calls: App['calls'] = []
  const ok: ExecResult = { code: 0, stdout: '', stderr: '' }
  const no: ExecResult = { code: 3, stdout: '', stderr: 'test-requirement: code failed to satisfy specified code requirement(s)' }
  const exec: Exec = async (file, args) => {
    const tool = basename(file)
    const a = [...args]
    calls.push({ tool, args: a })
    for (const p of a) if (p.startsWith('/')) assert.ok(p.startsWith(root), `${tool} was given a path outside the temp folder: ${p}`)
    await tick()
    if (tool === 'codesign') {
      const key = a.includes('--deep') ? 'app-signature' : a.at(-1)!.endsWith('.dmg') ? 'dmg-signature' : 'self-signature'
      return fails.has(key) ? no : ok
    }
    if (tool === 'spctl') {
      const key = a.includes('open') ? 'dmg-notarized' : 'app-notarized'
      const source = fails.has(key) ? 'Developer ID' : 'Notarized Developer ID'
      return { code: 0, stdout: '', stderr: `${a.at(-1)}: accepted\nsource=${source}\norigin=Developer ID Application: miyagi (RKDC6AKJA8)\n` }
    }
    if (tool === 'hdiutil' && a[0] === 'attach') {
      if (fails.has('mount')) return { code: 1, stdout: '', stderr: 'hdiutil: attach failed' }
      makeBundle(join(a[a.indexOf('-mountpoint') + 1], 'miyagi.app'), fails.has('app-version') ? '9.9.9' : release, !fails.has('app-engine'))
      return ok
    }
    if (tool === 'hdiutil' && a[0] === 'detach') {
      const mnt = a.at(-1)!
      if (existsSync(mnt)) for (const n of readdirSync(mnt)) rmSync(join(mnt, n), { recursive: true, force: true })
      return ok
    }
    if (tool === 'ditto') {
      if (fails.has('copy')) return { code: 1, stdout: '', stderr: 'ditto: No space left on device' }
      cpSync(a[0], a[1], { recursive: true })
      return ok
    }
    if (tool === 'plutil') {
      const f = a.at(-1)!
      return existsSync(f) ? { code: 0, stdout: readFileSync(f, 'utf8'), stderr: '' } : { code: 1, stdout: '', stderr: 'no file' }
    }
    return { code: -1, stdout: '', stderr: `unknown tool ${tool}` }
  }

  const fetched: string[] = []
  const fetchFake = (async (input: string | URL | Request) => {
    const url = String(input)
    fetched.push(url)
    if (url === API) {
      const digest = o.digest ?? `sha256:${createHash('sha256').update(dmg).digest('hex')}`
      return new Response(
        JSON.stringify({
          tag_name: 'mac',
          name: `miyagi ${release}`,
          draft: false,
          prerelease: false,
          body: `## What's new\n- Lessons open faster.\n- Calmer cards.\n\nVersion: ${release}`,
          assets: [{ name: 'Miyagi-Mac.dmg', state: 'uploaded', size: dmg.length, digest, browser_download_url: DMG_URL }]
        }),
        { status: 200 }
      )
    }
    if (url === DMG_URL) return new Response(o.dmgStatus && o.dmgStatus >= 400 ? 'gone' : dmg, { status: o.dmgStatus ?? 200, headers: o.contentLength ? { 'content-length': o.contentLength } : {} })
    throw new TypeError(`offline test: no route to ${url}`)
  }) as unknown as typeof fetch

  const spawned: App['spawned'] = []
  const exits: (() => void)[] = []
  let offline = !!o.offline
  createUpdates(ctx, {
    exec,
    spawn: (file, args, env) => {
      spawned.push({ file, args: [...args], env })
      return { onExit: (fn) => void exits.push(fn) }
    },
    fetch: fetchFake,
    pid: 4242,
    execPath: join(bundle, 'Contents', 'MacOS', 'miyagi'),
    home: join(root, 'home'),
    tmpdir: tmp,
    platform: 'darwin',
    allowed: o.inApplications === false ? ['/Applications/miyagi.app'] : [bundle],
    writable: () => o.writable ?? true,
    offlineSafe: () => offline,
    resumeMs: 0,
    restartMs: 0
  })
  return {
    root,
    userData,
    bundle,
    calls,
    fetched,
    spawned,
    exits,
    quits: () => quits,
    invoke: async (c, ...a) => handlers.get(c)!(...a),
    view: () => handlers.get('updates:get')!() as UpdateView,
    beforeQuit: () => quitFns.forEach((f) => f()),
    lesson: (e) => events.forEach((f) => f(e)),
    setRelease: (v) => {
      release = v
    },
    setOffline: (on) => {
      offline = on
    }
  }
}

const savedOf = (a: App): Record<string, unknown> => JSON.parse(readFileSync(join(a.userData, 'updates.json'), 'utf8'))
const stagedApp = (a: App, v: string): string => join(a.userData, 'updates', v, 'miyagi.app')
const tools = (a: App): string[] => a.calls.map((c) => c.tool)
const toReady = async (a: App): Promise<void> => {
  await a.invoke('updates:check')
  await until(() => a.view().phase === 'ready')
}

describe('the verify chain', () => {
  test('check → downloading → ready: every step in order, the app staged, the dmg gone', async () => {
    const a = makeApp()
    const v = (await a.invoke('updates:check')) as UpdateView
    assert.equal(v.phase, 'downloading', 'no card: Settings says Downloading')
    assert.equal(v.latest?.version, '0.2.0')
    assert.deepEqual(v.auto, { on: true, able: true })
    await until(() => a.view().phase === 'ready')
    const r = a.view()
    assert.deepEqual(r.ready, { version: '0.2.0', notes: ['Lessons open faster.', 'Calmer cards.'] })
    assert.deepEqual(tools(a), ['codesign', 'spctl', 'codesign', 'hdiutil', 'ditto', 'hdiutil', 'codesign', 'spctl', 'plutil'])
    assert.deepEqual(a.calls[0].args, ['--verify', '--strict', `-R=${APP_DR}`, a.bundle], 'this copy, once')
    assert.deepEqual(a.calls[1].args.slice(0, 6), ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-v'])
    assert.deepEqual(a.calls[2].args.slice(0, 3), ['--verify', '--strict', `-R=${TEAM_DR}`])
    assert.deepEqual(a.calls[3].args.slice(0, 5), ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint'])
    assert.equal(a.calls[5].args[0], 'detach')
    assert.equal(a.calls[5].args.at(-1), a.calls[3].args[5], 'the same mount point is detached')
    assert.deepEqual(a.calls[6].args, ['--verify', '--deep', '--strict', `-R=${APP_DR}`, stagedApp(a, '0.2.0')])
    assert.deepEqual(a.calls[7].args, ['--assess', '--type', 'execute', '-v', stagedApp(a, '0.2.0')])
    assert.equal(existsSync(join(stagedApp(a, '0.2.0'), 'Contents', 'Resources', 'engine')), true)
    assert.deepEqual(readdirSync(join(a.userData, 'updates', '0.2.0')), ['miyagi.app'], 'the dmg and .part are gone')
    assert.deepEqual(savedOf(a).staged, { version: '0.2.0', notes: ['Lessons open faster.', 'Calmer cards.'] })
    assert.deepEqual(a.fetched, [API, DMG_URL])
    assert.equal(updateReady(), true)
    assert.deepEqual(readdirSync(join(a.root, 'tmp')), [], 'the mount point is removed')
  })

  const steps = ['dmg-notarized', 'dmg-signature', 'mount', 'copy', 'app-signature', 'app-notarized', 'app-version', 'app-engine']
  for (const step of steps) {
    test(`${step} fails: back to the check-only offer, the staging deleted, one log line`, async () => {
      const a = makeApp({ fail: [step] })
      await a.invoke('updates:check')
      await until(() => a.view().phase === 'available')
      const v = a.view()
      assert.equal(v.latest?.version, '0.2.0', 'the check-only card offers Download')
      assert.equal(v.ready, undefined)
      assert.equal(existsSync(join(a.userData, 'updates', '0.2.0')), false)
      assert.deepEqual(
        warns.filter((w) => w.includes('auto-install')),
        [`[updates] auto-install: ${step} failed`]
      )
      const attach = a.calls.findIndex((c) => c.tool === 'hdiutil' && c.args[0] === 'attach')
      if (attach >= 0) assert.ok(a.calls.slice(attach).some((c) => c.tool === 'hdiutil' && c.args[0] === 'detach'), 'always detached')
      assert.equal(updateReady(), false)
      // Never in a loop: nothing more happens until the next check.
      const n = a.calls.length
      await tick(60)
      assert.equal(a.calls.length, n)
      assert.equal(a.fetched.filter((u) => u === DMG_URL).length, 1)
    })
  }


  for (const [name, o, step] of [
    ['the dmg download fails', { dmgStatus: 404 }, 'download'],
    ['the hash does not match', { digest: `sha256:${'0'.repeat(64)}` }, 'hash'],
    ['the dmg is too big', { contentLength: String(2 * 1024 ** 3) }, 'size']
  ] as const) {
    test(`${name}: back to the offer, nothing staged, nothing mounted`, async () => {
      const a = makeApp(o)
      await a.invoke('updates:check')
      await until(() => a.view().phase === 'available')
      assert.equal(existsSync(join(a.userData, 'updates', '0.2.0')), false)
      assert.deepEqual(tools(a), ['codesign'], 'only the check of this copy ran')
      assert.ok(warns.includes(`[updates] auto-install: ${step} failed`), warns.join('\n'))
    })
  }

  test('the next check tries once more, then that version waits for the next launch', async () => {
    const a = makeApp({ fail: ['dmg-notarized'] })
    const dmgs = (): number => a.fetched.filter((u) => u === DMG_URL).length
    await a.invoke('updates:check')
    await until(() => a.view().phase === 'available')
    await a.invoke('updates:check')
    await until(() => dmgs() === 2 && a.view().phase === 'available')
    await a.invoke('updates:check')
    await tick(30)
    assert.equal(a.view().phase, 'available', 'still the check-only offer')
    assert.equal(dmgs(), 2, 'a third check does not pull the same version again')
    a.setRelease('0.2.1')
    await a.invoke('updates:check')
    await until(() => dmgs() === 3) // a newer version is tried
  })

  test('this copy fails its own signature check (a local dev build): check-only, nothing downloaded', async () => {
    const a = makeApp({ fail: ['self-signature'] })
    await a.invoke('updates:check')
    await until(() => a.view().phase === 'available')
    assert.deepEqual(a.view().auto, { on: true, able: false, why: AUTO_WHY.sign })
    assert.deepEqual(a.fetched, [API])
    await a.invoke('updates:check')
    assert.deepEqual(tools(a), ['codesign'], 'checked once, cached')
  })
})

describe('the state machine', () => {
  test('a re-check while ready keeps it ready and downloads nothing again', async () => {
    const a = makeApp()
    await toReady(a)
    const n = a.calls.length
    const v = (await a.invoke('updates:check')) as UpdateView
    assert.equal(v.phase, 'ready', 'no checking blink: the card and Restart stay')
    await tick(30)
    assert.equal(a.view().phase, 'ready')
    assert.equal(a.fetched.filter((u) => u === DMG_URL).length, 1)
    assert.equal(a.calls.length, n)
  })

  test('Later snoozes the card 24 h; the update stays ready and still installs on quit', async () => {
    const a = makeApp()
    await toReady(a)
    const v = (await a.invoke('updates:later')) as UpdateView
    assert.ok((v.snoozedUntil ?? 0) > Date.now() + 23 * 3600_000)
    assert.equal(v.phase, 'ready')
    assert.equal(updateReady(), true)
    a.beforeQuit()
    assert.equal(a.spawned.length, 1)
  })

  test('Restart is refused mid-lesson; after it, it starts the helper with relaunch on and quits', async () => {
    const a = makeApp()
    await toReady(a)
    a.lesson({ type: 'lesson.ready', payload: { lesson: { id: 'x' } } })
    assert.equal(await a.invoke('updates:restart'), false)
    assert.deepEqual(a.spawned, [])
    a.lesson({ type: 'lesson.ended', payload: { reason: 'stopped' } })
    assert.equal(await a.invoke('updates:restart'), true)
    const script = join(a.userData, 'updates', 'swap.sh')
    assert.deepEqual(a.spawned, [
      { file: '/bin/bash', args: [script, '4242', a.bundle, stagedApp(a, '0.2.0'), '0.2.0', '1', APP_DR, APP_ID], env: { PATH: SAFE_PATH, HOME: join(a.root, 'home'), LC_ALL: 'C' } }
    ])
    assert.equal(readFileSync(script, 'utf8'), swapScript())
    assert.equal(statSync(script).mode & 0o777, 0o700)
    await tick(10)
    assert.equal(a.quits(), 1, 'quit the normal way')
    a.beforeQuit()
    assert.equal(a.spawned.length, 1, 'the quit that follows does not start a second helper')
  })

  test('swap.sh is replaced by a rename, never rewritten in place (a waiting helper keeps the old file)', async () => {
    const a = makeApp()
    await toReady(a)
    const dir = join(a.userData, 'updates')
    const script = join(dir, 'swap.sh')
    writeFileSync(script, '# an older helper is still reading me\n', { mode: 0o700 })
    const before = statSync(script).ino
    a.beforeQuit()
    assert.equal(a.spawned.length, 1)
    assert.notEqual(statSync(script).ino, before, 'a new file took its place')
    assert.equal(readFileSync(script, 'utf8'), swapScript())
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('swap.sh.')), [], 'no temp file left')
  })

  test('Restart is refused when nothing is staged', async () => {
    const a = makeApp({ inApplications: false })
    await a.invoke('updates:check')
    assert.equal(await a.invoke('updates:restart'), false)
    assert.equal(a.quits(), 0)
  })

  test('install on quit: before-quit starts the helper with relaunch off, once per quit', async () => {
    const a = makeApp()
    await toReady(a)
    a.beforeQuit()
    a.beforeQuit()
    assert.equal(a.spawned.length, 1)
    assert.equal(a.spawned[0].args[5], '0')
    // A quit that was called off: the helper gives up and ends; the next quit starts it again.
    a.exits[0]()
    a.beforeQuit()
    assert.equal(a.spawned.length, 2)
  })

  test('offline-safe does nothing with a staged update on disk: no check, no swap, nothing removed', async () => {
    const saved = { staged: { version: '0.2.0', notes: ['x'] } }
    const a = makeApp({ offline: true, saved, staged: { '0.2.0': '0.2.0', '0.1.9': '0.1.9' } })
    await tick(30)
    const v = a.view()
    assert.equal(v.phase, 'off')
    assert.equal(v.ready, undefined)
    assert.deepEqual(v.auto, { on: true, able: false, why: AUTO_WHY.off })
    assert.equal(await a.invoke('updates:restart'), false)
    assert.equal(((await a.invoke('updates:auto', false)) as UpdateView).auto.on, true, 'the toggle does nothing either')
    a.beforeQuit()
    assert.deepEqual(a.spawned, [])
    assert.deepEqual(a.calls, [])
    assert.deepEqual(a.fetched, [])
    assert.equal(existsSync(stagedApp(a, '0.2.0')), true)
    assert.equal(existsSync(stagedApp(a, '0.1.9')), true)
    assert.deepEqual(savedOf(a), saved)
    assert.equal(updateReady(), false)
  })

  test('offline-safe turned on while miyagi runs (the flag made for a demo): no swap on quit, Restart refused', async () => {
    const a = makeApp()
    await toReady(a)
    const fetched = a.fetched.length
    const calls = a.calls.length
    a.setOffline(true)
    a.beforeQuit()
    assert.deepEqual(a.spawned, [], 'no swap helper on quit')
    assert.equal(await a.invoke('updates:restart'), false)
    assert.deepEqual(a.spawned, [])
    assert.equal(a.quits(), 0)
    assert.equal(updateReady(), false, 'no menu bar item')
    const v = a.view()
    assert.equal(v.phase, 'off')
    assert.equal(v.ready, undefined, 'no ready card')
    assert.equal(v.latest, undefined, 'no check-only card')
    assert.deepEqual(v.auto, { on: true, able: false, why: AUTO_WHY.off })
    await a.invoke('updates:check')
    assert.equal(((await a.invoke('updates:auto', false)) as UpdateView).auto.on, true, 'the toggle does nothing')
    assert.equal(a.fetched.length, fetched, 'no check')
    assert.equal(a.calls.length, calls, 'nothing run')
    assert.equal(existsSync(stagedApp(a, '0.2.0')), true, 'the stage stays on disk')
    assert.equal((savedOf(a).staged as { version?: string } | undefined)?.version, '0.2.0')
    // The flag removed again: the update is ready as before and goes in on the next quit.
    a.setOffline(false)
    assert.equal(a.view().phase, 'ready')
    a.beforeQuit()
    assert.equal(a.spawned.length, 1)
    assert.equal(a.spawned[0].args[5], '0')
  })

  test('auto off keeps the check-only card; on again installs; off again drops the stage', async () => {
    const a = makeApp({ saved: { auto: false } })
    const v = (await a.invoke('updates:check')) as UpdateView
    assert.equal(v.phase, 'available')
    assert.deepEqual(v.auto, { on: false, able: true })
    await tick(30)
    assert.deepEqual(a.calls, [], 'nothing run')
    assert.deepEqual(a.fetched, [API], 'nothing downloaded')
    a.beforeQuit()
    assert.deepEqual(a.spawned, [])

    const on = (await a.invoke('updates:auto', true)) as UpdateView
    assert.equal(on.phase, 'downloading')
    assert.equal(savedOf(a).auto, true)
    await until(() => a.view().phase === 'ready')

    const off = (await a.invoke('updates:auto', false)) as UpdateView
    assert.equal(off.phase, 'available')
    assert.equal(off.ready, undefined)
    assert.equal(existsSync(join(a.userData, 'updates', '0.2.0')), false)
    assert.equal(savedOf(a).staged, undefined)
    assert.equal(((await a.invoke('updates:auto', 'yes')) as UpdateView).auto.on, false, 'only a boolean counts')
  })

  test('a copy that cannot update itself is check-only, as before', async () => {
    for (const [o, why] of [
      [{ inApplications: false }, AUTO_WHY.place],
      [{ writable: false }, AUTO_WHY.write]
    ] as const) {
      const a = makeApp(o)
      const v = (await a.invoke('updates:check')) as UpdateView
      assert.equal(v.phase, 'available')
      assert.deepEqual(v.auto, { on: true, able: false, why })
      await tick(20)
      assert.deepEqual(a.calls, [])
      assert.deepEqual(a.fetched, [API])
      assert.equal(await a.invoke('updates:restart'), false)
    }
  })
})

describe('the next launch', () => {
  test('a stage that went in (or a dmg installed by hand) is removed at once', () => {
    for (const version of ['0.2.0', '0.3.0']) {
      const a = makeApp({ version, saved: { staged: { version: '0.2.0', notes: [] } }, staged: { '0.2.0': '0.2.0' } })
      assert.equal(existsSync(join(a.userData, 'updates', '0.2.0')), false)
      assert.equal(savedOf(a).staged, undefined)
    }
  })

  test('a stage still newer: codesign and Info.plist again, then ready (no spctl, no network); onReleaseRead hears it', async () => {
    const seen: { version: string; notes: string[] }[] = []
    const off = onReleaseRead((r) => seen.push(r))
    const a = makeApp({ saved: { staged: { version: '0.2.0', notes: ['Calmer cards.'] } }, staged: { '0.2.0': '0.2.0' } })
    await until(() => a.view().phase === 'ready')
    off()
    assert.deepEqual(a.view().ready, { version: '0.2.0', notes: ['Calmer cards.'] })
    assert.deepEqual(tools(a), ['codesign', 'codesign', 'plutil'])
    assert.deepEqual(a.fetched, [])
    assert.deepEqual(seen, [{ version: '0.2.0', notes: ['Calmer cards.'] }])
  })

  test('a stage that fails its check now is removed', async () => {
    const a = makeApp({ saved: { staged: { version: '0.2.0', notes: [] } }, staged: { '0.2.0': '0.2.0' }, fail: ['app-signature'] })
    await until(() => !existsSync(join(a.userData, 'updates', '0.2.0')))
    assert.equal(a.view().phase, 'idle')
    assert.equal(savedOf(a).staged, undefined)
  })

  test('stray folders (an old stage, a half download) are tidied; swap.sh and swap.log stay', () => {
    const a = makeApp({ staged: { '0.1.9': '0.1.9' } })
    const dir = join(a.userData, 'updates')
    assert.deepEqual(readdirSync(dir), [], 'the 0.1.9 folder from an earlier run went (nothing staged)')
    mkdirSync(join(dir, '0.2.0-beta.1'), { recursive: true })
    writeFileSync(join(dir, '0.2.0-beta.1', 'Miyagi-Mac.dmg.part'), 'half')
    writeFileSync(join(dir, 'swap.log'), 'a line\n')
    writeFileSync(join(dir, 'swap.sh'), '#!/bin/bash\n')
    makeAppAt(a)
    assert.deepEqual(readdirSync(dir).sort(), ['swap.log', 'swap.sh'])
  })

  test('a newer release while one is staged: it comes down and replaces the staged one, ready all along', async () => {
    const a = makeApp()
    await toReady(a)
    a.setRelease('0.3.0')
    const v = (await a.invoke('updates:check')) as UpdateView
    assert.equal(v.phase, 'ready', 'the staged one stays ready while the newer one comes down')
    await until(() => a.view().ready?.version === '0.3.0')
    assert.equal(existsSync(join(a.userData, 'updates', '0.2.0')), false)
    assert.equal(existsSync(stagedApp(a, '0.3.0')), true)
  })

  test('onReleaseRead: every release a check reads, newer or not; UpdateView.release', async () => {
    const seen: string[] = []
    const off = onReleaseRead((r) => seen.push(r.version))
    const a = makeApp({ version: '0.2.0' })
    const v = (await a.invoke('updates:check')) as UpdateView
    off()
    assert.equal(v.phase, 'current')
    assert.deepEqual(seen, ['0.2.0'])
    assert.deepEqual(v.release, { version: '0.2.0', notes: ['Lessons open faster.', 'Calmer cards.'] })
  })
})

/** A second launch over the same userData (the folder tidy at setup). */
function makeAppAt(prev: App): void {
  const ctx = {
    app: { isPackaged: true, getPath: () => prev.userData, getVersion: () => '0.1.1', whenReady: () => Promise.resolve(), on: () => undefined, quit: () => undefined },
    engine: { onEvent: () => undefined },
    broadcast: () => undefined,
    handle: () => undefined
  } as unknown as MainContext
  createUpdates(ctx, {
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    spawn: () => undefined,
    fetch: (async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch,
    execPath: join(prev.bundle, 'Contents', 'MacOS', 'miyagi'),
    home: join(prev.root, 'home'),
    tmpdir: join(prev.root, 'tmp'),
    platform: 'darwin',
    allowed: [prev.bundle],
    writable: () => true,
    offlineSafe: () => false,
    resumeMs: 60_000
  })
}

// ---- the menu bar ---------------------------------------------------------------------------------------------------

describe('the menu bar item', () => {
  type Item = { label?: string; click?: () => void }
  const ENV = ['MIYAGI_SKIP_ONBOARDING', 'MIYAGI_QUIET_LAUNCH'] as const
  let envBefore: Partial<Record<(typeof ENV)[number], string>>
  beforeEach(() => {
    envBefore = {}
    for (const k of ENV) envBefore[k] = process.env[k]
    process.env.MIYAGI_SKIP_ONBOARDING = '1'
    process.env.MIYAGI_QUIET_LAUNCH = '1'
    resetGateForTests()
    resetPrefsForTests()
  })
  afterEach(() => {
    for (const k of ENV) {
      if (envBefore[k] === undefined) delete process.env[k]
      else process.env[k] = envBefore[k]
    }
    resetGateForTests()
    resetPrefsForTests()
  })

  function setupLaunch(): { emit: (e: LessonEvent) => void; tray: () => Item[] } {
    const events: ((e: LessonEvent) => void)[] = []
    const ctx = {
      app: { requestSingleInstanceLock: () => true, getLoginItemSettings: () => ({ wasOpenedAtLogin: false }), on: () => undefined, focus: () => undefined, quit: () => undefined },
      platform: { os: 'mac', accelerators: { launcher: 'Alt+Space' } },
      engine: { onEvent: (fn: (e: LessonEvent) => void) => void events.push(fn), onStatus: () => undefined, send: () => undefined },
      overlay: { isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }), webContents: { isLoading: () => false, once: () => undefined, send: () => undefined } },
      launcher: { isDestroyed: () => false, isVisible: () => false },
      handle: () => undefined,
      appWindow: () => undefined,
      openWindow: () => undefined
    } as unknown as MainContext
    launch.setup(ctx)
    const tray = trays.at(-1)
    return { emit: (e) => events.forEach((fn) => fn(e)), tray: () => (tray?.menu?.items ?? []) as Item[] }
  }
  const labels = (items: Item[]): string[] => items.map((i) => i.label).filter((l): l is string => !!l)

  test('Restart to update shows only while an update is ready and no lesson runs, just above Quit', async () => {
    makeApp({ inApplications: false }) // the live instance: can't update itself
    const l = setupLaunch()
    assert.ok(!labels(l.tray()).includes('Restart to update'))
    const a = makeApp()
    await toReady(a)
    assert.deepEqual(labels(l.tray()).slice(-2), ['Restart to update', 'Quit miyagi'], 'the menu rebuilt when it became ready')
    l.emit({ type: 'lesson.ready', payload: { lesson: { id: 'x' } } })
    assert.ok(!labels(l.tray()).includes('Restart to update'), 'never mid-lesson')
    l.emit({ type: 'lesson.ended', payload: { reason: 'stopped' } })
    const item = l.tray().find((i) => i.label === 'Restart to update')
    assert.ok(item)
    item.click!()
    assert.equal(a.spawned.length, 1)
    assert.equal(a.spawned[0].args[5], '1', 'relaunch on')
  })
})

// ---- which island card (store.ts wantsCard / wantsReady) --------------------------------------------------------------

describe('which island card', () => {
  const now = 1_000_000
  const latest = { version: '0.2.0', notes: [], host: 'github.com' }
  const v = (over: Partial<UpdateView>): UpdateView => ({ phase: 'available', current: '0.1.1', os: 'mac', auto: { on: true, able: false }, latest, ...over })
  test('a copy that cannot update itself, or auto off: the check-only offer, as before', () => {
    assert.equal(cardWanted(v({}), false, now), true)
    assert.equal(cardWanted(v({ auto: { on: false, able: true } }), false, now), true)
    assert.equal(cardWanted(v({ snoozedUntil: now + 1 }), false, now), false, 'Later')
    assert.equal(cardWanted(v({ snoozedUntil: now + 1 }), true, now), true, 'the steps the learner asked for stay')
    assert.equal(cardWanted(v({ latest: undefined, phase: 'current' }), false, now), false)
    assert.equal(readyWanted(v({}), false, now), false)
  })
  test('downloading: no card at all; ready: the ready card only', () => {
    const auto = { on: true, able: true }
    assert.equal(cardWanted(v({ phase: 'downloading', auto }), false, now), false)
    assert.equal(readyWanted(v({ phase: 'downloading', auto }), false, now), false)
    const ready = v({ phase: 'ready', auto, ready: { version: '0.2.0', notes: [] } })
    assert.equal(cardWanted(ready, false, now), false)
    assert.equal(readyWanted(ready, false, now), true)
    assert.equal(readyWanted({ ...ready, snoozedUntil: now + 1 }, false, now), false, 'Later and Esc: 24 h')
    assert.equal(readyWanted({ ...ready, snoozedUntil: now - 1 }, false, now), true)
    assert.equal(readyWanted(ready, true, now), false, 'never both cards')
    assert.equal(readyWanted({ ...ready, ready: undefined }, false, now), false)
  })
})

// ---- words and the brand grep ---------------------------------------------------------------------------------------

describe('words', () => {
  const lines = (): string[] => {
    const view = (over: Partial<UpdateView>): UpdateView => ({ phase: 'idle', current: '0.1.1', os: 'mac', auto: { on: true, able: true }, ...over })
    const latest = { version: '0.1.469', notes: [], host: 'github.com' }
    const phases: UpdateView[] = [
      view({}),
      view({ phase: 'checking' }),
      view({ phase: 'current' }),
      view({ phase: 'failed' }),
      view({ phase: 'available', latest }),
      view({ phase: 'downloading', latest }),
      view({ phase: 'ready', latest, ready: { version: '0.1.469', notes: [] } })
    ]
    return [READY_COPY.failed, NOTICE_COPY.text, AUTO_COPY.caption, AUTO_COPY.label, ...Object.values(AUTO_WHY), ...phases.map((v) => updatesLine(v).caption)]
  }

  test('the ready card: title and body together at most 12 words; every other line too', () => {
    assert.ok(words(READY_COPY.title) + words(READY_COPY.body) <= 12, `${READY_COPY.title} ${READY_COPY.body}`)
    // After a refused Restart the card shows the title with `failed` in place of the body.
    assert.ok(words(READY_COPY.title) + words(READY_COPY.failed) <= 12, `${READY_COPY.title} ${READY_COPY.failed}`)
    for (const l of lines()) assert.ok(words(l) <= 12, l)
  })

  test('the captions by phase', () => {
    const v = (over: Partial<UpdateView>): UpdateView => ({ phase: 'idle', current: '0.1.1', os: 'mac', auto: { on: true, able: true }, ...over })
    const latest = { version: '0.2.0', notes: [], host: 'github.com' }
    assert.deepEqual(updatesLine(v({ phase: 'checking' })), { caption: 'Checking…' })
    assert.deepEqual(updatesLine(v({ phase: 'current' })), { caption: 'You have the latest miyagi.' })
    assert.deepEqual(updatesLine(v({ phase: 'downloading', latest })), { caption: 'Downloading miyagi 0.2.0…' })
    assert.deepEqual(updatesLine(v({ phase: 'ready', latest, ready: { version: '0.2.0', notes: [] } })), { caption: 'miyagi 0.2.0 is ready. Restart to finish.', action: 'restart' })
    assert.deepEqual(updatesLine(v({ phase: 'available', latest })), { caption: 'miyagi 0.2.0 is ready.', action: 'download' })
    assert.deepEqual(updatesLine(v({ phase: 'failed' })), { caption: "Couldn't check. Try again later." })
    assert.deepEqual(updatesLine(v({ phase: 'current' }), true), { caption: 'Checking…' })
  })

  test('calm and lowercase: no capital M, no exclamation mark, no em dash', () => {
    for (const l of [READY_COPY.title, READY_COPY.body, ...lines()]) {
      assert.doesNotMatch(l, /\bMiyagi\b/, l)
      assert.doesNotMatch(l, /[!\u2014]/, l)
    }
  })
})

describe('the brand grep over this lane', () => {
  const FILES = [
    'renderer/src/features/updates/Card.tsx',
    'renderer/src/features/updates/HomeNotice.tsx',
    'renderer/src/features/updates/Settings.tsx',
    'renderer/src/features/updates/index.tsx',
    'renderer/src/features/updates/install.ts',
    'renderer/src/features/updates/store.ts',
    'renderer/src/features/updates/web.ts',
    'main/features/updates.ts',
    'main/features/updates/download.ts',
    'main/features/updates/exec.ts',
    'main/features/updates/host.ts',
    'main/features/updates/live.ts',
    'main/features/updates/stage.ts'
  ]
  const read = (f: string): string => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
  /** The string literals of a source file (good enough here: none of these files has a quote inside a regex). */
  const strings = (src: string): string[] => [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '')

  test('no hex colors, no Cursor, no raw HTML, no hand-typed keycaps, no em dash', () => {
    for (const f of FILES) {
      const src = read(f)
      assert.doesNotMatch(src, /(?<![\w&])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/, `${f}: a hex color`)
      assert.doesNotMatch(src, /\bCursor\b/, f)
      assert.doesNotMatch(src, /dangerouslySetInnerHTML/, f)
      assert.doesNotMatch(src, /[\u2318\u2325\u2303\u21e7]|\b(?:Cmd|Ctrl|Option)\+/, `${f}: a hand-typed keycap`)
      assert.doesNotMatch(src, /\u2014/, `${f}: an em dash`)
    }
  })

  test('the product is lowercase in every string (file names like Miyagi-Mac.dmg aside)', () => {
    for (const f of FILES) for (const s of strings(read(f))) assert.doesNotMatch(s, /\bMiyagi\b(?!-(?:Mac|Windows))/, `${f}: ${s}`)
  })

  test('no hue for update states: the cards, notice and rows use no status or pastel color', () => {
    for (const f of ['renderer/src/features/updates/Card.tsx', 'renderer/src/features/updates/HomeNotice.tsx', 'renderer/src/features/updates/Settings.tsx']) {
      assert.doesNotMatch(read(f), /\b(?:green|amber|pastel|tone|kindTone|actionTone|status\.)\b/, f)
    }
  })

  test('one primary per surface: the ready card has one PrimaryButton; the notice and Settings none', () => {
    const card = read('renderer/src/features/updates/Card.tsx')
    const ready = card.slice(card.indexOf('export function ReadyCard'))
    assert.equal((ready.match(/<PrimaryButton\b/g) ?? []).length, 1)
    assert.doesNotMatch(read('renderer/src/features/updates/HomeNotice.tsx'), /PrimaryButton/)
    assert.doesNotMatch(read('renderer/src/features/updates/Settings.tsx'), /PrimaryButton/)
  })
})

describe('locate (host.ts)', () => {
  test('a miyagi.app that is a link to a copy elsewhere is not in Applications', async () => {
    const { symlinkSync } = await import('node:fs')
    const { locate } = await import('../src/main/features/updates/host')
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'miyagi-locate-')))
    roots.push(root)
    const real = join(root, 'Downloads', 'miyagi.app')
    makeBundle(real, '0.1.1')
    mkdirSync(join(root, 'Applications'))
    symlinkSync(real, join(root, 'Applications', 'miyagi.app'))
    const allowed = [join(root, 'Applications', 'miyagi.app')]
    const linked = locate(join(root, 'Applications', 'miyagi.app', 'Contents', 'MacOS', 'miyagi'), allowed)
    assert.equal(linked.bundle, real)
    assert.ok(!linked.allowed.includes(real))
    const direct = locate(join(real, 'Contents', 'MacOS', 'miyagi'), [real])
    assert.deepEqual(direct, { bundle: real, allowed: [real], writable: true })
  })
})

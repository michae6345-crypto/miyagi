/**
 * "The app closes unexpectedly" (lane michael/app-crash-close, Nov 28), offline: no Electron, no window, no network.
 *   1. features/crashLog.ts: the main log's breadcrumbs (start, the last run that never quit, windows and child
 *      processes gone, main errors, stalls, who asked to quit), every line scrubbed
 *   2. features/launch.ts: opening miyagi again brings back overlays someone hid (Eyuel: "the whole thing just closed")
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { crashReportsSince, crumb, ipsSummary, lastRun, quitCaller, quitFor, routeOf, startCrashLog, STALL_MS } from '../src/main/features/crashLog'
import launch from '../src/main/features/launch'
import { overlaysHidden, setOverlaysHidden } from '../src/main/overlayHide'
import { trays } from './fakes/electron'
import type { MainContext } from '../src/main/context'

const PACKAGED_STACK = '/Applications/miyagi.app/Contents/Resources/app.asar/out/main/index.js'

describe('who asked to quit (a stack taken in before-quit)', () => {
  test('our code: its function and file:line, never the full path', () => {
    const stack = [
      'Error',
      `    at App.<anonymous> (${PACKAGED_STACK}:5001:20)`,
      '    at App.emit (node:events:519:28)',
      `    at click (${PACKAGED_STACK}:1234:56)`,
      '    at MenuItem.click (node:electron/js2c/browser_init:2:9000)'
    ].join('\n')
    assert.equal(quitCaller(stack), 'click (index.js:1234)')
  })
  test("a timer's callback is still ours (Node's own timer frames are skipped)", () => {
    const stack = ['Error', '    at App.<anonymous> (/x/index.js:1:1)', '    at App.emit (node:events:519:28)', '    at Timeout._onTimeout (/Users/someone/miyagi/out/main/index.js:77:9)', '    at listOnTimeout (node:internal/timers:588:17)'].join('\n')
    const who = quitCaller(stack)
    assert.equal(who, 'Timeout._onTimeout (index.js:77)')
    assert.ok(!who.includes('/Users/'))
  })
  test("Electron's own code (the app menu's Quit) and no JS caller at all (macOS)", () => {
    const menu = ['Error', '    at App.<anonymous> (/x/index.js:1:1)', '    at App.emit (node:events:519:28)', '    at Object.appMethod (node:electron/js2c/browser_init:2:5)'].join('\n')
    assert.match(quitCaller(menu), /app menu/)
    const native = ['Error', '    at App.<anonymous> (/x/index.js:1:1)', '    at App.emit (node:events:519:28)'].join('\n')
    assert.match(quitCaller(native), /^not miyagi's code: ⌘Q/)
    assert.equal(quitCaller(undefined), 'unknown')
  })
})

describe('the last run in main.log', () => {
  const T = '2026-11-29T02:50:58.000Z'
  test('a run that wrote a quit line ended', () => {
    const tail = [`${T} 500 start v0.1.1 packaged macOS 26.6 (arm64)`, `${T} 500 window gone: overlay crashed (exit 11)`, `${T} 500 quit: the quit key Control+Alt+Q`].join('\n')
    assert.deepEqual(lastRun(tail), { pid: 500, at: T, packaged: true, ended: true })
  })
  test("a run with no quit line of its own did not (another pid's quit doesn't count)", () => {
    const tail = [`${T} 400 start v0.1.1 packaged macOS`, `${T} 400 quit: macOS`, `${T} 500 start v0.1.1 dev macOS`, `${T} 400 quit: late line`].join('\n')
    assert.deepEqual(lastRun(tail), { pid: 500, at: T, packaged: false, ended: false })
    assert.equal(lastRun(''), undefined)
  })
})

describe('macOS crash reports', () => {
  const header = JSON.stringify({ app_name: 'miyagi', timestamp: '2026-11-29 00:27:26.00 -0800', bug_type: '309', name: 'miyagi' })
  const body = JSON.stringify({
    procName: 'miyagi',
    exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' },
    termination: { indicator: 'Trace/BPT trap: 5' },
    asi: { 'Electron Framework': ["GPU process isn't usable. Goodbye."] }
  })
  test('exception, signal and the last words, from an .ips', () => {
    assert.equal(ipsSummary(`${header}\n${body}`), `miyagi: EXC_BREAKPOINT SIGTRAP, "GPU process isn't usable. Goodbye."`)
    assert.equal(ipsSummary('not json\n{'), undefined)
    assert.equal(ipsSummary('one line only'), undefined)
  })
  test("only miyagi's reports, newer than the run, newest first", () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-ips-'))
    try {
      const old = join(dir, 'miyagi-2026-11-20-101010.ips')
      writeFileSync(old, `${header}\n${body}`)
      utimesSync(old, new Date('2026-11-20T10:10:10Z'), new Date('2026-11-20T10:10:10Z'))
      writeFileSync(join(dir, 'miyagi Helper (Renderer)-2026-11-29-030000.ips'), `${header}\n${body}`)
      writeFileSync(join(dir, 'boringNotch-2026-11-28-002726.ips'), `${header}\n${body}`)
      const lines = crashReportsSince(dir, Date.parse('2026-11-28T00:00:00Z'))
      assert.equal(lines.length, 1)
      assert.match(lines[0], /^macOS crash report miyagi Helper \(Renderer\)-2026-11-29-030000\.ips: miyagi: EXC_BREAKPOINT SIGTRAP/)
      assert.deepEqual(crashReportsSince(join(dir, 'missing'), 0), [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('a route, never a URL', () => {
  assert.equal(routeOf('http://127.0.0.1:51234/index.html#/overlay'), 'overlay')
  assert.equal(routeOf('data:text/html;charset=utf-8,%3C!doctype'), 'splash')
  assert.equal(routeOf(''), 'window')
})

describe('the main log', () => {
  let dir: string
  let logFile: string
  let app: EventEmitter & { getVersion(): string; isPackaged: boolean }
  let proc: EventEmitter & { pid: number }
  let power: EventEmitter
  let clock: number
  let tick: () => void
  let stop: () => void
  let run: () => void
  const lines = (): string[] => readFileSync(logFile, 'utf8').trim().split('\n')

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'miyagi-crashlog-'))
    logFile = join(dir, 'main.log')
    app = Object.assign(new EventEmitter(), { getVersion: () => '0.1.1', isPackaged: true })
    proc = Object.assign(new EventEmitter(), { pid: 777 })
    power = new EventEmitter()
    clock = 1_000_000
  })
  afterEach(() => {
    stop?.()
    rmSync(dir, { recursive: true, force: true })
  })
  const start = (o: { alive?: boolean; reportsDir?: string; secondCopy?: boolean } = {}): void => {
    stop = startCrashLog({
      app,
      proc,
      power,
      logFile,
      reportsDir: o.reportsDir,
      system: 'macOS 26.6 (arm64)',
      now: () => Date.parse('2026-11-29T03:00:00Z'),
      mono: () => clock,
      alive: () => o.alive ?? false,
      every: (fn) => {
        tick = fn
        return () => undefined
      },
      later: (fn) => (run = fn),
      secondCopy: () => o.secondCopy ?? false
    })
  }

  test('start, then every event as one scrubbed line; a crumb before the start waits for it', () => {
    start()
    crumb('recover: reloading overlay (crashed)')
    run()
    app.emit('render-process-gone', {}, { getURL: () => 'http://127.0.0.1:5000/index.html#/overlay' }, { reason: 'crashed', exitCode: 11 })
    app.emit('render-process-gone', {}, { getURL: () => 'x' }, { reason: 'clean-exit', exitCode: 0 })
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 5 })
    const err = new Error('boom at /Users/someone/secret with sk-ant-api03-abcdefghijklmnop')
    proc.emit('uncaughtExceptionMonitor', err, 'unhandledRejection')
    const got = lines()
    assert.match(got[0], /^2026-11-29T03:00:00\.000Z 777 start v0\.1\.1 packaged macOS 26\.6 \(arm64\)$/)
    assert.match(got[1], / 777 recover: reloading overlay \(crashed\)$/)
    assert.match(got[2], / 777 window gone: overlay crashed \(exit 11\)$/)
    assert.match(got[3], / 777 GPU process gone: crashed \(exit 5\)$/)
    assert.match(got[4], / 777 main error \(unhandledRejection\): Error: boom at ~\/secret with \[key\]/)
    assert.equal(got.length, 5, 'a clean exit is not a line')
    assert.ok(!readFileSync(logFile, 'utf8').includes('/Users/'))
  })

  test('quit: the reason quitFor gave, else the caller, else macOS', () => {
    start()
    run()
    let quits = 0
    quitFor('the quit key Control+Alt+Q', () => {
      quits++
      app.emit('before-quit')
    })
    app.emit('before-quit') // no reason left: a JS frame from this test file, or macOS
    assert.equal(quits, 1)
    const got = lines()
    assert.match(got[1], / 777 quit: the quit key Control\+Alt\+Q$/)
    assert.match(got[2], / 777 quit: /)
    assert.equal(lastRun(readFileSync(logFile, 'utf8'))?.ended, true)
  })

  test('a last run that never quit is named, with its crash report; a live one or one that quit is not', () => {
    const reports = join(dir, 'DiagnosticReports')
    const prev = '2026-11-29T02:50:58.000Z'
    writeFileSync(logFile, `${prev} 500 start v0.1.1 packaged macOS 26.6 (arm64)\n${prev} 500 overlays hidden\n`)
    mkdirSync(reports)
    writeFileSync(join(reports, 'miyagi-2026-11-29-030000.ips'), `${JSON.stringify({ app_name: 'miyagi', bug_type: '309' })}\n${JSON.stringify({ exception: { type: 'EXC_BAD_ACCESS', signal: 'SIGSEGV' } })}`)
    start({ reportsDir: reports })
    run()
    const got = lines()
    assert.match(got[2], / 777 start /)
    assert.match(got[3], / 777 last run \(pid 500, started 2026-11-29T02:50:58\.000Z\) ended without a quit/)
    assert.match(got[4], / 777 macOS crash report miyagi-2026-11-29-030000\.ips: miyagi: EXC_BAD_ACCESS SIGSEGV$/)

    // Still running (a second copy's first run), or a dev run stopped with Ctrl+C: not called a crash.
    for (const [line, alive] of [[`${prev} 500 start v0.1.1 packaged macOS`, true], [`${prev} 500 start v0.1.1 dev macOS`, false]] as const) {
      writeFileSync(logFile, `${line}\n`)
      stop()
      start({ alive })
      run()
      assert.equal(lines().filter((l) => l.includes('ended without a quit')).length, 0, line)
    }
  })

  test('a second copy that is on its way out writes nothing', () => {
    start({ secondCopy: true })
    run()
    crumb('anything')
    assert.throws(() => readFileSync(logFile, 'utf8'))
  })

  test('a stall while awake is a line; a sleep is not', () => {
    start()
    run()
    clock += 1000
    tick()
    clock += STALL_MS + 4000
    tick()
    power.emit('suspend')
    clock += 60_000
    tick()
    power.emit('resume')
    clock += 1000
    tick()
    const stalls = lines().filter((l) => l.includes('stalled'))
    assert.equal(stalls.length, 1)
    assert.match(stalls[0], /main stalled 12 s$/)
  })
})

describe('opening miyagi again brings hidden overlays back (features/launch.ts)', () => {
  const ENV = ['MIYAGI_SKIP_ONBOARDING', 'MIYAGI_QUIET_LAUNCH'] as const
  let before: Partial<Record<(typeof ENV)[number], string>>
  beforeEach(() => {
    before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
    process.env.MIYAGI_SKIP_ONBOARDING = '1' // the gate is open
    process.env.MIYAGI_QUIET_LAUNCH = '1' // no cold-launch home: only what the test fires
  })
  afterEach(() => {
    for (const k of ENV) {
      if (before[k] === undefined) delete process.env[k]
      else process.env[k] = before[k]
    }
    setOverlaysHidden(false)
  })

  const setUp = (): Map<string, () => void> => {
    const on = new Map<string, () => void>()
    const win = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: () => undefined, once: () => undefined }
    const ctx = {
      app: {
        isPackaged: false,
        requestSingleInstanceLock: () => true,
        getLoginItemSettings: () => ({ wasOpenedAtLogin: false }),
        focus: () => undefined,
        quit: () => undefined,
        exit: () => undefined,
        on: (ev: string, fn: () => void) => void on.set(ev, fn)
      },
      platform: { os: 'mac', accelerators: { launcher: 'Alt+Space' } },
      overlay: { isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }), webContents: { isLoading: () => false, once: () => undefined, send: () => undefined } },
      launcher: { isDestroyed: () => false, isVisible: () => false },
      handle: () => undefined,
      openWindow: () => win,
      appWindow: () => undefined
    } as unknown as MainContext
    launch.setup(ctx)
    return on
  }

  test('the Dock, Finder or Spotlight (activate) and a second launch', () => {
    const on = setUp()
    for (const ev of ['activate', 'second-instance']) {
      setOverlaysHidden(true)
      on.get(ev)?.()
      assert.equal(overlaysHidden(), false, ev)
    }
  })

  test("the menu bar's Open miyagi", () => {
    setUp()
    setOverlaysHidden(true)
    const open = (trays.at(-1)?.menu?.items ?? []).find((i) => i.label === 'Open miyagi')
    assert.ok(open?.click, 'the menu has Open miyagi')
    open.click()
    assert.equal(overlaysHidden(), false)
  })
})

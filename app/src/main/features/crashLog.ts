/**
 * Crash breadcrumbs (lane michael/app-crash-close, Nov 28). Offline only: one line per event in the main log,
 * ~/Library/Logs/miyagi/main.log (rotated at 512 KB like island.log). Nothing here touches the network.
 *
 * Why: a packaged app has no console, and five tester reports of "the app just closed" left nothing to read. A crash,
 * a quit and overlays someone hid all looked the same. Each line is `<time> <pid> <text>`:
 *
 *   start v0.1.1 packaged macOS 26.6 (arm64)       once per run, a moment after the features load (never by a second
 *                                                  copy that lost the single-instance lock and exits)
 *   last run (pid N, started T) ended without a quit   the next launch, when that packaged run wrote no quit line: a
 *                                                  crash, a Force Quit or power loss. Then the newest macOS crash
 *                                                  reports for miyagi since T (file name, exception, signal, the
 *                                                  crash's own one-line reason)
 *   window gone: <route> <reason> (exit N)         render-process-gone (features/recover.ts reloads it in place)
 *   <type> process gone: <reason> (exit N)         child-process-gone (GPU, network, utility)
 *   main error (<origin>): <Name>: <message>       uncaught exception or unhandled rejection, observed only
 *                                                  (uncaughtExceptionMonitor: Electron's own handling is unchanged)
 *   main stalled N s                               the main process ran nothing for N s while awake: a system prompt
 *                                                  that blocks it (the Keychain's "miyagi Safe Storage"), or a hang
 *   quit: <why>                                    before-quit: quitFor(reason), else the code that called app.quit(),
 *                                                  else macOS or the app menu (⌘Q, the Dock's Quit, Quit & Reopen,
 *                                                  a restart or log out)
 *   macOS is shutting down                         powerMonitor 'shutdown'
 * Other features add their own with crumb(text) (recover.ts: reloads, engine restarts; overlay-hide.ts: hidden/shown).
 *
 * Every line is scrubbed (features/errors/scrub.ts: keys, tokens, emails, home paths), one line, capped.
 * UNVERIFIED in a running app (offline lane: never launched); the logic is tested in test/crashLog.test.ts.
 */
import { app, powerMonitor } from 'electron'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { arch, homedir } from 'node:os'
import { basename, join } from 'node:path'
import { scrub } from '../../renderer/src/features/errors/scrub'
import { defineMainFeature } from '../context'
import { appendRotating } from './islandDiag'

const MAX_LINE = 300
/** The main process ran nothing for this long while awake: worth a line. */
export const STALL_MS = 8_000
const TICK_MS = 1_000
/** How much of the end of main.log the previous-run check reads. */
const TAIL_BYTES = 64 * 1024
/** macOS crash reports named in one launch, newest first. */
const MAX_REPORTS = 3

// ---- crumb(): any feature, any time -----------------------------------------------------------------------------------

let sink: ((text: string) => void) | undefined
/** Lines from before the log is open (features that load first), written once it is. */
const early: { at: number; text: string }[] = []
let quitReason: string | undefined

/** One line, scrubbed and capped. */
export function oneLine(text: string): string {
  return scrub(String(text).replace(/\s+/g, ' ').trim(), MAX_LINE)
}

/** Add a line to the main log (buffered until the log is open; never throws). */
export function crumb(text: string): void {
  const t = oneLine(text)
  if (!t) return
  if (sink) return sink(t)
  if (early.length < 50) early.push({ at: Date.now(), text: t })
}

/** Quit, saying why in the main log (index.ts: the quit key, every window closed). */
export function quitFor(reason: string, quit: () => void = () => app.quit()): void {
  quitReason ??= oneLine(reason)
  quit()
}

// ---- pure helpers (tested) --------------------------------------------------------------------------------------------

const FRAME = /^\s*at (?:(.*?) \()?(.+?):(\d+):\d+\)?\s*$/

/**
 * Who asked to quit, from a stack taken inside the before-quit listener (Electron's Browser::Quit emits it synchronously
 * from app.quit()). The frames after the EventEmitter's own emit are the caller's: our code (function and file:line,
 * never a full path), Electron's own (its app menu), or none at all (macOS asked). The busiest quit paths say why with
 * quitFor() instead, so they never depend on this.
 */
export function quitCaller(stack: string | undefined): string {
  const lines = String(stack ?? '').split('\n')
  const emit = lines.findIndex((l) => /\bemit \(node:events/.test(l))
  if (emit < 0) return 'unknown'
  for (const l of lines.slice(emit + 1)) {
    const m = FRAME.exec(l)
    if (!m) continue
    const [, fn, file, line] = m
    if (/^node:(?!electron)/.test(file)) continue // Node's own plumbing (timers, events)
    if (/node:electron|electron\/js2c/.test(file)) return "Electron's app menu (Quit miyagi, ⌘Q)"
    return `${fn || 'anonymous'} (${basename(file)}:${line})`
  }
  return "not miyagi's code: ⌘Q, the Dock's Quit, Quit & Reopen, a restart or log out"
}

export type RunInfo = { pid: number; at: string; packaged: boolean; ended: boolean }

/** The last run in a main.log tail: its start line, and whether that same pid wrote a quit line after it. */
export function lastRun(tail: string): RunInfo | undefined {
  const lines = tail.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(\S+) (\d+) start (.*)$/.exec(lines[i])
    if (!m) continue
    const pid = Number(m[2])
    const ended = lines.slice(i + 1).some((l) => {
      const q = /^\S+ (\d+) (quit|exit)\b/.exec(l)
      return !!q && Number(q[1]) === pid
    })
    return { pid, at: m[1], packaged: /\bpackaged\b/.test(m[3]), ended }
  }
  return undefined
}

/** One macOS crash report (.ips: a JSON header line, then a JSON body) as "<process>: <exception> <signal> <reason>". */
export function ipsSummary(text: string): string | undefined {
  const nl = text.indexOf('\n')
  if (nl < 0) return undefined
  try {
    const head = JSON.parse(text.slice(0, nl)) as { app_name?: unknown; name?: unknown; bug_type?: unknown }
    const body = JSON.parse(text.slice(nl + 1)) as {
      procName?: unknown
      exception?: { type?: unknown; signal?: unknown }
      termination?: { indicator?: unknown }
      asi?: Record<string, unknown>
    }
    const str = (v: unknown): string => (typeof v === 'string' ? v : '')
    const proc = str(body.procName) || str(head.app_name) || str(head.name) || 'miyagi'
    const exc = [str(body.exception?.type), str(body.exception?.signal)].filter(Boolean).join(' ')
    // Application-specific info: Chromium's last words ("GPU process isn't usable. Goodbye.", a CHECK failure).
    const asi = Object.values(body.asi ?? {})
      .flat()
      .find((v): v is string => typeof v === 'string' && !!v.trim())
    const why = asi ? `"${asi.trim().slice(0, 120)}"` : str(body.termination?.indicator)
    const out = [exc || `bug type ${str(head.bug_type) || '?'}`, why].filter(Boolean).join(', ')
    return oneLine(`${proc}: ${out}`)
  } catch {
    return undefined
  }
}

/** miyagi's crash reports in a DiagnosticReports folder written after `sinceMs`, newest first. */
export function crashReportsSince(dir: string, sinceMs: number, max = MAX_REPORTS): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const found: { name: string; at: number }[] = []
  for (const name of names) {
    if (!/^miyagi/i.test(name) || !/\.(ips|crash)$/i.test(name)) continue
    try {
      const at = statSync(join(dir, name)).mtimeMs
      if (at >= sinceMs) found.push({ name, at })
    } catch {
      /* gone meanwhile */
    }
  }
  return found
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map(({ name }) => {
      let summary: string | undefined
      try {
        summary = ipsSummary(readFileSync(join(dir, name), 'utf8'))
      } catch {
        /* unreadable: the name alone */
      }
      return oneLine(`macOS crash report ${name}${summary ? `: ${summary}` : ''}`)
    })
}

/** The route of one of our windows from its URL (`…/index.html#/overlay` → overlay), never the URL itself. */
export function routeOf(url: string): string {
  const hash = /#\/?([A-Za-z0-9/_-]{1,40})/.exec(url)?.[1]
  if (hash) return hash
  return url.startsWith('data:') ? 'splash' : 'window'
}

// ---- the log ----------------------------------------------------------------------------------------------------------

type Emitter = { on(event: string, fn: (...args: never[]) => void): unknown }

export type CrashLogDeps = {
  app: Emitter & { getVersion(): string; isPackaged: boolean }
  proc: Emitter & { pid: number }
  power?: Emitter
  logFile: string
  /** ~/Library/Logs/DiagnosticReports (macOS); absent: no report lookup. */
  reportsDir?: string
  system: string
  now?: () => number
  /** A clock that stops while the Mac sleeps (performance.now on macOS), for stalls: a sleep is not a stall. */
  mono?: () => number
  /** Is that process still running (a second copy's first run is not over). */
  alive?: (pid: number) => boolean
  /** Run fn every ms; returns a stop. */
  every?: (fn: () => void, ms: number) => () => void
  /** Run fn once the features have loaded (a second copy is on its way out by then). */
  later?: (fn: () => void) => void
  /** This is a second copy that lost the single-instance lock and is exiting (features/launch.ts, windows.ts). */
  secondCopy?: () => boolean
  readTail?: (file: string) => string
}

function aliveByPid(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException | undefined)?.code === 'EPERM'
  }
}

function tailOf(file: string): string {
  try {
    const all = readFileSync(file, 'utf8')
    return all.length > TAIL_BYTES ? all.slice(-TAIL_BYTES) : all
  } catch {
    return ''
  }
}

/** Open the main log and hook every breadcrumb. Returns a stop (tests). */
export function startCrashLog(d: CrashLogDeps): () => void {
  const now = d.now ?? Date.now
  const pid = d.proc.pid
  const write = (text: string, at = now()): void => appendRotating(d.logFile, `${new Date(at).toISOString()} ${pid} ${text}`)

  d.app.on('render-process-gone', (_e: unknown, wc: { getURL?: () => string } | undefined, det: { reason?: string; exitCode?: number }) => {
    if (det?.reason === 'clean-exit') return
    let url = ''
    try {
      url = wc?.getURL?.() ?? ''
    } catch {
      /* destroyed */
    }
    crumb(`window gone: ${routeOf(url)} ${det?.reason ?? '?'} (exit ${det?.exitCode ?? '?'})`)
  })
  d.app.on('child-process-gone', (_e: unknown, det: { type?: string; reason?: string; exitCode?: number; name?: string }) => {
    if (det?.reason === 'clean-exit') return
    crumb(`${det?.type ?? 'child'} process gone: ${det?.reason ?? '?'} (exit ${det?.exitCode ?? '?'})${det?.name ? ` ${det.name}` : ''}`)
  })
  d.proc.on('uncaughtExceptionMonitor', (err: unknown, origin: unknown) => {
    const e = err instanceof Error ? err : undefined
    const frame = e?.stack?.split('\n').find((l) => FRAME.test(l))
    const where = frame ? FRAME.exec(frame) : null
    const at = where ? ` at ${where[1] || 'anonymous'} (${basename(where[2])}:${where[3]})` : ''
    crumb(`main error (${String(origin ?? 'uncaughtException')}): ${e ? `${e.name}: ${e.message}` : String(err)}${at}`)
  })
  d.app.on('before-quit', () => {
    const why = quitReason ?? quitCaller(new Error().stack)
    quitReason = undefined
    crumb(`quit: ${why}`)
  })
  d.power?.on('shutdown', () => crumb('macOS is shutting down, restarting or logging out'))

  // Main stalls: a 1 s tick that runs late by STALL_MS on a clock that doesn't count sleep (and never across one).
  const mono = d.mono ?? (() => performance.now())
  let last = mono()
  let asleep = false
  d.power?.on('suspend', () => (asleep = true))
  d.power?.on('resume', () => {
    asleep = false
    last = mono()
  })
  const every =
    d.every ??
    ((fn: () => void, ms: number) => {
      const t = setInterval(fn, ms)
      t.unref?.()
      return () => clearInterval(t)
    })
  const stopTick = every(() => {
    const t = mono()
    const gap = t - last
    last = t
    if (!asleep && gap >= STALL_MS) crumb(`main stalled ${Math.round(gap / 1000)} s`)
  }, TICK_MS)

  // The start line and the previous run, once every feature has loaded (and launch.ts has told a second copy to go).
  const later = d.later ?? ((fn: () => void) => void setImmediate(fn))
  later(() => {
    if (d.secondCopy?.()) return
    const prev = lastRun((d.readTail ?? tailOf)(d.logFile))
    const alive = d.alive ?? aliveByPid
    const lines: string[] = [`start v${d.app.getVersion()} ${d.app.isPackaged ? 'packaged' : 'dev'} ${d.system}`]
    // A dev run (npm run dev) stopped with Ctrl+C never quits either: only a packaged run is called out.
    if (prev && prev.packaged && !prev.ended && prev.pid !== pid && !alive(prev.pid)) {
      lines.push(`last run (pid ${prev.pid}, started ${prev.at}) ended without a quit: a crash, a Force Quit or power loss`)
      const since = Date.parse(prev.at)
      if (d.reportsDir && Number.isFinite(since)) lines.push(...crashReportsSince(d.reportsDir, since))
    }
    for (const l of lines) write(oneLine(l))
    for (const e of early.splice(0)) write(e.text, e.at)
    sink = (text) => write(text)
  })
  return () => {
    stopTick()
    sink = undefined
  }
}

function systemLabel(): string {
  if (process.platform === 'darwin') return `macOS ${process.getSystemVersion?.() ?? '?'} (${arch()})`
  return `${process.platform} (${arch()})`
}

export default defineMainFeature({
  id: 'crash-log',
  setup() {
    try {
      startCrashLog({
        app,
        proc: process,
        power: powerMonitor,
        logFile: join(app.getPath('logs'), 'main.log'),
        reportsDir: process.platform === 'darwin' ? join(homedir(), 'Library', 'Logs', 'DiagnosticReports') : undefined,
        system: systemLabel(),
        // launch.ts (Mac) and windows.ts (packaged Windows) ask for the lock and exit a copy that doesn't get it.
        secondCopy: () => (process.platform === 'darwin' || (process.platform === 'win32' && app.isPackaged)) && !app.hasSingleInstanceLock()
      })
    } catch (err) {
      console.warn('[crash-log] off for this run', err instanceof Error ? err.message : '')
    }
  }
})

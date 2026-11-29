/**
 * Crash recovery (Michael's live test, Sat 3:47 PM: "GPU process exited unexpectedly", then "renderer gone: killed"
 * for overlay / launcher / player, and the app was dead on screen).
 *
 * Electron restarts the GPU process by itself, but a window whose renderer died stays blank until it reloads.
 * So: reload it in place (same window, route and bounds). On load the renderer sends `ui:ready` and main replays
 * the engine log (core), so the lesson, step and cards come back as they were.
 *
 *   app 'render-process-gone' (one of our windows, not a clean exit) → reload after 300 ms, at most 3 times a
 *                                   minute per window, so a renderer that crashes on load can't loop.
 *   app 'child-process-gone' (GPU)  → logged; the renderers it takes down arrive as render-process-gone.
 *
 *   webContents 'did-fail-load' (main frame: the dev server is down, ERR_CONNECTION_REFUSED) → a loud log line and
 *                                   a retry of the same URL every 2 s until it loads (Michael's test 7, item 10: the
 *                                   overlay stayed blank while main lived, a silent failure on stage).
 *
 *   webContents 'unresponsive' → if it hasn't come back after 8 s the renderer is hung: a frozen black pill that
 *                                   grabs the mouse. Reload it (same budget as a crash). 'responsive' cancels.
 *   app 'child-process-gone' (GPU) → every window is repainted (invalidate), and the overlay and launcher reload, since
 *                                   a GPU reset on a transparent macOS window can leave a stale or black frame while
 *                                   the renderer lives.
 *
 * Core logs render-process-gone in dev only; this adds the recovery, in every build.
 *
 * ROADMAP 1.4, reconnect and recovery (a lost socket, an engine crash or a Mac that slept never leaves dead UI):
 *   engine crash          the engine this app started dies while running → localEngine.ts asks the respawn policy and
 *                         starts it again after 0.5 s, 2 s, 5 s (respawn.ts: at most 3 in 3 minutes; then it reports
 *                         the failure and the learner gets Retry). Meanwhile the link holds its failures, so the
 *                         surfaces stay on "reconnecting" instead of the offline card.
 *   engine hung           ours, alive, but the link has been down 30 s (respawn.ts HUNG_MS) while awake → restart it
 *                         (same budget; the clock starts when the link goes down, not on each failed retry). respawn.ts
 *                         superviseEngine, tested offline in test/reconnect.test.ts (with a real link too).
 *   Mac sleep / unlock    index.ts calls engine.wake() (probe an open socket, redial a closed one); here a sleep only
 *                         pauses the hung verdict.
 *   lost socket           engine.ts + heartbeat.ts: protocol pings, a late tick after a sleep probes instead of dropping.
 *   the session           nothing to send: on every connect the engine sends its snapshot. RunGuard (freshStart.ts)
 *                         keeps filtering it across every reconnect and respawn: only this run's lesson comes back.
 *
 * UNVERIFIED: typechecked on Windows, where Smart App Control blocks electron.exe. Check on the Mac by killing a
 * Miyagi renderer ("Miyagi Helper (Renderer)") in Activity Monitor: the window should come back within a second.
 */
import { app, BrowserWindow, powerMonitor, type WebContents } from 'electron'
import { defineMainFeature, type MainContext } from '../context'
import { localEngineChildAlive, localEngineState, restartLocalEngine, setRespawnPolicy } from '../localEngine'
import { superviseEngine } from '../respawn'
import { crumb, routeOf } from './crashLog'

const PER_MS = 60_000
const MAX_RELOADS = 3
const settling = new WeakSet<WebContents>()
/** Set when a window's renderer crashed, hung or failed to load; cleared when it loads or responds again. */
const broken = new WeakSet<WebContents>()
const reloads = new WeakMap<WebContents, number[]>()

function reloadSoon(wc: WebContents, reason: string): void {
  broken.add(wc)
  const now = Date.now()
  const recent = (reloads.get(wc) ?? []).filter((t) => now - t < PER_MS)
  if (recent.length >= MAX_RELOADS) {
    console.error(`[recover] renderer keeps dying (${reason}); not reloading it again for a minute`)
    crumb(`recover: ${routeOfWc(wc)} keeps dying (${reason}); next reload in a minute`)
    // Not for good: a window left blank is worse than one more try once the minute is up.
    if (!settling.has(wc)) {
      settling.add(wc)
      setTimeout(() => {
        settling.delete(wc)
        // Only while still bad: a renderer that recovered must not lose its lesson to a late reload.
        if (!wc.isDestroyed() && broken.has(wc)) reloadSoon(wc, `${reason}, retry`)
      }, PER_MS)
    }
    return
  }
  reloads.set(wc, [...recent, now])
  setTimeout(() => {
    if (wc.isDestroyed()) return
    console.warn(`[recover] renderer gone (${reason}); reloading ${wc.getURL().split('#')[1] ?? ''}`)
    crumb(`recover: reloading ${routeOfWc(wc)} (${reason})`)
    wc.reload()
  }, 300)
}

/** A window's route for the main log (never its URL). */
function routeOfWc(wc: WebContents): string {
  try {
    return routeOf(wc.getURL())
  } catch {
    return 'window'
  }
}

const RETRY_MS = 2_000
/** Chromium's ERR_ABORTED: a navigation replaced by another one (a reload, a hash change), not a failure. */
const ABORTED = -3
const retrying = new WeakSet<WebContents>()

function retryLoad(wc: WebContents, url: string, code: number, desc: string): void {
  if (retrying.has(wc)) return
  retrying.add(wc)
  console.error(`[recover] !!! window failed to load ${url} (${desc}, ${code}); retrying every ${RETRY_MS / 1000} s`)
  setTimeout(() => {
    retrying.delete(wc)
    if (wc.isDestroyed()) return
    wc.loadURL(url).catch(() => undefined) // a new failure arrives as did-fail-load and schedules the next try
  }, RETRY_MS)
}

const HUNG_MS = 8_000
const hung = new WeakMap<WebContents, ReturnType<typeof setTimeout>>()

const watched = new WeakSet<WebContents>()

function watchLoads(win: BrowserWindow): void {
  const wc = win.webContents
  if (watched.has(wc)) return
  watched.add(wc)
  let failed = false
  wc.on('unresponsive', () => {
    broken.add(wc)
    clearTimeout(hung.get(wc))
    hung.set(
      wc,
      setTimeout(() => {
        if (!wc.isDestroyed()) reloadSoon(wc, 'unresponsive')
      }, HUNG_MS)
    )
  })
  wc.on('responsive', () => {
    clearTimeout(hung.get(wc))
    broken.delete(wc)
  })
  win.on('closed', () => clearTimeout(hung.get(wc)))
  wc.on('did-fail-load', (_ev, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === ABORTED || !url) return
    failed = true
    broken.add(wc)
    retryLoad(wc, url, code, desc)
  })
  wc.on('did-finish-load', () => {
    broken.delete(wc)
    if (!failed || retrying.has(wc)) return
    failed = false
    console.warn(`[recover] window loaded again: ${wc.getURL()}`)
  })
}

/** The engine side of recovery (see the header). */
function recoverEngine(ctx: MainContext): void {
  const watch = superviseEngine({
    connected: () => ctx.engine.connected,
    onStatus: (fn) => ctx.engine.onStatus(fn),
    ownEngineAlive: () => localEngineState() === 'running' && localEngineChildAlive(),
    restart: () => void restartLocalEngine(),
    setPolicy: setRespawnPolicy,
    // An engine that died or hung, and what recovery did: in the main log too (features/crashLog.ts).
    warn: (line) => {
      console.warn(line)
      crumb(line)
    },
    error: (line) => {
      console.error(line)
      crumb(line)
    }
  })
  powerMonitor.on('suspend', () => watch.suspend())
  powerMonitor.on('resume', () => watch.resume())
}

export default defineMainFeature({
  id: 'recover',
  setup(ctx) {
    recoverEngine(ctx)
    app.on('render-process-gone', (_e, wc, details) => {
      if (details.reason === 'clean-exit') return
      if (!BrowserWindow.fromWebContents(wc)) return // only our own windows
      reloadSoon(wc, details.reason)
    })
    // The overlay and launcher exist before features load: watch them, and every window made later.
    for (const w of BrowserWindow.getAllWindows()) watchLoads(w)
    app.on('browser-window-created', (_e, win) => watchLoads(win))
    app.on('child-process-gone', (_e, details) => {
      if (details.type !== 'GPU') return
      console.error(`[recover] GPU process gone: ${details.reason} (exit ${details.exitCode})`)
      setTimeout(() => {
        for (const w of BrowserWindow.getAllWindows()) {
          if (w.isDestroyed() || w.webContents.isDestroyed()) continue
          w.webContents.invalidate()
          const route = w.webContents.getURL().split('#')[1] ?? ''
          if (w.isVisible() && (route === '/overlay' || route === '/launcher')) reloadSoon(w.webContents, 'gpu reset')
        }
      }, 800)
    })
  }
})

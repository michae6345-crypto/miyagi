/**
 * Hidden "offline-safe" mode, for a live demo on a network that may drop. Never shown in Settings.
 *
 *   on when   MIYAGI_OFFLINE_SAFE=1 in the app's environment, or the empty file ~/miyagi/offline-safe exists
 *             (the file is for a packaged app opened from Finder, which sees no shell environment)
 *   engine    starts with DEMO=1 (no coach or judge model call leaves the engine; checks still run for real on the
 *             screen) and never with MIYAGI_STAGE (no cued passes)
 *   app       no sign-in wall (the login part of the launch gate is open), no update check, and no "Offline" gate:
 *             the engine gets MIYAGI_NET_PROBE=0 (no network blocker) and the renderer ignores the Mac's own offline
 *             signal (features/offlineSafe.ts, bridge.invoke('offline-safe:get'))
 *
 * It reaches only an engine this app starts (localEngine.ts). With `npm run dev` and an engine in Terminal, start that
 * engine with DEMO=1 MIYAGI_OFFLINE_SAFE=1 MIYAGI_NET_PROBE=0 yourself.
 *
 * Scope: DEMO=1 stubs the lesson, finder and diagrams modules and workspace prep writes no starter files, so this mode
 * is only for the hero lesson "A neural net from scratch" (the curated lesson). Do not use it for anything else.
 *
 * Pure and offline: reads only its arguments and one file's metadata. The flag file must be a regular file owned by
 * this user and not group or world writable (lstat, so a symlink does not count).
 */
import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function offlineSafe(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): boolean {
  if ((env.MIYAGI_OFFLINE_SAFE || '').trim() === '1') return true
  try {
    const st = lstatSync(join(home, 'miyagi', 'offline-safe'))
    const mine = typeof process.getuid !== 'function' || st.uid === process.getuid()
    return st.isFile() && mine && (st.mode & 0o022) === 0
  } catch {
    return false
  }
}

let logged = false
/** Say once, in the main log, that the mode is on (a demo should never be in it by surprise). */
export function logOfflineSafeOnce(on: boolean = offlineSafe()): void {
  if (!on || logged) return
  logged = true
  console.warn('[offline-safe] on: engine runs DEMO=1 (no model calls), no update check, no sign-in wall (age step still applies)')
}

/**
 * The engine env for offline-safe: DEMO=1, MIYAGI_OFFLINE_SAFE=1 and MIYAGI_NET_PROBE=0 added, MIYAGI_STAGE removed. The
 * second flag tells the engine's screen reader never to replay saved screenshots when Screen Recording is missing (a
 * real error instead) and sends every learn to the hero lesson. The third stops the network probe, so the engine never
 * sends the network blocker that turns Check my work into "Check when back online" (a packaged app pins the probe to the
 * cloud, which this mode is for when it can't be reached). Returns `env` itself when the mode is off.
 */
export function withOfflineSafe(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!offlineSafe(env)) return env
  logOfflineSafeOnce(true)
  const out: NodeJS.ProcessEnv = { ...env, DEMO: '1', MIYAGI_OFFLINE_SAFE: '1', MIYAGI_NET_PROBE: '0' }
  delete out.MIYAGI_STAGE
  return out
}

/**
 * Hidden "offline-safe" mode, for a live demo on a network that may drop. Never shown in Settings.
 *
 *   on when   MIYAGI_OFFLINE_SAFE=1 in the app's environment, or the empty file ~/miyagi/offline-safe exists
 *             (the file is for a packaged app opened from Finder, which sees no shell environment)
 *   engine    starts with DEMO=1 (no coach or judge model call leaves the engine; checks still run for real on the
 *             screen) and never with MIYAGI_STAGE (no cued passes)
 *   app       no sign-in wall (the login part of the launch gate is open) and no update check
 *
 * Pure and offline: reads only its arguments and one file's existence.
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function offlineSafe(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): boolean {
  if ((env.MIYAGI_OFFLINE_SAFE || '').trim() === '1') return true
  try {
    return existsSync(join(home, 'miyagi', 'offline-safe'))
  } catch {
    return false
  }
}

/**
 * The engine env for offline-safe: DEMO=1 and MIYAGI_OFFLINE_SAFE=1 added, MIYAGI_STAGE removed. The second flag tells
 * the engine's screen reader never to replay saved screenshots when Screen Recording is missing (a real error instead).
 * Returns `env` itself when the mode is off.
 */
export function withOfflineSafe(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!offlineSafe(env)) return env
  const out: NodeJS.ProcessEnv = { ...env, DEMO: '1', MIYAGI_OFFLINE_SAFE: '1' }
  delete out.MIYAGI_STAGE
  return out
}

/**
 * One miyagi at a time, decided first thing (Dec 19 audit of the first open).
 *
 * The lock used to be taken by features/launch.ts, which loads after setupLocalEngine(): a second copy (the one in the
 * DMG or Downloads while the one in Applications runs, or `open -n`) first reclaimed the running engine's pid file,
 * created windows and started helpers, and only then exited. index.ts now calls claimSingleCopy() at the top of
 * whenReady, before anything else, and a second copy exits there.
 *
 * The second copy hands the first its version and where it runs from (Electron's additionalData). When that copy is
 * newer and is another app on disk (the learner downloaded a new DMG and opened it while the old miyagi ran in the
 * menu bar), the running copy offers to switch (features/launch.ts): it relaunches the newer one as it quits. Before,
 * the old copy just came forward and the new download looked like it did nothing; Finder can't replace a running app
 * and miyagi has no Dock icon to quit it from.
 *
 * Pure apart from the injected app, so test/singleCopy.test.ts runs it in Node.
 */
import { compareSemver } from '../renderer/src/features/updates/manifest'

/** What a copy tells the one already running. */
export type CopyInfo = { version: string; exe: string }

/** The part of Electron's app this needs. */
export type LockApp = {
  requestSingleInstanceLock(additionalData?: Record<string, unknown>): boolean
  exit(code?: number): void
  getVersion(): string
}

const SAFE_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,9}$/
/** A packaged Mac app's binary: an absolute path inside <name>.app/Contents/MacOS, no `..`, no odd characters. */
const MAC_EXE = /^\/(?:[^/\0]+\/)*[^/\0]+\.app\/Contents\/MacOS\/[^/\0]+$/

/**
 * Take the one-copy lock, telling a running copy who we are. false: another copy runs, this one has exited (the
 * caller starts nothing). Only on a Mac (Windows: features/windows.ts takes its own lock).
 */
export function claimSingleCopy(app: LockApp, platform: string, exe: string): boolean {
  if (platform !== 'darwin') return true
  const info: CopyInfo = { version: app.getVersion(), exe }
  if (app.requestSingleInstanceLock(info)) return true
  app.exit(0)
  return false
}

/** The other copy's message, if it is one: anything malformed → undefined. */
export function readCopyInfo(raw: unknown): CopyInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.version !== 'string' || !SAFE_VERSION.test(r.version)) return undefined
  if (typeof r.exe !== 'string' || r.exe.length > 1024 || !MAC_EXE.test(r.exe) || r.exe.split('/').includes('..')) return undefined
  return { version: r.version, exe: r.exe }
}

/**
 * What the running copy does when another one is opened:
 *   'switch'  the other is a newer miyagi somewhere else on disk: offer to relaunch it
 *   'raise'   anything else (the same copy again, an older or equal one, no or bad info): come forward as before
 */
export function handoff(mine: CopyInfo, raw: unknown, exists: (p: string) => boolean): { kind: 'raise' } | { kind: 'switch'; other: CopyInfo } {
  const other = readCopyInfo(raw)
  if (!other || other.exe === mine.exe || !SAFE_VERSION.test(mine.version)) return { kind: 'raise' }
  if (compareSemver(other.version, mine.version) <= 0) return { kind: 'raise' }
  if (!exists(other.exe)) return { kind: 'raise' }
  return { kind: 'switch', other }
}

/** The switch prompt's words (lowercase brand, short). */
export function switchCopy(mine: string, other: string): { message: string; detail: string; switch: string; keep: string } {
  return {
    message: 'A newer miyagi is here',
    detail: `You opened miyagi ${other}. This one is ${mine}. Switch to the new one?`,
    switch: 'Switch',
    keep: 'Not now'
  }
}

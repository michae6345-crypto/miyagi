/**
 * Main-process feature: whatsnew (agents/whats-new.md). A "What's new" log fed by the release notes, and when the
 * one-time card after an update is wanted.
 *
 *   Feed: updates/live.ts onReleaseRead (every release the update check reads, newer or not, and a staged one at
 *         launch). Its notes are manifest.ts cleanNotes' plain lines, at most 6: with scripts/release-notes.sh as PR 348
 *         writes it, exactly the "What's new" lines. Nothing here fetches anything.
 *   File: <userData>/whats-new.json  { lastSeen?, entries: [{ version, since?, notes, at }] }, newest first, at most
 *         30 (the rules are in renderer/src/features/whatsnew/log.ts, pure, so tests cover them directly).
 *   Launch: no file and no updates.json = a fresh install (lastSeen = this version, no card); no file but an
 *         updates.json = a build from before this lane (the card may show once).
 *   Offline-safe (main/offlineSafe.ts, the demo Mac): nothing is recorded or written, the card never shows, and the
 *         page still lists what was saved. Read again on every read, seen and view, so turning it on while miyagi
 *         runs counts at once (the renderer asks again just before the card would show).
 *
 * Handles (renderer → main):
 *   whatsnew:get    → WnView { current, entries, card? }
 *   whatsnew:seen   Got it / Esc / See all: lastSeen = this version → WnView
 *   whatsnew:page   See all: broadcasts whatsnew:page, so the Settings sheet's window opens About > What's new → true
 * Broadcasts feat:whatsnew WnView on every change.
 */
import { existsSync, readFileSync, renameSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { addRelease, markSeen, readLog, startLog, viewOf, type WnLog, type WnView } from '../../renderer/src/features/whatsnew/log'
import { defineMainFeature, type MainContext } from '../context'
import { offlineSafe } from '../offlineSafe'
import { onReleaseRead, type ReleaseNotes } from './updates/live'

const FILE = 'whats-new.json'
const MAX_BYTES = 256 * 1024

/** Everything the feature reaches outside itself, so tests can run it with fakes. */
export type WhatsNewDeps = {
  offlineSafe: () => boolean
  now: () => number
  onRelease: (fn: (r: ReleaseNotes) => void) => () => void
}

/** The saved log, or undefined when there is no file. A file that can't be read is an empty log. */
function readSaved(file: string): WnLog | undefined {
  if (!existsSync(file)) return undefined
  try {
    // The size on disk first: a huge file is never read into memory.
    if (statSync(file).size > MAX_BYTES) return readLog(undefined)
    return readLog(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return { entries: [] }
  }
}

export function createWhatsNew(ctx: MainContext, over: Partial<WhatsNewDeps> = {}): { stop: () => void } {
  const d: WhatsNewDeps = { offlineSafe: () => offlineSafe(), now: () => Date.now(), onRelease: onReleaseRead, ...over }
  const offline = d.offlineSafe()
  /**
   * Offline-safe now: at launch, or turned on since (~/miyagi/offline-safe made while miyagi runs, for a demo). One
   * lstat, read again wherever it matters, as features/updates.ts does: nothing recorded or written, no card.
   */
  const offlineNow = (): boolean => offline || d.offlineSafe()
  const current = ctx.app.getVersion()
  const userData = ctx.app.getPath('userData')
  const file = join(userData, FILE)

  const write = (l: WnLog): void => {
    // The demo Mac: nothing new on disk.
    if (offlineNow()) return
    try {
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify(l), 'utf8')
      renameSync(tmp, file)
    } catch (err) {
      console.warn('[whatsnew] could not save the log', err instanceof Error ? err.message : '')
    }
  }

  const start = startLog(readSaved(file), existsSync(join(userData, 'updates.json')), current)
  let log = start.log
  if (start.write) write(log)

  const view = (): WnView => viewOf(log, current, offlineNow())
  const change = (next: WnLog | undefined): void => {
    if (!next) return
    log = next
    write(log)
    ctx.broadcast('whatsnew', view())
  }

  const stop = d.onRelease((r) => {
    if (offlineNow()) return
    change(addRelease(log, r, d.now()))
  })

  ctx.handle('whatsnew:get', () => view())
  ctx.handle('whatsnew:seen', () => {
    if (!offlineNow()) change(markSeen(log, current))
    return view()
  })
  ctx.handle('whatsnew:page', () => {
    ctx.broadcast('whatsnew:page', {})
    return true
  })

  return { stop }
}

export default defineMainFeature({
  id: 'whatsnew',
  setup(ctx) {
    createWhatsNew(ctx)
  }
})

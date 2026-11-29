/**
 * Auto-install: what other main features read from the updates feature, without importing it (features/updates.ts
 * imports features/launch.ts for createLessonOn; launch.ts reads this file, so there is no import cycle).
 *
 *   updateReady()        an update is staged, this copy may install it, nothing stops it (the menu bar's item)
 *   restartToUpdate()    the same as updates:restart: false mid-lesson or when not ready
 *   onUpdateChange(fn)   after every change of the update view
 *   onReleaseRead(fn)    every release a check reads (newer or not), and the staged one at launch (whats-new lane)
 *
 * features/updates.ts re-exports these names and registers the live instance with setLive().
 */
export type ReleaseNotes = { version: string; notes: string[] }
type Live = { ready(): boolean; restart(): boolean }

let live: Live | undefined
const changes = new Set<() => void>()
const releases = new Set<(r: ReleaseNotes) => void>()

export function setLive(l: Live | undefined): void {
  live = l
}

export const updateReady = (): boolean => live?.ready() ?? false
export const restartToUpdate = (): boolean => live?.restart() ?? false

export function onUpdateChange(fn: () => void): () => void {
  changes.add(fn)
  return () => void changes.delete(fn)
}

export function onReleaseRead(fn: (r: ReleaseNotes) => void): () => void {
  releases.add(fn)
  return () => void releases.delete(fn)
}

export function emitChange(): void {
  for (const fn of changes) {
    try {
      fn()
    } catch (err) {
      console.warn('[updates] a change listener threw', err instanceof Error ? err.message : '')
    }
  }
}

export function emitRelease(r: ReleaseNotes): void {
  const copy = { version: r.version, notes: [...r.notes] }
  for (const fn of releases) {
    try {
      fn(copy)
    } catch (err) {
      console.warn('[updates] a release listener threw', err instanceof Error ? err.message : '')
    }
  }
}

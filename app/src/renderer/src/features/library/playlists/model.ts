/**
 * Feature: library, playlists. The learner's own playlists of saved lessons, as pure data: the shape kept on this Mac,
 * the edits (create, rename, add, remove, move, delete) and the check that reads it back. No imports from react, the
 * bridge or the window, so the tests run it as is (store.ts keeps it in zustand and localStorage).
 *
 * An item points at a LibraryItem id and keeps the title it had when it was added, so a lesson that left the library
 * still shows by name (calmly, as unavailable) instead of breaking the playlist.
 *
 * Every edit returns a new list, or the same list when nothing changed (an unknown id, a duplicate, a move past the end).
 */
import type { LibraryItem } from '../../../../../../../shared/contracts/events'

/** One lesson in a playlist: its library id and the title it had when it was added. */
export type PlaylistItem = { id: string; title: string }
export type Playlist = { id: string; title: string; items: PlaylistItem[]; createdAt: string; updatedAt: string }

export const PLAYLISTS_KEY = 'miyagi.playlists.v1'
export const PLAYLISTS_VERSION = 1
export const MAX_PLAYLISTS = 100
export const MAX_ITEMS = 200
export const TITLE_MAX = 80
export const DEFAULT_TITLE = 'New playlist'

/** The same rule as a library id (sanitize.ts LIBRARY_ID): never a path. A playlist's own id follows it too. */
const ID = /^[A-Za-z0-9_-]{1,64}$/
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)

/** A title on one line, trimmed and capped. Empty stays empty (the caller decides what that means). */
export function cleanTitle(v: unknown): string {
  if (typeof v !== 'string') return ''
  // Control characters (newlines included) become spaces, so a pasted title stays on one line.
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX)
}

/** "New playlist", then "New playlist 2", "New playlist 3" while those are taken. */
export function nextTitle(list: Playlist[]): string {
  const taken = new Set(list.map((p) => p.title.toLowerCase()))
  if (!taken.has(DEFAULT_TITLE.toLowerCase())) return DEFAULT_TITLE
  for (let n = 2; ; n++) if (!taken.has(`${DEFAULT_TITLE} ${n}`.toLowerCase())) return `${DEFAULT_TITLE} ${n}`
}

const touch = (list: Playlist[], id: string, edit: (p: Playlist) => Playlist | undefined, now: string): Playlist[] => {
  let changed = false
  const out = list.map((p) => {
    if (p.id !== id) return p
    const next = edit(p)
    if (!next || next === p) return p
    changed = true
    return { ...next, updatedAt: now }
  })
  return changed ? out : list
}

/** Add a playlist at the end. Returns the list unchanged when the id is taken, bad, or the list is full. */
export function createPlaylist(list: Playlist[], id: string, title: string, now: string): Playlist[] {
  if (!isId(id) || list.some((p) => p.id === id) || list.length >= MAX_PLAYLISTS) return list
  return [...list, { id, title: cleanTitle(title) || nextTitle(list), items: [], createdAt: now, updatedAt: now }]
}

/** Rename. An empty title keeps the old one. */
export function renamePlaylist(list: Playlist[], id: string, title: string, now: string): Playlist[] {
  const t = cleanTitle(title)
  return touch(list, id, (p) => (t && t !== p.title ? { ...p, title: t } : p), now)
}

/** Add a lesson at the end. A lesson already in the playlist is not added again. */
export function addItem(list: Playlist[], id: string, item: PlaylistItem, now: string): Playlist[] {
  if (!isId(item.id)) return list
  const title = cleanTitle(item.title) || 'Lesson'
  return touch(list, id, (p) => (p.items.length >= MAX_ITEMS || p.items.some((i) => i.id === item.id) ? p : { ...p, items: [...p.items, { id: item.id, title }] }), now)
}

export function removeItem(list: Playlist[], id: string, itemId: string, now: string): Playlist[] {
  return touch(list, id, (p) => (p.items.some((i) => i.id === itemId) ? { ...p, items: p.items.filter((i) => i.id !== itemId) } : p), now)
}

/** Move a lesson one place up (-1) or down (+1). At either end it stays. */
export function moveItem(list: Playlist[], id: string, itemId: string, by: -1 | 1, now: string): Playlist[] {
  return touch(
    list,
    id,
    (p) => {
      const from = p.items.findIndex((i) => i.id === itemId)
      const to = from + by
      if (from < 0 || to < 0 || to >= p.items.length) return p
      const items = [...p.items]
      ;[items[from], items[to]] = [items[to], items[from]]
      return { ...p, items }
    },
    now
  )
}

export function deletePlaylist(list: Playlist[], id: string): Playlist[] {
  return list.some((p) => p.id === id) ? list.filter((p) => p.id !== id) : list
}

const isDate = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))

/**
 * What was stored, read back: `{ version: 1, playlists: [...] }`. Anything that isn't that shape is dropped, item by
 * item: a playlist without a good id, an item without a library id, a duplicate. Never throws.
 */
export function parsePlaylists(raw: unknown): Playlist[] {
  if (!raw || typeof raw !== 'object') return []
  const r = raw as { version?: unknown; playlists?: unknown }
  if (r.version !== PLAYLISTS_VERSION || !Array.isArray(r.playlists)) return []
  const out: Playlist[] = []
  const seen = new Set<string>()
  for (const v of r.playlists) {
    if (out.length >= MAX_PLAYLISTS) break
    if (!v || typeof v !== 'object') continue
    const p = v as Record<string, unknown>
    if (!isId(p.id) || seen.has(p.id)) continue
    const title = cleanTitle(p.title)
    if (!title) continue
    const items: PlaylistItem[] = []
    const have = new Set<string>()
    for (const i of Array.isArray(p.items) ? p.items : []) {
      if (items.length >= MAX_ITEMS) break
      const it = i as Record<string, unknown> | null
      if (!it || !isId(it.id) || have.has(it.id)) continue
      have.add(it.id)
      items.push({ id: it.id, title: cleanTitle(it.title) || 'Lesson' })
    }
    const createdAt = isDate(p.createdAt) ? p.createdAt : new Date(0).toISOString()
    seen.add(p.id)
    out.push({ id: p.id, title, items, createdAt, updatedAt: isDate(p.updatedAt) ? p.updatedAt : createdAt })
  }
  return out
}

/** What store.ts writes. */
export const serialize = (list: Playlist[]): string => JSON.stringify({ version: PLAYLISTS_VERSION, playlists: list })

/** A lesson the learner finished: every step done, or its plan lesson marked done (`doneIds`). */
export function isFinished(i: LibraryItem, doneIds: ReadonlySet<string>): boolean {
  return doneIds.has(i.id) || (!!i.progress && i.progress.total > 0 && i.progress.stepIndex >= i.progress.total)
}

/**
 * The lesson Start opens: the first one in playlist order that is still in the library, ready, and not finished.
 * undefined when there is none (every lesson finished, or none on this Mac).
 */
export function firstUnfinished(p: Playlist, items: LibraryItem[], doneIds: ReadonlySet<string> = new Set()): LibraryItem | undefined {
  const by = new Map(items.map((i) => [i.id, i]))
  for (const it of p.items) {
    const i = by.get(it.id)
    if (i && i.ready && !isFinished(i, doneIds)) return i
  }
  return undefined
}

/**
 * Feature: library, playlists. The learner's playlists on this Mac (model.ts is the data), kept in localStorage under
 * PLAYLISTS_KEY. Every read and write is wrapped: a private window, blocked storage or a corrupt value just means no
 * playlists, never a crash. Nothing here talks to the engine (local first; no contract change).
 *
 * `openId` is the playlist page on screen over the Library list (Library.tsx draws PlaylistPage for it).
 */
import { create } from 'zustand'
import { addItem, createPlaylist, deletePlaylist, moveItem, nextTitle, parsePlaylists, PLAYLISTS_KEY, removeItem, renamePlaylist, serialize, type Playlist, type PlaylistItem } from './model'

type Store = Pick<Storage, 'getItem' | 'setItem'>

const browserStorage = (): Store | undefined => {
  try {
    return globalThis.localStorage ?? undefined
  } catch {
    return undefined
  }
}
let storage: () => Store | undefined = browserStorage

function read(): Playlist[] {
  try {
    const raw = storage()?.getItem(PLAYLISTS_KEY)
    return raw ? parsePlaylists(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function write(list: Playlist[]): void {
  try {
    storage()?.setItem(PLAYLISTS_KEY, serialize(list))
  } catch {
    // Full or blocked storage: the change stays on screen for this run.
  }
}

type State = {
  list: Playlist[]
  /** The playlist page on screen, if any. */
  openId?: string
  /** The open playlist's name is being edited (a new playlist opens this way). */
  renaming: boolean
}

export const usePlaylists = create<State>(() => ({ list: read(), renaming: false }))
const set = usePlaylists.setState
const get = usePlaylists.getState

const now = (): string => new Date().toISOString()

/** Apply an edit; save only when it changed something. */
function edit(fn: (list: Playlist[]) => Playlist[]): boolean {
  const before = get().list
  const after = fn(before)
  if (after === before) return false
  set({ list: after })
  write(after)
  return true
}

let seq = 0
const newId = (): string => `my-${Date.now().toString(36)}-${(++seq).toString(36)}`

/** Make a playlist ("New playlist", "New playlist 2"…) and return its id, or undefined when the list is full. */
export function newPlaylist(title?: string): string | undefined {
  const id = newId()
  return edit((l) => createPlaylist(l, id, title ?? nextTitle(l), now())) ? id : undefined
}

export const rename = (id: string, title: string): boolean => edit((l) => renamePlaylist(l, id, title, now()))
export const add = (id: string, item: PlaylistItem): boolean => edit((l) => addItem(l, id, item, now()))
export const remove = (id: string, itemId: string): boolean => edit((l) => removeItem(l, id, itemId, now()))
export const moveUp = (id: string, itemId: string): boolean => edit((l) => moveItem(l, id, itemId, -1, now()))
export const moveDown = (id: string, itemId: string): boolean => edit((l) => moveItem(l, id, itemId, 1, now()))

/** Delete a playlist, closing its page when it is open. */
export function deleteOne(id: string): boolean {
  const done = edit((l) => deletePlaylist(l, id))
  if (get().openId === id) set({ openId: undefined, renaming: false })
  return done
}

/** Open a playlist's page; `renaming`: with its name ready to type (a new playlist). */
export const openPlaylist = (id: string, renaming = false): void => {
  const there = get().list.some((p) => p.id === id)
  set({ openId: there ? id : undefined, renaming: there && renaming })
}
export const closePlaylist = (): void => {
  if (get().openId !== undefined || get().renaming) set({ openId: undefined, renaming: false })
}
export const setRenaming = (renaming: boolean): void => set({ renaming })

/** Read storage again (another window saved, or a test swapped the storage). */
export function reload(): void {
  set({ list: read() })
}

/** Tests only: use this storage (undefined = none at all) and read it. */
export function _useStorage(s: Store | undefined | (() => Store | undefined)): void {
  storage = typeof s === 'function' ? s : () => s
  set({ list: read(), openId: undefined, renaming: false })
}

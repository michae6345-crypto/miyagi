/** Library playlists (store.ts + model.ts): the edits, the bounds, and reading storage back. Run by test/playlists.test.ts. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LibraryItem } from '../../../../../../../shared/contracts/events'
import { cleanTitle, firstUnfinished, MAX_PLAYLISTS, parsePlaylists, PLAYLISTS_KEY, serialize, type Playlist } from './model'
import { _useStorage, add, closePlaylist, deleteOne, moveDown, moveUp, newPlaylist, openPlaylist, reload, remove, rename, usePlaylists } from './store'

/** An in-memory localStorage. */
function memory(seed: Record<string, string> = {}): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; data: Record<string, string> } {
  const data = { ...seed }
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) }
}
const list = (): Playlist[] => usePlaylists.getState().list
const only = (): Playlist => {
  assert.equal(list().length, 1)
  return list()[0]
}
const ids = (): string[] => only().items.map((i) => i.id)
const item = (id: string, over: Partial<LibraryItem> = {}): LibraryItem => ({ id, title: id, steps: 4, tools: ['vscode'], ready: true, ...over })

test('create: a default name, numbered when taken, saved under the versioned key', () => {
  const mem = memory()
  _useStorage(mem)
  const a = newPlaylist()
  const b = newPlaylist()
  const c = newPlaylist('  Data   basics \n ')
  assert.ok(a && b && c && a !== b)
  assert.deepEqual(list().map((p) => p.title), ['New playlist', 'New playlist 2', 'Data basics'])
  const saved = JSON.parse(mem.data[PLAYLISTS_KEY])
  assert.equal(saved.version, 1)
  assert.equal(saved.playlists.length, 3)
  assert.equal(PLAYLISTS_KEY, 'miyagi.playlists.v1')
})

test('rename: trims, keeps the old name when empty, ignores an unknown id', () => {
  _useStorage(memory())
  const id = newPlaylist()!
  assert.equal(rename(id, '  Week one  '), true)
  assert.equal(only().title, 'Week one')
  assert.equal(rename(id, '   '), false)
  assert.equal(only().title, 'Week one')
  assert.equal(rename('nope', 'X'), false)
  assert.equal(cleanTitle('x'.repeat(200)).length, 80)
})

test('add: in order, no duplicates, bad ids refused', () => {
  _useStorage(memory())
  const id = newPlaylist()!
  assert.equal(add(id, { id: 'a', title: 'A' }), true)
  assert.equal(add(id, { id: 'b', title: 'B' }), true)
  assert.equal(add(id, { id: 'a', title: 'A again' }), false)
  assert.equal(add(id, { id: '../etc', title: 'Path' }), false)
  assert.equal(add('missing', { id: 'c', title: 'C' }), false)
  assert.deepEqual(ids(), ['a', 'b'])
  assert.equal(only().items[0].title, 'A')
})

test('remove: drops that lesson only', () => {
  _useStorage(memory())
  const id = newPlaylist()!
  for (const x of ['a', 'b', 'c']) add(id, { id: x, title: x })
  assert.equal(remove(id, 'b'), true)
  assert.deepEqual(ids(), ['a', 'c'])
  assert.equal(remove(id, 'b'), false)
})

test('move up and down: swaps neighbours, stays put at either end', () => {
  _useStorage(memory())
  const id = newPlaylist()!
  for (const x of ['a', 'b', 'c']) add(id, { id: x, title: x })
  assert.equal(moveUp(id, 'a'), false)
  assert.equal(moveDown(id, 'c'), false)
  assert.deepEqual(ids(), ['a', 'b', 'c'])
  assert.equal(moveDown(id, 'a'), true)
  assert.deepEqual(ids(), ['b', 'a', 'c'])
  assert.equal(moveUp(id, 'c'), true)
  assert.deepEqual(ids(), ['b', 'c', 'a'])
  assert.equal(moveUp(id, 'zzz'), false)
})

test('delete: removes it, closes its page, and is saved', () => {
  const mem = memory()
  _useStorage(mem)
  const a = newPlaylist()!
  const b = newPlaylist()!
  openPlaylist(a, true)
  assert.equal(usePlaylists.getState().openId, a)
  assert.equal(usePlaylists.getState().renaming, true)
  assert.equal(deleteOne(a), true)
  assert.equal(usePlaylists.getState().openId, undefined)
  assert.deepEqual(list().map((p) => p.id), [b])
  assert.equal(deleteOne(a), false)
  reload()
  assert.deepEqual(list().map((p) => p.id), [b])
  openPlaylist('gone')
  assert.equal(usePlaylists.getState().openId, undefined)
  closePlaylist()
})

test('load: corrupt, wrong version or wrong shape storage reads as no playlists', () => {
  for (const raw of ['{not json', 'null', '42', '[]', JSON.stringify({ version: 2, playlists: [] }), JSON.stringify({ version: 1, playlists: 'x' })]) {
    _useStorage(memory({ [PLAYLISTS_KEY]: raw }))
    assert.deepEqual(list(), [], raw)
  }
  // Storage that throws (blocked, private window) reads as empty and writes are dropped quietly.
  _useStorage(() => {
    throw new Error('blocked')
  })
  assert.deepEqual(list(), [])
  const id = newPlaylist()
  assert.ok(id)
  assert.equal(list().length, 1)
  _useStorage(undefined)
  assert.deepEqual(list(), [])
})

test('load: keeps the good parts of a damaged list', () => {
  const raw = {
    version: 1,
    playlists: [
      { id: 'ok', title: 'Good', items: [{ id: 'a', title: 'A' }, { id: 'a', title: 'dup' }, { id: '/bad', title: 'x' }, null, { id: 'b' }], createdAt: '2026-11-20T10:00:00Z' },
      { id: 'ok', title: 'Duplicate id', items: [] },
      { id: 'no title', title: 'Bad id' },
      { id: 'blank', title: '   ' },
      'nonsense',
      { id: 'noitems', title: 'No items', items: 'x', createdAt: 'yesterday' }
    ]
  }
  const got = parsePlaylists(raw)
  assert.deepEqual(got.map((p) => p.id), ['ok', 'noitems'])
  assert.deepEqual(got[0].items, [{ id: 'a', title: 'A' }, { id: 'b', title: 'Lesson' }])
  assert.equal(got[0].updatedAt, '2026-11-20T10:00:00Z')
  assert.deepEqual(got[1].items, [])
  // A round trip is stable.
  assert.deepEqual(parsePlaylists(JSON.parse(serialize(got))), got)
  // Capped.
  const many = { version: 1, playlists: Array.from({ length: MAX_PLAYLISTS + 5 }, (_, n) => ({ id: `p${n}`, title: `P${n}`, items: [] })) }
  assert.equal(parsePlaylists(many).length, MAX_PLAYLISTS)
})

test('start picks the first lesson still here, ready and not finished', () => {
  const p: Playlist = { id: 'x', title: 'X', createdAt: '', updatedAt: '', items: ['gone', 'done', 'passed', 'wip', 'next'].map((id) => ({ id, title: id })) }
  const items = [
    item('done', { progress: { stepIndex: 4, stepTitle: '', total: 4 } }),
    item('passed'),
    item('wip', { ready: false }),
    item('next', { progress: { stepIndex: 1, stepTitle: 'Two', total: 4 } })
  ]
  assert.equal(firstUnfinished(p, items, new Set(['passed']))?.id, 'next')
  assert.equal(firstUnfinished(p, items.slice(0, 2), new Set(['passed'])), undefined)
  assert.equal(firstUnfinished({ ...p, items: [] }, items), undefined)
})

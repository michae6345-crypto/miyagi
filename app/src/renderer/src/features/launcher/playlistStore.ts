/**
 * Feature: launcher. A pasted playlist: playlist.get, then "Make it a playlist" (plan.start), then its plan page.
 *
 *   askPlaylist(link)   playlist.get {url, reqId} once per playlist (asked again only after an error). The engine answers
 *                       twice: the videos (proposing: true), then the same with the proposal. No model call either way.
 *   makePlaylist(id)    plan.start {playlistId, url, proposal, reqId} with the proposal as the engine made it. Nothing is
 *                       built: each lesson is built when the learner opens it. On the engine's `plans` answer for that
 *                       reqId, the home window opens on the plan's page (args {page: 'lessons', plan, at}; plans/store
 *                       reads them). A plan.start the engine refuses answers `error {reqId}`: said in the preview.
 *
 * Only when engine.hello lists both playlist.get and plan.start (usePlaylistImport / canImportPlaylist).
 */
import { create } from 'zustand'
import type { PlaylistInfo } from '../../../../../../shared/contracts/events'
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend, useCapability } from '../../core/lesson'
import { openWindow } from '../../core/surfaces'
import { answerFor, playlistPlanId, type PlaylistLink } from './playlist'

/** How long "Make it a playlist" waits for the engine's `plans` before it says so. */
export const MAKE_WAIT_MS = 8000

type Making = { playlistId: string; reqId: string; state: 'waiting' | 'done' | 'failed' }

type State = {
  /** playlistId → the latest answer (the one with the proposal once it lands). */
  infos: Record<string, PlaylistInfo>
  /** playlistId → the reqId that asked. */
  asked: Record<string, string>
  making?: Making
}

export const usePlaylists = create<State>(() => ({ infos: {}, asked: {} }))
const set = usePlaylists.setState
const get = usePlaylists.getState

export const usePlaylistImport = (): boolean => {
  const a = useCapability('playlist.get')
  const b = useCapability('plan.start')
  return a && b
}
export const canImportPlaylist = (): boolean => canSend('playlist.get') && canSend('plan.start')

let seq = 0
const rid = (kind: string): string => `lp-${kind}-${Date.now().toString(36)}-${++seq}`

/** Ask the engine about a playlist once (a failed answer is asked again). false when this engine can't. */
export function askPlaylist(link: PlaylistLink): boolean {
  if (!canImportPlaylist()) return false
  const s = get()
  if (s.asked[link.playlistId] && !s.infos[link.playlistId]?.error) return true
  const reqId = rid('get')
  const infos = { ...s.infos }
  delete infos[link.playlistId]
  set({ asked: { ...s.asked, [link.playlistId]: reqId }, infos })
  bridge.send(cmd('playlist.get', { url: link.url, reqId }))
  return true
}

onMessage('playlist', (payload) => {
  const p = payload as PlaylistInfo
  if (!p || typeof p !== 'object' || !Array.isArray(p.videos)) return
  const s = get()
  const id = answerFor(p, s.asked)
  if (!id) return
  // The first answer (proposing) never replaces one that already carries the proposal.
  if (s.infos[id]?.proposal && !p.proposal && !p.error) return
  set({ infos: { ...s.infos, [id]: p } })
})

let timer: ReturnType<typeof setTimeout> | undefined

/** Add the playlist as a plan. false when there is nothing to add yet (no answer with videos) or this engine can't. */
export function makePlaylist(link: PlaylistLink): boolean {
  const info = get().infos[link.playlistId]
  if (!canImportPlaylist() || !info || info.error || !info.videos.length) return false
  if (get().making?.state === 'waiting') return true
  const reqId = rid('start')
  set({ making: { playlistId: link.playlistId, reqId, state: 'waiting' } })
  clearTimeout(timer)
  timer = setTimeout(() => {
    const m = get().making
    if (m?.reqId === reqId && m.state === 'waiting') set({ making: { ...m, state: 'failed' } })
  }, MAKE_WAIT_MS)
  bridge.send(
    cmd('plan.start', {
      playlistId: link.playlistId,
      url: link.url,
      ...(info.proposal ? { proposal: info.proposal } : {}),
      reqId
    })
  )
  return true
}

/** Forget a finished or failed make (the launcher closed, or the learner pasted another link). */
export function resetMaking(): void {
  clearTimeout(timer)
  if (get().making) set({ making: undefined })
}

onMessage('plans', (payload) => {
  const m = get().making
  if (!m || m.state !== 'waiting' || payload?.reqId !== m.reqId) return
  clearTimeout(timer)
  const items = Array.isArray(payload.items) ? payload.items : []
  const plan = items.find((p) => p && (p.playlistId === m.playlistId || p.id === playlistPlanId(m.playlistId)))
  if (!plan) return set({ making: { ...m, state: 'failed' } })
  set({ making: { ...m, state: 'done' } })
  // The home window, on this plan's page (plans/store reads {plan}; `at` makes each ask fresh).
  void openWindow('library', { page: 'lessons', plan: plan.id, at: Date.now() })
})

onMessage('error', (payload) => {
  const m = get().making
  // The engine echoes plan.start's reqId on its error (server/plans/service.py); the app's error type doesn't list it.
  const reqId = (payload as { reqId?: unknown } | undefined)?.reqId
  if (m && m.state === 'waiting' && reqId === m.reqId) {
    clearTimeout(timer)
    set({ making: { ...m, state: 'failed' } })
  }
})

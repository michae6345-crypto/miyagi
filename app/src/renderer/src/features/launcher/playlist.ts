/**
 * Feature: launcher. "Paste a YouTube playlist, get a plan" (pure: no React, no bridge, no stores; tests import it).
 *
 *   parsePlaylist(text)   a YouTube link that names a playlist: playlist?list=, watch?v=..&list=, youtu.be/x?list=,
 *                         with or without https:// and www. / m. / music. `videoId` is set for a watch link, which keeps
 *                         today's single-video behaviour unless the learner picks the playlist. Mixes (RD...), Watch
 *                         later (WL), Liked (LL, LM) are skipped: they are made per viewer and no one else can read them.
 *   playlistFacts(info)   the preview's lines: title, "12 videos", "4 h 20 min" (no time when a length is unknown).
 *   playlistLine(error)   the calm line for a playlist.get error (LookupError).
 *
 * The engine (playlist.get) reads the public playlist page, then its feed: no model call. Each lesson is built later,
 * only when the learner opens it.
 */
import type { LookupError, PlaylistInfo } from '../../../../../../shared/contracts/events'

export type PlaylistLink = {
  playlistId: string
  /** The playlist's own page, sent as playlist.get {url} and plan.start {url}. */
  url: string
  /** A watch link inside the playlist: the video it points at (the launcher keeps the single video first). */
  videoId?: string
}

const HOST = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)$/i
/** The engine's catalog.PLAYLIST_ID_RE. */
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/
const VIDEO_ID = /^[\w-]{11}$/
/** Lists made for one viewer (a mix, Watch later, Liked): the engine can't read them, so never offered. */
const PERSONAL = /^(RD|WL$|LL$|LM$|UL)/

export const playlistUrl = (playlistId: string): string => `https://www.youtube.com/playlist?list=${playlistId}`

export function parsePlaylist(text: string): PlaylistLink | null {
  const raw = text.trim()
  if (!raw || /\s/.test(raw) || raw.length > 500) return null
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (!HOST.test(u.hostname)) return null
  const id = u.searchParams.get('list') ?? ''
  if (!PLAYLIST_ID.test(id) || PERSONAL.test(id)) return null
  let videoId: string | null = null
  if (/youtu\.be$/i.test(u.hostname)) videoId = u.pathname.split('/')[1] ?? null
  else if (u.pathname === '/watch') videoId = u.searchParams.get('v')
  else if (u.pathname !== '/playlist') return null
  if (videoId !== null && !VIDEO_ID.test(videoId)) videoId = null
  return { playlistId: id, url: playlistUrl(id), ...(videoId ? { videoId } : {}) }
}

/** "4 h 20 min", "35 min". */
export function lengthLabel(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60))
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`
}

export type PlaylistFacts = { title: string; count: string; time?: string; channel?: string }

/** What the preview says about a playlist the engine listed. */
export function playlistFacts(info: Pick<PlaylistInfo, 'title' | 'channel' | 'videoCount' | 'totalSeconds' | 'videos'>): PlaylistFacts {
  const n = typeof info.videoCount === 'number' ? info.videoCount : info.videos.length
  const secs = typeof info.totalSeconds === 'number' && info.totalSeconds > 0 ? info.totalSeconds : undefined
  const title = (info.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'YouTube playlist'
  const channel = (info.channel ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || undefined
  return { title, count: `${n} ${n === 1 ? 'video' : 'videos'}`, ...(secs ? { time: lengthLabel(secs) } : {}), ...(channel ? { channel } : {}) }
}

const LINES: Record<LookupError, string> = {
  not_found: 'miyagi couldn’t find that playlist. It may be private.',
  private: 'That playlist is private.',
  unsupported: 'That doesn’t look like a playlist link.',
  offline: 'miyagi couldn’t reach YouTube. Try again in a moment.',
  too_long: 'That playlist is too long for one plan.',
  busy: 'miyagi is busy. Try again in a moment.',
  unknown: 'That didn’t work. Try again.',
  blocked: 'YouTube won’t let miyagi read that playlist.'
}

/** The calm line for a playlist.get error (or a plan.start that didn't add the plan: 'unknown'). */
export const playlistLine = (error: LookupError | undefined): string => LINES[error ?? 'unknown'] ?? LINES.unknown

/** The plan id the engine gives a playlist plan (server/plans/progress playlist_key). */
export const playlistPlanId = (playlistId: string): string => `pl-${playlistId}`

export type MakeState = 'idle' | 'waiting' | 'failed'

/** The preview's title and meta line: reading, the facts, or the calm error. Pure. */
export function previewMeta(info: PlaylistInfo | undefined, make: MakeState): { title?: string; meta: string } {
  if (make === 'failed') return { title: info ? playlistFacts(info).title : undefined, meta: playlistLine('unknown') }
  if (!info) return { meta: 'Reading the playlist…' }
  if (info.error) return { meta: playlistLine(info.error) }
  const f = playlistFacts(info)
  if (make === 'waiting') return { title: f.title, meta: 'Making your playlist…' }
  return { title: f.title, meta: [f.count, f.time, 'lessons built as you go'].filter(Boolean).join(' · ') }
}

/** Which playlist an answer is for: its reqId first, else its playlistId (only one we asked about). */
export function answerFor(p: PlaylistInfo, asked: Record<string, string>): string | undefined {
  if (p.reqId) {
    const hit = Object.entries(asked).find(([, r]) => r === p.reqId)
    if (hit) return hit[0]
    return undefined
  }
  return p.playlistId && asked[p.playlistId] ? p.playlistId : undefined
}

/**
 * Main-process feature: social (friends, chat, leagues; renderer: src/renderer/src/features/social/, plan docs/SOCIAL.md).
 *
 * The renderer's `social:*` calls go to miyagi-cloud's /v1/social (cloud/social.py) with the signed-in learner's
 * Supabase access token as the Bearer token (auth.ts accessToken; one refresh and retry on a 401). The renderer never
 * sees the token. Every answer goes back as the cloud's JSON, or `{error}`:
 *   sign_in              signed out, or the token was refused after the refresh
 *   social_unavailable   the cloud has no social routes yet (404), or the cloud is switched off (MIYAGI_CLOUD_URL=off)
 *   offline              no answer (network, timeout)
 *   <the cloud's kind>   no_code, slow_down, not_friends, ... (the renderer has a line for each)
 * Ids from the renderer are checked (u_ + 10 characters) before they go into a path; nothing else is appended.
 *
 * Steps for the leagues: each engine `step.passed` that `counted` and wasn't `assisted`, `skipped` or `already` adds 1
 * to today's count (local day), kept in userData/social-activity.json (14 days). While signed in, the days that
 * changed go to POST /v1/social/activity at most once a minute; the cloud keeps the larger number per day and caps it.
 * No step titles, lessons or code ever leave: only {day, reps}.
 *
 * Logs carry a status at most: never a token, a name or a message.
 *
 * Off for launch (common/flags.ts SOCIAL_ENABLED = false): every social:* call answers {error: 'social_unavailable'}
 * without touching the network, no pass is counted or written to disk, and nothing is sent: no activity sync, no
 * profile, no timer, nothing on sign-in.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOCIAL_ENABLED } from '../../common/flags'
import { defineMainFeature, type MainContext } from '../context'
import { accessToken, isSignedIn, onSignedIn, refreshedAccessToken } from './auth'
import { cloudUrl } from './cloud'

const TIMEOUT_MS = 10_000
const FLUSH_MS = 60_000
const KEEP_DAYS = 14
const ID_RE = /^u_[a-z0-9]{10}$/

type Answer = unknown
type Route = { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }

const id = (a: unknown): string | null => {
  const v = (a as { id?: unknown } | null)?.id
  return typeof v === 'string' && ID_RE.test(v) ? v : null
}
const obj = (a: unknown): Record<string, unknown> => (a && typeof a === 'object' ? (a as Record<string, unknown>) : {})

/** The renderer's call → the cloud route. null: a malformed call (never sent). */
export function routeFor(channel: string, arg: unknown): Route | null {
  const a = obj(arg)
  const who = id(arg)
  switch (channel) {
    case 'me':
      return { method: 'GET', path: '/me' }
    case 'patch': {
      const body: Record<string, unknown> = {}
      if (typeof a.name === 'string') body.name = a.name.slice(0, 200)
      if (typeof a.global === 'boolean') body.global = a.global
      if (a.bon && typeof a.bon === 'object') {
        const b = obj(a.bon)
        if (typeof b.skin === 'string' && typeof b.level === 'number') body.bon = { skin: b.skin.slice(0, 16), level: Math.round(b.level) }
      }
      if (a.band === '13-17' || a.band === '18+') body.band = a.band
      return { method: 'PATCH', path: '/me', body }
    }
    case 'code':
      return { method: 'POST', path: '/me/code' }
    case 'friends':
      return { method: 'GET', path: '/friends' }
    case 'add':
      return typeof a.code === 'string' ? { method: 'POST', path: '/friends', body: { code: a.code.slice(0, 64) } } : null
    case 'accept':
      return who ? { method: 'POST', path: `/friends/${who}/accept` } : null
    case 'remove':
      return who ? { method: 'DELETE', path: `/friends/${who}` } : null
    case 'block':
      return who ? { method: 'POST', path: `/blocks/${who}` } : null
    case 'unblock':
      return who ? { method: 'DELETE', path: `/blocks/${who}` } : null
    case 'blocks':
      return { method: 'GET', path: '/blocks' }
    case 'chats':
      return { method: 'GET', path: '/chats' }
    case 'history': {
      if (!who) return null
      const after = typeof a.after === 'number' && a.after > 0 ? Math.floor(a.after) : 0
      return { method: 'GET', path: `/chats/${who}${after ? `?after=${after}` : ''}` }
    }
    case 'send':
      return who && typeof a.text === 'string'
        ? {
            method: 'POST',
            path: `/chats/${who}`,
            body: { text: a.text.slice(0, 4000), ...(typeof a.client_id === 'string' ? { client_id: a.client_id.slice(0, 64) } : {}) }
          }
        : null
    case 'read':
      return who && typeof a.upto === 'number' ? { method: 'POST', path: `/chats/${who}/read`, body: { upto: Math.max(0, Math.floor(a.upto)) } } : null
    case 'report':
      return who && typeof a.reason === 'string'
        ? {
            method: 'POST',
            path: '/reports',
            body: {
              id: who,
              reason: a.reason,
              note: typeof a.note === 'string' ? a.note.slice(0, 500) : '',
              ...(typeof a.message_id === 'number' ? { message_id: a.message_id } : {})
            }
          }
        : null
    case 'board': {
      const board = a.board === 'league' || a.board === 'global' ? a.board : 'friends'
      const week = a.week === 'last' ? 'last' : 'this'
      return { method: 'GET', path: `/leaderboard?board=${board}&week=${week}` }
    }
    case 'export':
      return { method: 'GET', path: '/export' }
    default:
      return null
  }
}

export const CHANNELS = [
  'me',
  'patch',
  'code',
  'friends',
  'add',
  'accept',
  'remove',
  'block',
  'unblock',
  'blocks',
  'chats',
  'history',
  'send',
  'read',
  'report',
  'board',
  'export'
] as const

type Deps = {
  fetch: typeof fetch
  base: () => string | undefined
  token: () => Promise<string | undefined>
  refresh: () => Promise<string | undefined>
}

/** One call to the cloud: the token, one refresh on a 401, and the answer or {error}. Never throws. */
export async function callCloud(deps: Deps, route: Route): Promise<Answer> {
  const base = deps.base()
  if (!base) return { error: 'social_unavailable' }
  let token = await deps.token()
  if (!token) return { error: 'sign_in' }
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response
    try {
      res = await deps.fetch(`${base}/v1/social${route.path}`, {
        method: route.method,
        headers: { Authorization: `Bearer ${token}`, ...(route.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: route.body !== undefined ? JSON.stringify(route.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch {
      return { error: 'offline' }
    }
    if (res.status === 401 && attempt === 0) {
      token = await deps.refresh()
      if (!token) return { error: 'sign_in' }
      continue
    }
    if (res.status === 404 && route.path === '/me') return { error: 'social_unavailable' }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (res.ok) return data ?? {}
    const kind =
      typeof data?.error === 'string' ? data.error : res.status === 401 ? 'sign_in' : res.status === 404 ? 'social_unavailable' : `http_${res.status}`
    return { error: kind }
  }
  return { error: 'sign_in' }
}

// ---- steps for the leagues --------------------------------------------------------------------------------------------

export type Days = Record<string, number>

export const localDay = (now = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** A pass that counts for the boards: the engine counted it, and the learner's own work did it. */
export function countsForBoards(payload: unknown): boolean {
  const p = obj(payload)
  return p.counted === true && p.assisted !== true && p.skipped !== true && p.already !== true
}

/** Days within KEEP_DAYS of today only, sane numbers only. */
export function trimDays(days: Days, today: string): Days {
  const cut = new Date(`${today}T12:00:00`)
  cut.setDate(cut.getDate() - KEEP_DAYS)
  const out: Days = {}
  for (const [d, n] of Object.entries(days))
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T12:00:00`) >= cut && Number.isFinite(n) && n > 0) out[d] = Math.min(10_000, Math.round(n))
  return out
}

/** What setup takes from the rest of main (the tests pass fakes). */
export type SocialSetup = {
  /** common/flags.ts SOCIAL_ENABLED. */
  enabled: boolean
  deps: Deps
  isSignedIn: () => boolean
  onSignedIn: (fn: () => void) => void
  /** A repeating timer (setInterval, unref'd). */
  every: (fn: () => void, ms: number) => void
}

export function setupSocial(ctx: Pick<MainContext, 'app' | 'engine' | 'handle'>, s: SocialSetup): void {
  if (!s.enabled) {
    // Off: the renderer's calls get an answer (its pages read it as "off"), and nothing else is set up.
    for (const ch of CHANNELS) ctx.handle(`social:${ch}`, () => ({ error: 'social_unavailable' }))
    return
  }
  const { deps } = s
  for (const ch of CHANNELS)
    ctx.handle(`social:${ch}`, async (arg) => {
      const route = routeFor(ch, arg)
      return route ? callCloud(deps, route) : { error: 'bad_call' }
    })

  // Steps passed, per local day, kept across restarts.
  const file = join(ctx.app.getPath('userData'), 'social-activity.json')
  let days: Days = {}
  try {
    if (existsSync(file)) days = trimDays(JSON.parse(readFileSync(file, 'utf8')) as Days, localDay())
  } catch {
    days = {}
  }
  const dirty = new Set<string>()
  const save = (): void => {
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(days))
      renameSync(`${file}.tmp`, file)
    } catch {
      /* the count still lives in memory for this run */
    }
  }
  ctx.engine.onEvent((m) => {
    const msg = m as { type?: string; payload?: unknown }
    if (msg.type !== 'step.passed' || !countsForBoards(msg.payload)) return
    const today = localDay()
    days = trimDays({ ...days, [today]: (days[today] ?? 0) + 1 }, today)
    dirty.add(today)
    save()
  })
  const flush = async (): Promise<void> => {
    if (!dirty.size || !s.isSignedIn()) return
    const send = [...dirty].filter((d) => days[d]).map((d) => ({ day: d, reps: days[d] }))
    dirty.clear()
    const r = (await callCloud(deps, { method: 'POST', path: '/activity', body: { days: send } })) as { ok?: boolean }
    if (!r?.ok) for (const d of send) dirty.add(d.day) // try again next minute
  }
  s.every(() => void flush(), FLUSH_MS)
  // A sign-in sends the last two weeks at once (passes made while signed out count too).
  s.onSignedIn(() => {
    for (const d of Object.keys(days)) dirty.add(d)
    void flush()
  })
}

export default defineMainFeature({
  id: 'social',
  setup(ctx) {
    setupSocial(ctx, {
      enabled: SOCIAL_ENABLED,
      deps: { fetch: (i, init) => fetch(i, init), base: () => cloudUrl(), token: accessToken, refresh: refreshedAccessToken },
      isSignedIn,
      onSignedIn,
      every: (fn, ms) => void setInterval(fn, ms).unref?.()
    })
  }
})

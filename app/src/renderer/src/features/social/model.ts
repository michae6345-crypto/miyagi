/**
 * Feature: social (friends, friend chat, weekly leaderboards; plan: docs/SOCIAL.md). Types and the pure helpers the
 * pages share. Everything that crosses IPC is cleaned here, bounded, and never trusted for markup: names and messages
 * render as text only, links are never clickable.
 *
 * Wire: main's `social:*` handles (main/features/social.ts, not written yet: Core request) answer exactly what
 * miyagi-cloud's /v1/social routes answer (cloud/social.py). The browser stage answers from fixtures (web.ts).
 */

import { PICKS, type SkinName } from '../buddy/palette'

export type Band = '' | '13-17' | '18+'
/** A person's bon as others see it: the color they picked for it and how far it has grown (features/buddy). */
export type Bon = { skin: SkinName; level: number }
export type Person = { id: string; name: string; initial: string; bon: Bon }
export type Me = Person & { code: string; global: boolean; band: Band }
export type Friend = Person & { week: number; since?: number }
export type Pending = Person & { at?: number }
export type Friends = {
  friends: Friend[]
  incoming: Pending[]
  outgoing: Pending[]
}
export type Message = {
  id: number
  from: 'me' | 'them'
  text: string
  at: number
  pending?: boolean
  failed?: boolean
}
export type ChatSummary = { id: string; last?: Message; unread: number }
export type BoardKind = 'friends' | 'global' | 'league'
export type WeekKind = 'this' | 'last'
export type Entry = Person & {
  rank: number | null
  reps: number
  you: boolean
}
/** Your league this week (cloud/social.py league_board): its tier and name, the next one up, how last week ended. */
export type League = { tier: number; name: string; next: string | null }
export type LastWeek = {
  league: string
  rank: number | null
  movedUp: boolean
}
export type Board = {
  board: BoardKind
  week: { start: string; end: string }
  entries: Entry[]
  you: {
    rank: number | null
    reps: number
    of: number
    top_pct?: number
  } | null
  /** League boards only. */
  league?: League | null
  leagues?: string[]
  promote?: number
  last?: LastWeek | null
}
export type ReportReason = 'spam' | 'harassment' | 'other'

export const MAX_TEXT = 1000
export const CODE_LEN = 8
export const NAME_MAX = 24

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const ID_RE = /^u_[a-z0-9]{10}$/

export function initialOf(name: string): string {
  const m = name.match(/[\p{L}\p{N}]/u)
  return m ? m[0].toLocaleUpperCase() : '?'
}

export const DEFAULT_BON: Bon = { skin: 'sand', level: 1 }

/** Only a color the app offers (buddy PICKS) and a level 1..8; anything else is the bon a new learner starts with. */
export function cleanBon(raw: unknown): Bon {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const skin = PICKS.find((p) => p === r.skin) ?? DEFAULT_BON.skin
  const level = typeof r.level === 'number' && Number.isFinite(r.level) ? Math.max(1, Math.min(8, Math.round(r.level))) : 1
  return { skin, level }
}

export function cleanPerson(raw: unknown): Person | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id, 16)
  const name = str(r.name, NAME_MAX).trim()
  if (!ID_RE.test(id) || !name) return null
  return { id, name, initial: initialOf(name), bon: cleanBon(r.bon) }
}

export function cleanMe(raw: unknown): Me | null {
  const p = cleanPerson(raw)
  if (!p) return null
  const r = raw as Record<string, unknown>
  const band = r.band === '13-17' || r.band === '18+' ? r.band : ''
  return {
    ...p,
    code: str(r.code, 16).toUpperCase(),
    global: r.global === true && band !== '13-17',
    band
  }
}

export function cleanFriends(raw: unknown): Friends {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = <T>(v: unknown, f: (x: unknown) => T | null): T[] =>
    Array.isArray(v)
      ? v
          .slice(0, 500)
          .map(f)
          .filter((x): x is T => !!x)
      : []
  return {
    friends: list(r.friends, (x) => {
      const p = cleanPerson(x)
      return p
        ? {
            ...p,
            week: Math.max(0, Math.round(num((x as Record<string, unknown>).week))),
            since: num((x as Record<string, unknown>).since) || undefined
          }
        : null
    }),
    incoming: list(r.incoming, (x) => {
      const p = cleanPerson(x)
      return p ? { ...p, at: num((x as Record<string, unknown>).at) || undefined } : null
    }),
    outgoing: list(r.outgoing, (x) => {
      const p = cleanPerson(x)
      return p ? { ...p, at: num((x as Record<string, unknown>).at) || undefined } : null
    })
  }
}

export function cleanMessage(raw: unknown): Message | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = num(r.id)
  const text = str(r.text, MAX_TEXT)
  if (!id || !text) return null
  return { id, from: r.from === 'me' ? 'me' : 'them', text, at: num(r.at) }
}

export function cleanMessages(raw: unknown): Message[] {
  const list = (raw as { messages?: unknown } | null)?.messages
  return Array.isArray(list)
    ? list
        .slice(0, 500)
        .map(cleanMessage)
        .filter((m): m is Message => !!m)
    : []
}

export function cleanChats(raw: unknown): ChatSummary[] {
  const list = (raw as { chats?: unknown } | null)?.chats
  if (!Array.isArray(list)) return []
  return list.slice(0, 500).flatMap((c) => {
    const r = (c ?? {}) as Record<string, unknown>
    const id = str(r.id, 16)
    if (!ID_RE.test(id)) return []
    return [
      {
        id,
        last: cleanMessage(r.last) ?? undefined,
        unread: Math.max(0, Math.round(num(r.unread)))
      }
    ]
  })
}

export function cleanBoard(raw: unknown, kind: BoardKind): Board | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const w = (r.week ?? {}) as Record<string, unknown>
  const entries = Array.isArray(r.entries)
    ? r.entries.slice(0, 60).flatMap((e) => {
        const p = cleanPerson(e)
        if (!p) return []
        const x = e as Record<string, unknown>
        const rank = typeof x.rank === 'number' && x.rank > 0 ? Math.round(x.rank) : null
        return [
          {
            ...p,
            rank,
            reps: Math.max(0, Math.round(num(x.reps))),
            you: x.you === true
          }
        ]
      })
    : []
  const y = r.you && typeof r.you === 'object' ? (r.you as Record<string, unknown>) : null
  const you = y
    ? {
        rank: typeof y.rank === 'number' && y.rank > 0 ? Math.round(y.rank) : null,
        reps: Math.max(0, Math.round(num(y.reps))),
        of: Math.max(0, Math.round(num(y.of))),
        ...(typeof y.top_pct === 'number' ? { top_pct: y.top_pct } : {})
      }
    : null
  const out: Board = {
    board: kind,
    week: { start: str(w.start, 10), end: str(w.end, 10) },
    entries,
    you
  }
  if (kind === 'league') {
    const names = Array.isArray(r.leagues)
      ? r.leagues
          .slice(0, 12)
          .map((x) => str(x, 20))
          .filter(Boolean)
      : []
    const lg = r.league && typeof r.league === 'object' ? (r.league as Record<string, unknown>) : null
    const tier = lg && typeof lg.tier === 'number' ? Math.max(0, Math.min(names.length - 1, Math.round(lg.tier))) : -1
    out.leagues = names
    out.league = lg && tier >= 0 ? { tier, name: names[tier], next: names[tier + 1] ?? null } : null
    out.promote = typeof r.promote === 'number' ? Math.max(1, Math.round(r.promote)) : 7
    const l = r.last && typeof r.last === 'object' ? (r.last as Record<string, unknown>) : null
    out.last = l
      ? {
          league: str(l.league, 20),
          rank: typeof l.rank === 'number' ? Math.round(l.rank) : null,
          movedUp: l.moved_up === true
        }
      : null
  }
  return out
}

/** "3 days" / "1 day" / "Today" until Monday 00:00 UTC, when the week's leagues settle. */
export function daysLeft(now: number): string {
  const day = new Date(now).getUTCDay() // 0 Sun
  const left = day === 0 ? 1 : 8 - day
  return left <= 1 ? 'Ends today' : `${left} days`
}

// ---- codes ------------------------------------------------------------------------------------------------------

/** "K7QM4ZXP" → "K7QM-4ZXP": easier to read aloud. */
export const showCode = (code: string): string => (code.length === CODE_LEN ? `${code.slice(0, 4)}-${code.slice(4)}` : code)

/**
 * What a learner typed or pasted (a code, with a dash or spaces, or a whole invite link once the site has the page) →
 * the bare code, or ''. The app does not hand out links yet: the site's invite page (/f/<code>) doesn't exist (consent
 * test R06), so only codes are copied.
 */
export function readCode(raw: string): string {
  const last = raw.trim().split('/').pop() ?? ''
  const c = last.replace(/[\s-]/g, '').toUpperCase()
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(c) ? c : ''
}

// ---- copy (calm: no loss copy, no shaming; docs/SOCIAL.md section 3) ------------------------------------------------

export const steps = (n: number): string => `${n} ${n === 1 ? 'step' : 'steps'}`

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${s}`
}

/** The friends board's one line about you. Never "behind", never "dropped". */
export function friendsLine(b: Board | null): string {
  if (!b?.you) return ''
  const { reps, rank, of } = b.you
  if (reps === 0) return 'Pass a step and you’re on the board.'
  const board = b.entries.length
  if (board <= 1 || !rank) return `You passed ${steps(reps)} this week.`
  return `You passed ${steps(reps)} this week. ${ordinal(rank)} of ${board} on your board.`
}

/** The global board's line about you: the rank inside the top list, else a kind percentile, else just your steps. */
export function globalLine(b: Board | null): string {
  if (!b?.you) return ''
  const { reps, rank, top_pct } = b.you
  if (reps === 0) return 'Pass a step this week and you’re on the board.'
  if (rank && rank <= 50) return `You’re ${ordinal(rank)} this week, with ${steps(reps)}.`
  if (top_pct) return `You’re in the top ${top_pct}% this week, with ${steps(reps)}.`
  return `You passed ${steps(reps)} this week.`
}

/** "Mon 30 Nov to Sun 6 Dec" from the board's ISO days. */
export function weekLabel(w: { start: string; end: string }): string {
  const f = (iso: string): string => {
    const d = new Date(`${iso}T12:00:00Z`)
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC'
        })
  }
  const a = f(w.start)
  const b = f(w.end)
  return a && b ? `${a} to ${b}` : ''
}

/** Days until the board starts over (Monday 00:00 UTC). */
export function resetsIn(now: number): string {
  const d = new Date(now)
  const day = d.getUTCDay() // 0 Sun
  const left = day === 0 ? 1 : 8 - day
  return left === 1 ? 'Starts over tomorrow.' : `Starts over in ${left} days.`
}

/** A message's time: "14:05" today, "Yesterday", else "Mon 30 Nov". */
export function msgTime(at: number, now: number): string {
  const d = new Date(at * 1000)
  const n = new Date(now)
  const sameDay = d.toDateString() === n.toDateString()
  if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const y = new Date(now - 86_400_000)
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  })
}

/** A message ready to send, or '' (trimmed, control characters out, newlines kept, at most MAX_TEXT). */
export function draftText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const t = raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .trim()
  return t.length <= MAX_TEXT ? t : ''
}

export const ERROR_LINE: Record<string, string> = {
  no_code: 'No one has that code. Check it and try again.',
  self: 'That’s your own code.',
  slow_down: 'Too many tries. Try again later.',
  too_many: 'You have the most friends there can be.',
  not_friends: 'You can only message friends.',
  bad_text: 'Messages are 1 to 1000 characters.',
  bad_name: 'Use 1 to 24 letters, numbers, spaces, dots or dashes.',
  name_wait: 'You can change your name once a day.',
  teen_global: 'The global board is for learners 18 and over.',
  sign_in: 'Sign in to use friends.',
  social_unavailable: 'Friends aren’t available yet.'
}
export const errorLine = (kind: string | undefined): string => (kind && ERROR_LINE[kind]) || 'That didn’t go through. Try again.'

/**
 * Feature: whatsnew (agents/whats-new.md). The pure part, shared by main (src/main/features/whatsnew.ts) and the
 * renderer: no Electron, no fs, no DOM, so tests check every rule with plain values.
 *
 *   readLog(json)            <userData>/whats-new.json, read defensively (a bad file is an empty log)
 *   startLog(saved, ...)     the first launch of this build: a fresh install, an upgrade from an older build, or as saved
 *   addRelease(log, r, now)  a release a check read (updates/live.ts onReleaseRead): same notes merge, new notes add
 *   markSeen(log, current)   Got it: lastSeen = current (never lower)
 *   cardPick(log, current)   the notes the one-time card shows, if any
 *   pageEntries(...)         what the Settings page lists
 *   cardActive(...)          the island card's gating (the update cards' rules, plus "not while they want the island")
 *
 * One entry per notes text. Hourly builds share their notes (scripts/release-notes.sh writes the same "What's new"
 * until someone edits it), so the entry keeps the highest version that carried them in `version` and the lowest in
 * `since` (absent = the same as version). The card and the page only count versions this copy has run.
 */
import { SAFE_VERSION } from '../updates/install'
import { compareSemver, MAX_NOTES } from '../updates/manifest'

export type WnEntry = {
  /** The highest version that carried these notes. */
  version: string
  /** The lowest version that carried them, when lower than `version`. */
  since?: string
  notes: string[]
  /** When these notes were first read (ms). */
  at: number
}

export type WnLog = {
  /** The version the learner last saw the card for (or the fresh install's version). */
  lastSeen?: string
  /** Newest first, at most MAX_ENTRIES. */
  entries: WnEntry[]
}

/** What whatsnew:get answers, and feat:whatsnew carries. */
export type WnView = {
  current: string
  entries: WnEntry[]
  /** The one-time card, when it is wanted. */
  card?: { version: string; notes: string[] }
}

export type PageEntry = { version: string; notes: string[]; at: number; here: boolean }

export const MAX_ENTRIES = 30
/** The card shows at most this many of the notes; See all shows the rest. */
export const CARD_LINES = 3
const MAX_NOTE = 200

/** The words people see (the release lines are the content, not ours). */
export const WN_COPY = {
  title: `What's new in miyagi`,
  seeAll: 'See all',
  gotIt: 'Got it',
  row: `What's new`,
  caption: 'What changed in each version.',
  pageTitle: `What's new`,
  back: 'About',
  here: 'This version',
  empty: 'Nothing yet. miyagi checks on its own.'
} as const

/** Settings search finds the row by these too. */
export const WN_KEYWORDS = 'changelog release notes news version'

// ---- reading ----------------------------------------------------------------------------------------------------------

const isVersion = (v: unknown): v is string => typeof v === 'string' && SAFE_VERSION.test(v)
const lowOf = (e: WnEntry): string => e.since ?? e.version

/** Plain short lines: strings, trimmed, not empty, not too long, at most MAX_NOTES. */
export function cleanLines(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const n of raw) {
    if (typeof n !== 'string') continue
    const t = n.replace(/\s+/g, ' ').trim()
    if (!t || t.length > MAX_NOTE) continue
    out.push(t)
    if (out.length >= MAX_NOTES) break
  }
  return out
}

function readEntry(raw: unknown): WnEntry | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const e = raw as Record<string, unknown>
  if (!isVersion(e.version)) return undefined
  const notes = cleanLines(e.notes)
  if (!notes.length) return undefined
  // 8.64e15 ms is the last moment a JS Date can hold: past it the page would print an invalid date.
  const at = typeof e.at === 'number' && Number.isFinite(e.at) && e.at > 0 && e.at <= 8.64e15 ? e.at : 0
  const since = isVersion(e.since) && compareSemver(e.since, e.version) < 0 ? e.since : undefined
  return { version: e.version, ...(since ? { since } : {}), notes, at }
}

/** The saved log, or an empty one for anything unreadable. Entries keep the file's order (newest first). */
export function readLog(raw: unknown): WnLog {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { entries: [] }
  const j = raw as Record<string, unknown>
  const entries = (Array.isArray(j.entries) ? j.entries : []).map(readEntry).filter((e): e is WnEntry => !!e).slice(0, MAX_ENTRIES)
  return { ...(isVersion(j.lastSeen) ? { lastSeen: j.lastSeen } : {}), entries }
}

/**
 * The log at launch. `saved` is undefined when whats-new.json does not exist.
 *   no file, no updates.json   a fresh install: lastSeen = current, no card, and the file is written
 *   no file, updates.json      a build from before this lane: lastSeen stays absent, so the card may show once
 *   a file                     as saved (a file without lastSeen is still that upgrade)
 */
export function startLog(saved: WnLog | undefined, hadUpdates: boolean, current: string): { log: WnLog; write: boolean } {
  if (saved) return { log: saved, write: false }
  if (hadUpdates || !isVersion(current)) return { log: { entries: [] }, write: false }
  return { log: { lastSeen: current, entries: [] }, write: true }
}

// ---- changes ----------------------------------------------------------------------------------------------------------

const sameNotes = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((n, i) => n === b[i])
const maxV = (a: string, b: string): string => (compareSemver(a, b) >= 0 ? a : b)
const minV = (a: string, b: string): string => (compareSemver(a, b) <= 0 ? a : b)

/**
 * A release a check read (newer than this copy or not). Returns the new log, or undefined when nothing changes.
 *   notes equal to the newest entry's   the same entry: the higher version, the lower `since`
 *   new notes and a version above it    a new entry on top (at most MAX_ENTRIES kept)
 *   anything else                       ignored (an older version, no notes, a bad version)
 */
export function addRelease(log: WnLog, r: { version: unknown; notes: unknown }, now: number): WnLog | undefined {
  if (!isVersion(r.version)) return undefined
  const notes = cleanLines(r.notes)
  if (!notes.length) return undefined
  const [top, ...rest] = log.entries
  if (top && sameNotes(top.notes, notes)) {
    const version = maxV(top.version, r.version)
    const low = minV(lowOf(top), r.version)
    if (version === top.version && low === lowOf(top)) return undefined
    const entry: WnEntry = { version, ...(low !== version ? { since: low } : {}), notes: top.notes, at: top.at }
    return { ...log, entries: [entry, ...rest] }
  }
  if (top && compareSemver(r.version, top.version) <= 0) return undefined
  return { ...log, entries: [{ version: r.version, notes, at: now }, ...log.entries].slice(0, MAX_ENTRIES) }
}

/** Got it, Esc or See all: lastSeen = current, never lower (an older copy installed by hand keeps the higher mark). */
export function markSeen(log: WnLog, current: string): WnLog | undefined {
  if (!isVersion(current)) return undefined
  const next = log.lastSeen ? maxV(log.lastSeen, current) : current
  return next === log.lastSeen ? undefined : { ...log, lastSeen: next }
}

// ---- what people see --------------------------------------------------------------------------------------------------

/** The version a list shows for an entry: never above the running one (an entry may reach a newer build's version). */
export const shownVersion = (e: WnEntry, current: string): string => (compareSemver(e.version, current) > 0 ? current : e.version)

/**
 * The card's entry: wanted when current > lastSeen (or lastSeen is absent: an upgrade from an older build) and the
 * newest entry this copy has run (since <= current) is new to the learner (since > lastSeen). Never offline-safe.
 * Nothing until a check has read notes (45 s after launch); nothing this run if none arrive.
 */
export function cardPick(log: WnLog, current: string, offline = false): WnEntry | undefined {
  if (offline || !isVersion(current)) return undefined
  if (log.lastSeen && compareSemver(current, log.lastSeen) <= 0) return undefined
  const e = log.entries.find((x) => compareSemver(lowOf(x), current) <= 0)
  if (!e || !e.notes.length) return undefined
  // These notes came with a version the learner already had: not new to them.
  if (log.lastSeen && compareSemver(lowOf(e), log.lastSeen) <= 0) return undefined
  return e
}

export function viewOf(log: WnLog, current: string, offline = false): WnView {
  const e = cardPick(log, current, offline)
  return {
    current,
    entries: log.entries.map((x) => ({ ...x, notes: [...x.notes] })),
    ...(e ? { card: { version: shownVersion(e, current), notes: e.notes.slice(0, CARD_LINES) } } : {})
  }
}

/** The page: the versions this copy has run, newest first. The one running says "This version". */
export function pageEntries(entries: readonly WnEntry[], current: string): PageEntry[] {
  return entries
    .filter((e) => compareSemver(lowOf(e), current) <= 0)
    .map((e) => ({
      version: shownVersion(e, current),
      notes: [...e.notes],
      at: e.at,
      here: compareSemver(lowOf(e), current) <= 0 && compareSemver(current, e.version) <= 0
    }))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Nov 29" (local time); another year adds it ("Dec 30, 2025"). Empty for an unknown time. */
export function shortDate(at: number, now = Date.now()): string {
  if (!(at > 0)) return ''
  const d = new Date(at)
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${d.getFullYear()}`
}

/**
 * The island card is up: the sign-in gate is open, the card is wanted, no lesson, build or pause, no update card wants
 * the island (they win, and the learner sees one card at a time), and all of that has held for the quiet wait.
 */
export function cardActive(s: { gateOpen: boolean; want: boolean; idle: boolean; updateCard: boolean; settled: boolean }): boolean {
  return s.gateOpen && s.want && s.idle && !s.updateCard && s.settled
}

/** What the quiet wait holds on (cardActive without `settled`). */
export const cardReady = (s: { gateOpen: boolean; want: boolean; idle: boolean; updateCard: boolean }): boolean =>
  s.gateOpen && s.want && s.idle && !s.updateCard

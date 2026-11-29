/**
 * Feature: errors. The words, in one pure module (no bridge, no React), so test/errorCopy.test.ts can hold them to the
 * copy rules (BRAND.md "Voice"): sentence case, what happened then what to do, calm, 12 words or fewer, lowercase
 * miyagi, no exclamation marks, never raw exception text, a stack frame or a code (those go to Copy details only).
 *
 *   FAIL_REASON         the build-failed card's why, by the engine's failCode
 *   ERROR_FALLBACK      the pill line for an engine error with nothing safe to show
 *   errorLine(raw)      an engine `error` message as the pill shows it (core/lesson.ts): one line, no "Error:" prefix,
 *                       and the fallback when the text is raw (a traceback, "KeyError: ...", "[Errno 2]", a path, a
 *                       bare status code, "undefined") or names an editor miyagi doesn't support
 *   withoutLead(b, t)   a card body without a first sentence that repeats the card's title ("Your place is saved.")
 */
import { copy } from '../../core/theme'

/** The build stopped: why, in one plain sentence (the card's title already says it stopped). */
export const FAIL_REASON: Record<string, string> = {
  unreadable_code: 'The code on screen is too small to read reliably.',
  no_steps: 'There were no clear steps to follow in it.',
  too_long: 'It is too long to turn into one lesson.',
  no_captions: 'It has no captions to build steps from.',
  network: 'The connection dropped while it was building.',
  provider: `${copy.name} was too busy to finish it.`,
  unknown: 'Something went wrong while it was building.'
}

/** A library lesson that didn't start (library.start failed while setting up its folder): nothing was being built. */
export const LIBRARY_REASON = 'Something went wrong while setting it up.'

/** The build-failed card's title, by what it was made from (lesson.building.source.kind; none: a video). */
export function buildFailedTitle(kind?: string): string {
  if (kind === 'library') return "This lesson couldn't start"
  return !kind || kind === 'youtube' ? "This video couldn't become a lesson" : "This lesson couldn't be built"
}

/** The card's way out when no transcript is offered: the launcher, worded for what failed. */
export function findAnotherLabel(kind?: string): string {
  return !kind || kind === 'youtube' ? 'Find another video' : 'Find another lesson'
}

/** "Couldn't build this lesson." under "This video couldn't become a lesson" says it twice and gives no why. */
const RESTATES = /^couldn.t (?:build|start|write|make) (?:this|the|that) (?:lesson|video)\.?$/i

/** The card's why: the engine's failReason when it says something the title doesn't, else ours by failCode. */
export function buildReason(failReason: string | undefined, failCode: string | undefined, kind?: string): string {
  const t = (failReason ?? '').trim()
  if (t && !isRaw(t) && !RESTATES.test(t)) return t
  if (kind === 'library') return LIBRARY_REASON
  return FAIL_REASON[failCode ?? 'unknown'] || FAIL_REASON.unknown
}

export const ERROR_FALLBACK = "That didn't work. Try again."

/**
 * Raw text that must never reach the pill: a Python or JS stack frame, an exception's own "Name: message", an errno,
 * a file path, a bare HTTP status, JSON, or a value that leaked from code.
 */
const RAW = [
  /\bTraceback\b/,
  /\bFile "[^"]*", line \d+/,
  /^\s*at\s+\S+\s+\(/m,
  /\.(?:py|ts|tsx|js|mjs):\d+/,
  /\b[A-Z][A-Za-z]*(?:Error|Exception)\b\s*[:(]/,
  /\[Errno -?\d+\]|\bErrno\b|\bE[A-Z]{3,}\b/,
  /(?:^|[\s(])(?:~|\/(?:Users|home|private|var|tmp|opt|Applications|Library))\/\S*/,
  /\b(?:HTTP|status(?: code)?|API) ?\d{3}\b/i,
  /[{}[\]]/, // JSON or a repr (">" stays: "System Settings > Accessibility" is a path to follow)
  /\b(?:undefined|null|NaN)\b|\[object Object\]/
]

/** Is this text raw (a stack, an exception, a path, a code, a leaked value)? */
export function isRaw(text: string): boolean {
  return RAW.some((r) => r.test(text))
}

/** An engine `error` message as the pill shows it. Never throws; always a line. */
export function errorLine(raw: unknown): string {
  if (typeof raw !== 'string') return ERROR_FALLBACK
  const first = raw.split(/\r?\n/).find((l) => l.trim()) ?? ''
  const t = first
    .replace(/^\s*(?:error|warning)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!t || t.length > 240 || isRaw(t) || copy.editorName(t) !== t) return ERROR_FALLBACK
  // The product names itself in lowercase (BRAND.md); a sentence never ends in "!" (calm copy).
  return t.replace(/\bMiyagi\b/g, copy.name).replace(/!+(?=\s|$)/g, '.')
}

/**
 * A blocker's `action` as a button label, or undefined. The contract leaves it a plain string: the kernel blocker
 * sends a label ("Select Kernel"), but the engine's editor_closed blocker sends the action kind "open_editor", which
 * read as the Reopen button's label. A lowercase id (snake_case or one bare word) is a kind, never a label.
 */
export function actionLabel(raw: string | undefined): string | undefined {
  const t = (raw ?? '').trim()
  if (!t || /^[a-z0-9]+(?:[_.:-][a-z0-9]+)*$/.test(t)) return undefined
  return t
}

/**
 * A body whose first sentence is the title again: the rest of it. "Your place is saved" over "Your place is saved.
 * Reopen nn.py ..." read twice (an engine before this one sent the lesson.paused body that way).
 */
export function withoutLead(body: string, title: string): string {
  const b = body.trim()
  const t = title.trim().replace(/[.\s]+$/, '')
  if (!t) return b
  const lead = new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.!]?\\s+`, 'i')
  const rest = b.replace(lead, '')
  return rest && rest !== b ? rest.charAt(0).toUpperCase() + rest.slice(1) : b
}

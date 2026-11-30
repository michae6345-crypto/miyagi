/**
 * Feature: arch-map. The rules, pure (no React, no DOM, no bus): which parts the tour shows and in what order, which
 * part a click on the drawing means, which elements are lit, when the step counts as connected to the code, when two
 * reads of a part's lines agree, and the strip's words. Unit-tested in test/archMap.test.ts.
 *
 *   tourIds(parts)                      the tour's stops: the first part per element slot, in data order
 *   focusIds(parts, focus)              the step's focus parts that exist, in focus order (the order to show them)
 *   focusStops(parts, focus, located)   the step's focus view: found or not written yet, if one of them is on screen
 *   partForElement(parts, el, focus)    the part a click on `el` shows (focus wins, then the first; weights:k -> weights)
 *   litElements(parts, ids)             the elements those parts light ('weights' lights every band)
 *   isConnected(located)                at least one part found in the file, on screen or one scroll away
 *   nextLocated(prev, answer, ...)      a part's new answer, and whether it agrees with the read before it (stable)
 *   reasonLine / lineRef / stepSnippet  the strip's words when there is no branch
 *   pollDelay / probeDelay              when a stop's part, and the flyout's probe, are asked for again
 */
import type { Rect } from '../../core/geometry'
import {
  POLL_FAST_FOR_MS,
  POLL_MS,
  POLL_SLOW_MS,
  POLL_STOP_MS,
  PROBE_MS,
  PROBE_SLOW_MS,
  PROBE_TRIES,
  REVEAL_SETTLE_MS,
  STABLE_PX,
  type CodeAnchor, type DiagramPart, type Located, type LocatedPart, type LocateReason } from './types'

/** code.locate takes at most this many parts (shared/contracts CODE_LOCATE_MAX). */
export const LOCATE_MAX = 12
/** The strip shows at most this many lines of the step's own code. */
export const SNIPPET_LINES = 6

const WEIGHTS = 'weights'
const BAND = /^weights:(\d+)$/
const LAYER = /^layer:(\d+)$/
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)


/** The tour slot an element belongs to: 'weights' and every 'weights:<k>' are one slot; anything else is its own. */
export function slotOf(element: string): string {
  return element === WEIGHTS || BAND.test(element) ? WEIGHTS : element
}

/** The tour's stops: the first part per element slot, in data order. Parts without an element or code are skipped. */
export function tourIds(parts: readonly DiagramPart[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    if (!p.element || !p.code) continue
    const slot = slotOf(p.element)
    if (seen.has(slot)) continue
    seen.add(slot)
    out.push(p.id)
  }
  return out
}

/** The step's focus parts that this step has, in focus order: the data's order to show them (none: []). */
export function focusIds(parts: readonly DiagramPart[], focus: readonly string[] | undefined): string[] {
  if (!focus?.length) return []
  const have = new Set(parts.map((p) => p.id))
  const out: string[] = []
  for (const id of focus) if (have.has(id) && !out.includes(id)) out.push(id)
  return out
}

/**
 * The part a click on `element` shows. Candidates: the parts drawn on that element; for a band ('weights:<k>') with
 * none, the parts on 'weights' (and for 'weights' with none, the parts on any band). Among them the first focus part
 * (in focus order) wins, else the first in data order. Undefined: nothing of this step is drawn there.
 */
export function partForElement(parts: readonly DiagramPart[], element: string, focus?: readonly string[]): string | undefined {
  let cands = parts.filter((p) => p.element === element)
  if (!cands.length && BAND.test(element)) cands = parts.filter((p) => p.element === WEIGHTS)
  if (!cands.length && element === WEIGHTS) cands = parts.filter((p) => !!p.element && BAND.test(p.element))
  if (!cands.length) return undefined
  return (focus ?? []).find((id) => cands.some((p) => p.id === id)) ?? cands[0].id
}

/**
 * The elements the parts `ids` light, in data order, no repeats. 'weights' lights every band too: each 'weights:<k>'
 * between the layers this step's parts name, and any band a part names itself (Firing also reads 'weights' as all).
 */
export function litElements(parts: readonly DiagramPart[], ids: readonly string[]): string[] {
  const want = new Set(ids)
  const out: string[] = []
  const add = (el: string): void => {
    if (!out.includes(el)) out.push(el)
  }
  let lastLayer = -1
  const bands: string[] = []
  for (const p of parts) {
    const el = p.element
    if (!el) continue
    const l = LAYER.exec(el)
    if (l) lastLayer = Math.max(lastLayer, Number(l[1]))
    if (BAND.test(el) && !bands.includes(el)) bands.push(el)
  }
  for (const p of parts) {
    if (!want.has(p.id) || !p.element) continue
    add(p.element)
    if (p.element !== WEIGHTS) continue
    for (let k = 0; k < lastLayer; k++) add(`weights:${k}`)
    bands.forEach(add)
  }
  return out
}

type Where = Pick<Located, 'line' | 'rect' | 'reason'>

/** This part was found in the file, and its lines are on screen or one scroll away (in the file in front, or not). */
export function partConnected(l: Where | undefined): boolean {
  return !!l && typeof l.line === 'number' && (!!l.rect || l.reason === 'off_screen' || l.reason === 'file_not_active')
}

/** A code line is at least this tall on screen (points): a rect shorter per line shows only part of the span. */
export const MIN_ROW_PT = 14

/**
 * A stop's first ask scrolls the part's lines into view (reveal) only when the last read can't show them: no rect, or
 * a rect too short for its lines (only part of the span is on screen). Lines already on screen are not "revealed", so
 * that ask agrees with the probe at once (no REVEAL_SETTLE_MS wait) and the branch lands while bon is still flying.
 */
export function needsReveal(l: Pick<Located, 'line' | 'endLine' | 'rect'> | undefined): boolean {
  if (!l?.rect) return true
  const rows = num(l.line) && num(l.endLine) && l.endLine >= l.line ? l.endLine - l.line + 1 : 1
  return l.rect.h / rows < MIN_ROW_PT
}

/**
 * The step's focus view (design UX 7), in focus order: the focus parts found in the file (partConnected) and those
 * not written yet (not_in_file: a stop with no branch, where the strip shows the step's own lines). [] unless at least
 * one focus part is connected with its lines on screen (a rect): that decides whether the board opens on them.
 */
export function focusStops(parts: readonly DiagramPart[], focus: readonly string[] | undefined, located: Readonly<Record<string, Where | undefined>>): string[] {
  const ids = focusIds(parts, focus)
  if (!ids.some((id) => partConnected(located[id]) && !!located[id]?.rect)) return []
  return ids.filter((id) => partConnected(located[id]) || located[id]?.reason === 'not_in_file')
}

/** The step is connected when at least one part is (see partConnected). Only no_editor, not_in_file ...: not. */
export function isConnected(located: Record<string, Where> | readonly Where[]): boolean {
  const all = Array.isArray(located) ? located : Object.values(located as Record<string, Where>)
  return all.some(partConnected)
}

/** A rect the engine sent, if it is one (finite numbers, some size). */
export function cleanRect(r: unknown): Rect | undefined {
  const o = r as Partial<Rect> | undefined | null
  if (!o || !num(o.x) || !num(o.y) || !num(o.w) || !num(o.h) || o.w <= 0 || o.h <= 0) return undefined
  return { x: o.x, y: o.y, w: o.w, h: o.h }
}

/** Two reads agree: every edge moved less than STABLE_PX. */
export function rectsAgree(a: Rect, b: Rect, tol = STABLE_PX): boolean {
  const near = (p: number, q: number): boolean => Math.abs(p - q) < tol
  return near(a.x, b.x) && near(a.y, b.y) && near(a.x + a.w, b.x + b.w) && near(a.y + a.h, b.y + b.h)
}

const REASONS: readonly LocateReason[] = ['not_in_file', 'off_screen', 'file_not_active', 'no_editor', 'no_lesson', 'unavailable']

/**
 * A part's new answer. `now`: when it came (Located.at). `askedAt`: when its request went out (default `now`).
 * stable: this rect and the one before agree (rectsAgree), and the request went out at least REVEAL_SETTLE_MS after
 * the last reveal (lastRevealAt), so a scroll can't be under way. A missing rect is never stable.
 */
export function nextLocated(prev: Located | undefined, answer: LocatedPart, now: number, lastRevealAt: number, askedAt: number = now): Located {
  const rect = cleanRect(answer.rect)
  const before = prev?.rect
  const settled = askedAt - lastRevealAt >= REVEAL_SETTLE_MS
  const out: Located = { at: now, stable: !!rect && !!before && settled && rectsAgree(before, rect) }
  if (num(answer.line)) out.line = answer.line
  if (num(answer.endLine)) out.endLine = answer.endLine
  if (rect) out.rect = rect
  if (answer.reason && REASONS.includes(answer.reason)) out.reason = answer.reason
  if (answer.direction === 'up' || answer.direction === 'down') out.direction = answer.direction
  if (before) out.prev = before
  return out
}

/** The strip's line when a part's lines can't be shown (design: Copy). Undefined when there is no reason. */
export function reasonLine(reason: LocateReason | undefined, file: string): string | undefined {
  switch (reason) {
    case 'not_in_file':
      return `Not in ${file} yet.`
    case 'off_screen':
      return `Scrolled out of view in ${file}.`
    case 'file_not_active':
      return `Open ${file} in VS Code to see it.`
    case 'no_editor':
    case 'no_lesson':
    case 'unavailable':
      return "Can't see VS Code right now."
    default:
      return undefined
  }
}

/** "nn.py · line 17" or "nn.py · lines 9–14". Undefined without a line. */
export function lineRef(file: string, line: number | undefined, endLine?: number): string | undefined {
  if (!num(line)) return undefined
  if (!num(endLine) || endLine <= line) return `${file} · line ${line}`
  return `${file} · lines ${line}–${endLine}`
}

/**
 * The lines of this step's own code the anchor names ("You write this in this step."): the first line holding
 * `match` as plain text, through the first line from there holding `until` (else `lines` lines, else one), at most
 * SNIPPET_LINES, their shared indent taken off. Undefined when the step's code doesn't hold it.
 */
export function stepSnippet(stepCode: string | undefined, anchor: CodeAnchor | undefined): string | undefined {
  if (!stepCode || !anchor?.match) return undefined
  const lines = stepCode.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.findIndex((l) => l.includes(anchor.match))
  if (first < 0) return undefined
  let last = first
  if (anchor.until) {
    const j = lines.findIndex((l, k) => k >= first && l.includes(anchor.until as string))
    if (j >= 0) last = j
  } else if (num(anchor.lines) && anchor.lines > 1) {
    last = first + Math.floor(anchor.lines) - 1
  }
  last = Math.min(last, lines.length - 1, first + SNIPPET_LINES - 1)
  const span = lines.slice(first, last + 1).map((l) => l.replace(/\s+$/, ''))
  const indent = Math.min(...span.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length))
  return span.map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length))).join('\n')
}

/** The parts' code.locate asks for `ids` (those with code), in the order given, at most LOCATE_MAX. */
export function codeAsks(parts: readonly DiagramPart[], ids: readonly string[]): { id: string; code: CodeAnchor }[] {
  const out: { id: string; code: CodeAnchor }[] = []
  for (const id of ids) {
    if (out.length >= LOCATE_MAX) break
    const p = parts.find((q) => q.id === id)
    if (p?.code && !out.some((o) => o.id === id)) out.push({ id, code: p.code })
  }
  return out
}

/** What the probe asks about: the tour's stops, then the focus parts, then the rest with code (at most LOCATE_MAX). */
export function probeIds(parts: readonly DiagramPart[], focus?: readonly string[]): string[] {
  const order = [...tourIds(parts), ...focusIds(parts, focus), ...parts.map((p) => p.id)]
  return codeAsks(parts, order).map((a) => a.id)
}

/**
 * The next ask for the part a stop shows, `elapsed` ms into the stop: POLL_MS for its first POLL_FAST_FOR_MS, then
 * POLL_SLOW_MS until POLL_STOP_MS. Undefined: no more (past that, or a part not in the file past the first stretch).
 */
export function pollDelay(elapsed: number, reason?: LocateReason): number | undefined {
  if (elapsed < POLL_FAST_FOR_MS) return POLL_MS
  if (reason === 'not_in_file' || elapsed >= POLL_STOP_MS) return undefined
  return POLL_SLOW_MS
}

/** The flyout's next probe after `tries` asks while not connected: PROBE_MS for PROBE_TRIES asks, then PROBE_SLOW_MS. */
export function probeDelay(tries: number): number {
  return tries < PROBE_TRIES ? PROBE_MS : PROBE_SLOW_MS
}

/**
 * Feature: overview. A calm island (Eyuel's test, Nov 29: the notch's lesson plan was "very condensed", text fatigue).
 * Pure, no React: what the island shows at a glance, and the plan it folds behind "All steps".
 *
 *   ideas(text)      the engine's text as short pieces, one idea each (Eyuel again, Dec 7, MIC-168: "little text at a
 *                    time"): every sentence and list item on its own, and a long sentence cut at its commas and
 *                    semicolons into clauses of about SHORT_WORDS words. Never cut inside `code` or brackets.
 *   shortLine(text)  the first idea, at most SHORT_WORDS words, code marks dropped; `more` says whether anything was
 *                    left out.
 *   planRows(...)    every step of the lesson in order: the steps that arrived, plus the outline's rows still being
 *                    written; each one done / skipped / current / todo. Titles come from the data only.
 */
import type { LessonOutline, StepSummary } from '../../../../../../shared/contracts/events'
import { readable, sentences } from '../drawer/readable'

/** The most words a glance line carries (BRAND.md: a card is 12 words or fewer). */
export const SHORT_WORDS = 12

const squash = (s: string): string => s.replace(/`+/g, '').replace(/\s+/g, ' ').trim()

const words = (s: string): string[] => s.split(' ').filter(Boolean)

/** Leading joiners a clause drops once it stands on its own ("and encode the text" -> "Encode the text"). */
const JOINER = /^(?:and then|and|then|so|but)\s+/i

/**
 * Cut points of one sentence: after ", " or "; " outside `code`, (brackets), [brackets] and {braces}. A comma inside
 * a number ("1,000") has no space after it, so it never cuts.
 */
function clauses(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let code = false
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '`') code = !code
    if (code) continue
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth = Math.max(0, depth - 1)
    else if (depth === 0 && (c === ',' || c === ';') && text[i + 1] === ' ') {
      out.push(text.slice(start, i + 1))
      start = i + 2
    }
  }
  out.push(text.slice(start))
  return out.map((x) => x.trim()).filter(Boolean)
}

/** A clause cut from the middle of a sentence, made to read as its own short sentence. */
function tidy(piece: string, first: boolean): string {
  let s = piece.replace(/[,;]$/, '.')
  if (!first) {
    s = s.replace(JOINER, '')
    // Capitalize a plain word only; code (x_train, print()) keeps its case.
    if (/^[a-z]+(?:\s|$)/.test(s)) s = s[0].toUpperCase() + s.slice(1)
  }
  return s
}

/** One sentence as one or more ideas: clauses glued back together while they fit in `max` words. */
function split(sentence: string, max: number): string[] {
  if (words(squash(sentence)).length <= max) return [sentence]
  const parts = clauses(sentence)
  const out: string[] = []
  let cur = ''
  for (const p of parts) {
    const next = cur ? `${cur} ${p}` : p
    if (cur && words(squash(next)).length > max) {
      out.push(cur)
      cur = p
    } else cur = next
  }
  if (cur) out.push(cur)
  return out.map((p, i) => tidy(p, i === 0))
}

export function ideas(text: string | undefined | null, max: number = SHORT_WORDS): string[] {
  const out: string[] = []
  for (const b of readable(text)) {
    const pieces = b.kind === 'p' ? sentences(b.text) : b.items.map((it) => it.text)
    for (const p of pieces) for (const idea of split(p.trim(), max)) out.push(idea)
  }
  return out.filter((x) => squash(x))
}

export function shortLine(text: string | undefined | null, max: number = SHORT_WORDS): { line: string; more: boolean } {
  const whole = squash(text ?? '')
  if (!whole) return { line: '', more: false }
  const head = ideas(text, max)[0] ?? whole
  const w = words(squash(head))
  const line = w.length > max ? `${w.slice(0, max).join(' ').replace(/[,;:\-]+$/, '')}…` : squash(head)
  return { line, more: squash(line) !== whole }
}

export type RowState = 'done' | 'skipped' | 'current' | 'todo'
export type PlanRow = { key: string; title: string; state: RowState }

export function planRows(o: {
  steps: StepSummary[]
  outline?: LessonOutline
  stepId?: string
  passed: string[]
  skipped: string[]
}): PlanRow[] {
  const byIndex = new Map<number, PlanRow>()
  for (const r of o.outline?.steps ?? []) {
    const title = squash(r.title)
    if (title) byIndex.set(r.index, { key: `o${r.index}`, title, state: 'todo' })
  }
  for (const s of o.steps) {
    const state: RowState = o.skipped.includes(s.id) ? 'skipped' : o.passed.includes(s.id) ? 'done' : s.id === o.stepId ? 'current' : 'todo'
    const title = squash(s.title) || byIndex.get(s.index)?.title || ''
    if (title) byIndex.set(s.index, { key: s.id, title, state })
  }
  return [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r)
}

/**
 * The card's height as ./clear.ts needs it: the closed card, without an open "All steps" fold (its height plus its top
 * margin). Opening the fold must never make the card look too tall for its room: it would close under the pointer and
 * stay closed until the spotlight moved.
 */
export function closedHeight(total: number, fold?: { height: number; marginTop: number }): number {
  if (!fold) return total
  return Math.max(0, total - fold.height - Math.max(0, fold.marginTop))
}

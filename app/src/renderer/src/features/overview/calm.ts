/**
 * Feature: overview. A calm island (Eyuel's test, Nov 29: the notch's lesson plan was "very condensed", text fatigue).
 * Pure, no React: what the island shows at a glance, and the plan it folds behind "All steps".
 *
 *   shortLine(text)  the first sentence (or first list item) of the engine's text, at most SHORT_WORDS words, code
 *                    marks dropped; `more` says whether anything was left out (then the fold shows the full text).
 *   planRows(...)    every step of the lesson in order: the steps that arrived, plus the outline's rows still being
 *                    written; each one done / skipped / current / todo. Titles come from the data only.
 */
import type { LessonOutline, StepSummary } from '../../../../../../shared/contracts/events'
import { readable, sentences } from '../drawer/readable'

/** The most words a glance line carries (BRAND.md: a card is 12 words or fewer). */
export const SHORT_WORDS = 12

const squash = (s: string): string => s.replace(/`+/g, '').replace(/\s+/g, ' ').trim()

export function shortLine(text: string | undefined | null, max: number = SHORT_WORDS): { line: string; more: boolean } {
  const whole = squash(text ?? '')
  if (!whole) return { line: '', more: false }
  const first = readable(text)[0]
  const head = !first ? whole : first.kind === 'p' ? (sentences(first.text)[0] ?? first.text) : first.items[0].text
  const words = squash(head).split(' ')
  const line = words.length > max ? `${words.slice(0, max).join(' ').replace(/[,;:\-]+$/, '')}…` : squash(head)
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

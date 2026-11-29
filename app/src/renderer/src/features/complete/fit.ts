/**
 * The completion card's pure rules (no React, no store), so they are unit tested:
 *
 *   fitLabel        a button label that fits its button: never clipped, never an ellipsis mid-word. It drops the
 *                   minutes, then a trailing "(…)", then everything after the first " & " / " and " / ", " / ": ",
 *                   then whole words from the end, always keeping the "Next: " lead and at least one word after it.
 *                   ("Next: Learning rate & optimizers (Adam)" -> "Next: Learning rate").
 *   resultLead      the caption over the result. The engine's "<track> · N skills mastered" counts the whole track,
 *                   so beside the lesson recap (which lists only what THIS lesson moved, 2 rows) it read as a wrong
 *                   number (Michael, Nov 28: "8 skills mastered" over 2 mastered rows). With the recap shown, the
 *                   caption keeps the track name only; with the card's own Skills chips (which list every mastered
 *                   skill, "and N more") the count matches and stays.
 *   finishedSurface where the one finished state lives: the right lesson panel when it is open, else the island
 *                   card. Never both (Michael, Nov 28: "Step done." beside "Lesson complete").
 */

export type Fits = (label: string) => boolean

const MINUTES = /\s*·\s*\d+\s*min$/
const PAREN = /\s*\([^()]*\)\s*$/
const SPLIT = /\s+(?:&|and)\s+|,\s+|:\s+/

/** The shortest honest label first tried last: each candidate is a prefix of the meaning, never a new word. */
export function labelCandidates(label: string): string[] {
  const out: string[] = []
  const push = (s: string): void => {
    const t = s.replace(/\s+/g, ' ').trim()
    if (t && !out.includes(t)) out.push(t)
  }
  const full = label.trim()
  push(full)
  const m = /^(Next:\s*)(.*)$/.exec(full)
  const lead = m ? m[1] : ''
  let rest = (m ? m[2] : full).replace(MINUTES, '')
  push(lead + rest)
  rest = rest.replace(PAREN, '')
  push(lead + rest)
  const first = rest.split(SPLIT)[0]
  push(lead + first)
  const words = first.split(/\s+/).filter(Boolean)
  for (let n = words.length - 1; n >= 1; n--) push(lead + words.slice(0, n).join(' '))
  return out
}

/** The longest candidate that fits; the shortest one when nothing does (the button then sizes itself to it). */
export function fitLabel(label: string, fits: Fits): string {
  const all = labelCandidates(label)
  return all.find(fits) ?? all[all.length - 1] ?? label
}

/** A rough fit for tests and for when no canvas is around: Bricolage at 15 px / 600 averages under 7.5 px a character. */
export const fitsChars =
  (px: number, perChar = 7.5): Fits =>
  (s) =>
    s.length * perChar <= px

const MASTERED_TITLE = /^(.+?)\s*·\s*\d+\s+skills?\s+mastered$/i

export function resultLead(title: string, recapShown: boolean): string {
  const t = title.trim()
  if (!t || t === 'Lesson complete') return ''
  if (!recapShown) return t
  const m = MASTERED_TITLE.exec(t)
  return m ? m[1] : t
}

export type FinishedSurface = 'panel' | 'island' | 'none'

export function finishedSurface(s: { card: boolean; panelOpen: boolean }): FinishedSurface {
  if (!s.card) return 'none'
  return s.panelOpen ? 'panel' : 'island'
}

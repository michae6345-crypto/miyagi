/**
 * Feature: drawer. Lesson text in short pieces (Eyuel's test, Nov 28: "one long paragraph" in dark mode). Pure, no
 * React: the engine's text in, blocks out. Nothing about a lesson: only its own newlines, list marks and sentences.
 *
 *   - A blank line, or a single newline, starts a new paragraph (the engine's own breaks are kept).
 *   - Lines that start with a list mark ("- ", "* ", "• ", "1. ", "2) ") become one list, the marks dropped.
 *   - A long paragraph splits after every SENTENCES_PER sentences, once it is over LONG characters. Sentences end at
 *     . ! or ? followed by a space and a capital, a digit, a quote or a backtick, never inside a `code` span, after a
 *     short abbreviation (e.g., i.e., vs.) or a single capital letter (an initial).
 */

/** A list item: its text, and in a numbered list the engine's own number (never renumbered from 1). */
export type Item = { n?: number; text: string }
export type Block = { kind: 'p'; text: string } | { kind: 'list'; ordered: boolean; items: Item[] }

/** Over this many characters a paragraph is split into sentences. */
export const LONG = 160
/** Sentences per paragraph after a split. */
export const SENTENCES_PER = 2

const BULLET = /^\s*(?:[-*•]|(\d{1,2})[.)])\s+(.*)$/
const ABBREV = /(?:^|\s)(?:e\.g|i\.e|etc|vs|approx|cf|fig|eq|no|mr|mrs|ms|dr)\.$/i

/** Sentences of one paragraph, never split inside a `code` span. */
export function sentences(text: string): string[] {
  const out: string[] = []
  let start = 0
  let code = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '`') code = !code
    if (code || (c !== '.' && c !== '!' && c !== '?')) continue
    // Closing quotes or brackets right after the mark stay with the sentence.
    let end = i + 1
    while (end < text.length && /["')\]]/.test(text[end])) end++
    if (end >= text.length || !/\s/.test(text[end])) continue
    let next = end
    while (next < text.length && /\s/.test(text[next])) next++
    if (next >= text.length || !/[A-Z0-9"'`(]/.test(text[next])) continue
    const piece = text.slice(start, end)
    if (c === '.' && (ABBREV.test(piece) || /(?:^|\s)[A-Z]\.$/.test(piece))) continue
    out.push(piece.trim())
    start = next
    i = next - 1
  }
  const last = text.slice(start).trim()
  if (last) out.push(last)
  return out
}

/**
 * A long paragraph as a few short ones. `perIdea` (the lesson panel's step text, MIC-168: "little text at a time"):
 * every sentence on its own, whatever the paragraph's length.
 */
function chunk(text: string, perIdea = false): string[] {
  if (perIdea) return sentences(text)
  if (text.length <= LONG) return [text]
  const s = sentences(text)
  if (s.length <= SENTENCES_PER) return [text]
  const out: string[] = []
  for (let i = 0; i < s.length; i += SENTENCES_PER) out.push(s.slice(i, i + SENTENCES_PER).join(' '))
  return out
}

export function readable(text: string | undefined | null, opts: { perIdea?: boolean } = {}): Block[] {
  if (!text) return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let list: { ordered: boolean; items: Item[] } | undefined
  const close = (): void => {
    if (list?.items.length) out.push({ kind: 'list', ...list })
    list = undefined
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      close()
      continue
    }
    const m = BULLET.exec(line)
    if (m && m[2].trim()) {
      const ordered = m[1] !== undefined
      if (list && list.ordered !== ordered) close()
      if (!list) list = { ordered, items: [] }
      list.items.push(ordered ? { n: Number(m[1]), text: m[2].trim() } : { text: m[2].trim() })
      continue
    }
    // A line right after a list item that isn't a mark of its own: it continues that item.
    if (list && /^\s{2,}/.test(raw)) {
      list.items[list.items.length - 1].text += ` ${line}`
      continue
    }
    close()
    for (const p of chunk(line, opts.perIdea)) out.push({ kind: 'p', text: p })
  }
  close()
  // A lone one-item list reads better as a sentence.
  return out.map((b) => (b.kind === 'list' && b.items.length === 1 && out.length === 1 ? { kind: 'p', text: b.items[0].text } : b))
}


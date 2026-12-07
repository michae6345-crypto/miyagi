/**
 * Feature: bon-walk (answers lane, Dec 6). The learner asked bon to explain code line by line ("explain this line by
 * line", spoken or typed to bon). The engine sends one `bon.walk` per line as soon as Claude has written its note
 * (server/orchestrator/bon_walk.py): bon circles that line and says the note in its bubble, one line at a time, with
 * bon's own tour footer ("2 of 6", Next, Done on the last).
 *
 * Read-only use of the buddy's and the annotate layer's exported `show` / `fade` and the buddy's `say`, like
 * features/ambient/point.ts: whichever of the two draws in this build draws the loop (buddy/marks.ts standsDown).
 * Walk marks use ids starting "walk-", so a new walk or the end takes away only ours.
 *
 * A step without a rect (no screen reader, the line still off screen) is kept for its words only: bon says it where
 * it is once the lines before it are done.
 */
import { create } from 'zustand'
import type { BonWalk, BonWalkStep } from '../../../../../../shared/contracts/events'
import { onMessage } from '../../core/bus'
import { fade as fadeAnnotate, show as showAnnotate, useAnnotate } from '../annotate/store'
import { fade as fadeBuddy, show as showBuddy, usePointing } from '../buddy/pointing'
import { say } from '../buddy/talk'

/** Each line's loop stays this long (the annotate and buddy maximum); every new line renews it. */
export const HOLD_MS = 30_000
/** bon's bubble holds about this many characters (buddy/trip.ts SAY_MAX): a note longer than that is cut there. */
export const NOTE_CHARS = 96

export type WalkLine = BonWalkStep & { index: number; id: string }
type State = { askId?: string; title: string; lines: WalkLine[]; done: boolean }

export const useWalk = create<State>(() => ({ title: '', lines: [], done: false }))
const get = useWalk.getState
const set = useWalk.setState

const PREFIX = 'walk-'
const isOurs = (id?: string): boolean => !!id?.startsWith(PREFIX)
const label = (l: BonWalkStep): string => (l.end && l.end > l.line ? `Lines ${l.line} to ${l.end}` : `Line ${l.line}`)

/** The loops for every line with a place on screen, in order (the ones already passed stay gone in both stores). */
function draw(): void {
  const { askId, lines } = get()
  const marks = lines
    .filter((l) => l.rect)
    .map((l) => ({ id: l.id, ...l.rect!, label: label(l), why: 'answer' as const, askId }))
  if (!marks.length) return
  try {
    showBuddy(marks, HOLD_MS)
  } catch {
    // the buddy is not in this build
  }
  try {
    showAnnotate(marks, HOLD_MS)
  } catch {
    // the annotate layer is not in this build
  }
}

/** Take away this walk's loops and words. */
export function endWalk(): void {
  const ours = (ms: { key: string; id?: string }[]): string[] => ms.filter((m) => isOurs(m.id)).map((m) => m.key)
  const b = ours(usePointing.getState().marks)
  if (b.length) fadeBuddy(b)
  const a = ours(useAnnotate.getState().marks)
  if (a.length) fadeAnnotate(a)
  if (get().lines.length) say(undefined)
  set({ askId: undefined, title: '', lines: [], done: false })
}

export function handle(p: BonWalk): void {
  if (!p || typeof p.askId !== 'string') return
  if (p.askId !== get().askId) {
    if (get().askId) endWalk()
    set({ askId: p.askId, title: '', lines: [], done: false })
  }
  if (p.step && Number.isFinite(p.step.line) && typeof p.step.text === 'string' && p.step.text.trim()) {
    const index = typeof p.index === 'number' ? p.index : get().lines.length
    if (!get().lines.some((l) => l.index === index)) {
      const line: WalkLine = { ...p.step, text: p.step.text.trim().slice(0, NOTE_CHARS), index, id: `${PREFIX}${p.askId}-${index}` }
      set({ lines: [...get().lines, line].sort((a, b) => a.index - b.index) })
      draw()
      speak()
    }
  }
  if (p.done) set({ done: true, title: p.title ?? get().title })
}

/** bon says the note of the line it is circling now (the tour's first mark is the current line). */
function speak(): void {
  const first = usePointing.getState().marks[0]
  if (!first || !isOurs(first.id)) return
  const line = get().lines.find((l) => l.id === first.id)
  if (line) say(line.text, first.key)
}

onMessage('bon.walk', handle)
// Next / Done in bon's bubble fade the current line: the next one is first now, so bon says its words.
usePointing.subscribe((s, prev) => {
  if (s.marks === prev.marks || !get().lines.length) return
  if (s.marks.some((m) => isOurs(m.id))) return speak()
  if (get().done && prev.marks.some((m) => isOurs(m.id))) endWalk() // the last line passed: the walk is over
})
// A new step or the lesson's end: the walk was about the code as it was. (Esc fades the loops in their own layers;
// not onUi('dismiss'), which is another card's close in Electron.)
onMessage('step.started', () => get().askId && endWalk())
onMessage('lesson.ended', () => get().askId && endWalk())

/**
 * Main feature: onboarding-quiz. Keeps the first run's quick-question answers on disk, next to the other first-run
 * files: userData/quiz.json. The renderer (features/onboarding-quiz/store.ts) also keeps a localStorage copy for a
 * synchronous first paint; this is the durable one (it survives cleared web storage, and main can hand it to the
 * engine once the contract has a field for it: agents/onboarding-quiz.md, Core requests).
 *
 *   quiz:get        → { v, answers, seen, at } | null
 *   quiz:set (s)    → true once written (answers cleaned to known ids first; an older copy than the one on disk is
 *                     ignored, so two windows can't roll each other back); broadcast to every window as quiz:changed
 *
 * What's in it: topic ids, app ids, a level and a reason, plus `seen` and a timestamp. No names, no free text, nothing
 * typed by the learner. Nothing here talks to the network.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanAnswers, type QuizAnswers } from '../../renderer/src/features/onboarding-quiz/answers'
import { defineMainFeature } from '../context'

export type QuizFile = { v: 1; answers: QuizAnswers; seen: boolean; at: number }

/** A copy from the renderer or the file (untrusted): known ids only, a sane timestamp. */
export function cleanQuizFile(raw: unknown): QuizFile | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { answers?: unknown; seen?: unknown; at?: unknown }
  const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? Math.round(o.at) : 0
  if (!at) return null
  return { v: 1, answers: cleanAnswers(o.answers), seen: o.seen === true, at }
}

export default defineMainFeature({
  id: 'onboarding-quiz',
  setup(ctx) {
    const file = join(ctx.app.getPath('userData'), 'quiz.json')
    const load = (): QuizFile | null => {
      try {
        return cleanQuizFile(JSON.parse(readFileSync(file, 'utf8')))
      } catch {
        return null
      }
    }
    ctx.handle('quiz:get', () => load())
    ctx.handle('quiz:set', (raw) => {
      const next = cleanQuizFile(raw)
      if (!next) return false
      const cur = load()
      if (cur && cur.at > next.at) return true
      try {
        // Write then rename, so a crash mid-write never leaves half a file.
        writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2))
        renameSync(`${file}.tmp`, file)
      } catch {
        return false
      }
      ctx.broadcast('quiz:changed', next)
      return true
    })
  }
})

/**
 * Feature: onboarding-quiz. The learner's answers, kept on this Mac (localStorage, like settings/local.ts: every miyagi
 * window shares the origin, so the `storage` event carries a change to the others). Nothing here leaves the Mac; the
 * engine doesn't know the answers yet (agents/onboarding-quiz.md, Core requests).
 *
 *   useQuiz            { answers, seen }: seen = the questions were shown once (answered or skipped), so the first
 *                      run never asks twice
 *   setAnswers(a)      save as the learner taps (a relaunch mid-quiz keeps them)
 *   finishQuiz()       the last Continue or Skip: seen, and the sidebar pins the apps the answers point to
 *   useRecommendation()  recommend(answers) over the catalog, memoized
 *   askQuizAgain()     Settings' "Change": the home window's flow shows the questions again over home (onQuizAsk)
 */
import { useMemo } from 'react'
import { create } from 'zustand'
import { isElectron } from '../../bridge'
import { setPrefs, usePrefs } from '../../core/prefs'
import { PLANS } from '../plans/catalog'
import { cleanAnswers, mergePins, NO_ANSWERS, recommend, type QuizAnswers, type Recommendation } from './model'

const KEY = 'miyagi.quiz'
/** Settings' ask to see the questions again, as a timestamp (read by the home window, here or in another window). */
const ASK_KEY = 'miyagi.quiz.ask'
/** An ask older than this is stale (a window opened much later must not replay it). */
const ASK_FRESH_MS = 15_000

type Saved = { answers: QuizAnswers; seen: boolean }

function read(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { answers?: unknown; seen?: unknown } | null
    return { answers: cleanAnswers(raw?.answers), seen: raw?.seen === true }
  } catch {
    return { answers: NO_ANSWERS, seen: false }
  }
}
function write(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, answers: s.answers, seen: s.seen, at: Date.now() }))
  } catch {
    /* no storage: the answers last for this window's life */
  }
}

/** The stage's first-run fixtures play the quiz fresh (?flow=1&step=intro|login|consent|quiz), and ?quiz=… seeds answers. */
function stageStart(): Saved | undefined {
  if (isElectron || typeof location === 'undefined') return undefined
  const q = new URLSearchParams(location.search)
  const list = (k: string): string[] => (q.get(k) ?? '').split(',').filter(Boolean)
  if (q.has('quizTopics') || q.has('quizApps') || q.has('quizLevel')) {
    return { answers: cleanAnswers({ topics: list('quizTopics'), apps: list('quizApps'), level: q.get('quizLevel'), why: q.get('quizWhy') }), seen: true }
  }
  const step = q.get('flow') === '1' ? (q.get('step') ?? 'intro') : undefined
  if (step && ['intro', 'login', 'consent', 'quiz'].includes(step)) return { answers: NO_ANSWERS, seen: false }
  // A later step (screen, ready…): the questions were asked already in that fixture.
  if (step) return { ...read(), seen: true }
  return undefined
}

const initial = stageStart() ?? read()
export const useQuiz = create<Saved>(() => initial)

export function setAnswers(answers: QuizAnswers): void {
  const s = { ...useQuiz.getState(), answers: cleanAnswers(answers) }
  useQuiz.setState(s)
  write(s)
}

/** The questions were shown and left (finished or skipped): never asked again on a first run. Pins the apps. */
export function finishQuiz(): void {
  const s = { ...useQuiz.getState(), seen: true }
  useQuiz.setState(s)
  write(s)
  const rec = recommend(s.answers, PLANS)
  const pins = rec ? mergePins(usePrefs.getState().pinnedApps, rec.pins) : undefined
  if (pins) setPrefs({ pinnedApps: pins })
}

export const quizSeen = (): boolean => useQuiz.getState().seen

/** recommend() for the learner's answers; undefined when nothing was answered. */
export function useRecommendation(): Recommendation | undefined {
  const answers = useQuiz((s) => s.answers)
  return useMemo(() => recommend(answers, PLANS), [answers])
}

/** Setup keeps its VS Code step (nothing answered: yes). */
export function useNeedsVsCode(): boolean {
  const answers = useQuiz((s) => s.answers)
  return useMemo(() => recommend(answers, PLANS)?.vscode ?? true, [answers])
}

// ---- asking again from Settings --------------------------------------------------------------------------------------

const askers = new Set<() => void>()
/** The home window's flow listens (shell/flow/store.ts): it shows the questions over home. */
export function onQuizAsk(fn: () => void): () => void {
  askers.add(fn)
  // An ask made just before this window opened (Settings in another window opened it).
  try {
    const at = Number(localStorage.getItem(ASK_KEY))
    if (at && Date.now() - at < ASK_FRESH_MS) {
      localStorage.removeItem(ASK_KEY)
      queueMicrotask(fn)
    }
  } catch {
    /* no storage */
  }
  return () => askers.delete(fn)
}

/** Settings' "Change": here when this window has the flow, else through storage for the home window. */
export function askQuizAgain(): boolean {
  if (askers.size) {
    askers.forEach((fn) => fn())
    return true
  }
  try {
    localStorage.setItem(ASK_KEY, String(Date.now()))
  } catch {
    /* no storage */
  }
  return false
}

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) useQuiz.setState(read())
    if (e.key === ASK_KEY && e.newValue && askers.size) {
      try {
        localStorage.removeItem(ASK_KEY)
      } catch {
        /* no storage */
      }
      askers.forEach((fn) => fn())
    }
  })

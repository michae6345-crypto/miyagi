/**
 * Feature: onboarding-quiz. The learner's answers, saved in two places on this Mac, never sent anywhere:
 *   1. localStorage `miyagi.quiz` (read synchronously on every window's first paint; every miyagi window shares the
 *      origin, so the `storage` event carries a change to the others)
 *   2. userData/quiz.json through main (src/main/features/onboarding-quiz.ts: quiz:get / quiz:set, broadcast as
 *      quiz:changed), so the answers survive cleared web storage and main can hand them to the engine later.
 * Each save carries `at`; on start the newer copy wins and the older one is brought up to date. The engine doesn't
 * know the answers yet (agents/onboarding-quiz.md, Core requests).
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
import { bridge, isElectron, registerWebHandler } from '../../bridge'
import { setPrefs, usePrefs } from '../../core/prefs'
import { PLANS } from '../plans/catalog'
import { cleanAnswers, cleanSaved, mergePins, newer, NO_ANSWERS, recommend, recommendOrStart, type QuizAnswers, type Recommendation, type Saved } from './model'

const KEY = 'miyagi.quiz'
/** Settings' ask to see the questions again, as a timestamp (read by the home window, here or in another window). */
const ASK_KEY = 'miyagi.quiz.ask'
/** An ask older than this is stale (a window opened much later must not replay it). */
const ASK_FRESH_MS = 15_000

function read(): Saved {
  try {
    return cleanSaved(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return { answers: NO_ANSWERS, seen: false, at: 0 }
  }
}
function writeLocal(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, answers: s.answers, seen: s.seen, at: s.at }))
  } catch {
    /* no storage: the disk copy still holds them */
  }
}
/** The disk copy (main). Resolves true once main wrote it; false when it couldn't (the local copy still holds). */
function writeDisk(s: Saved): Promise<boolean> {
  return bridge
    .invoke<boolean>('quiz:set', { v: 1, answers: s.answers, seen: s.seen, at: s.at })
    .then((ok) => ok === true)
    .catch(() => false)
}
/** Save both copies; the promise is the disk write. */
function save(s: Saved): Promise<boolean> {
  useQuiz.setState(s)
  writeLocal(s)
  return writeDisk(s)
}

/** The stage's first-run fixtures play the quiz fresh (?flow=1&step=intro|login|consent|quiz), and ?quiz=… seeds answers. */
function stageStart(): Saved | undefined {
  if (isElectron || typeof location === 'undefined') return undefined
  const q = new URLSearchParams(location.search)
  const list = (k: string): string[] => (q.get(k) ?? '').split(',').filter(Boolean)
  if (q.has('quizTopics') || q.has('quizApps') || q.has('quizLevel')) {
    return { answers: cleanAnswers({ topics: list('quizTopics'), apps: list('quizApps'), level: q.get('quizLevel'), why: q.get('quizWhy') }), seen: true, at: Date.now() }
  }
  const step = q.get('flow') === '1' ? (q.get('step') ?? 'intro') : undefined
  if (step && ['intro', 'login', 'consent', 'quiz'].includes(step)) return { answers: NO_ANSWERS, seen: false, at: Date.now() }
  // A later step (screen, ready…): the questions were asked already in that fixture.
  if (step) return { ...read(), seen: true, at: Date.now() }
  return undefined
}

const staged = stageStart()
const initial = staged ?? read()
export const useQuiz = create<Saved>(() => initial)

// The stage has no main: keep a memory stand-in for userData/quiz.json, so the same calls work in the browser.
if (!isElectron) {
  let disk: unknown = null
  registerWebHandler('quiz:get', () => disk)
  registerWebHandler('quiz:set', (v) => {
    disk = v
    return true
  })
}

/**
 * Resolves once both copies are reconciled (or after QUIZ_LOAD_WAIT_MS): the flow waits on it before it decides
 * whether this run asks the questions, so a learner whose web storage was cleared isn't asked again.
 */
const QUIZ_LOAD_WAIT_MS = 500
export const quizLoaded: Promise<void> = staged
  ? Promise.resolve()
  : new Promise<void>((done) => {
      const t = setTimeout(done, QUIZ_LOAD_WAIT_MS)
      bridge
        .invoke<unknown>('quiz:get')
        .then((raw) => {
          const disk = cleanSaved(raw)
          const local = useQuiz.getState()
          const win = newer(local, disk)
          if (win !== local) {
            useQuiz.setState(win)
            writeLocal(win)
          } else if (local.at > disk.at) void writeDisk(local)
        })
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(t)
          done()
        })
    })

export function setAnswers(answers: QuizAnswers): void {
  void save({ ...useQuiz.getState(), answers: cleanAnswers(answers), at: Date.now() })
}

/**
 * The questions were shown and left (finished or skipped): never asked again on a first run. Pins the apps. Resolves
 * when the disk copy is written (true) or couldn't be (false); the local copy is written at once either way.
 */
export function finishQuiz(): Promise<boolean> {
  const s = { ...useQuiz.getState(), seen: true, at: Date.now() }
  const rec = recommend(s.answers, PLANS)
  const pins = rec ? mergePins(usePrefs.getState().pinnedApps, rec.pins) : undefined
  if (pins) setPrefs({ pinnedApps: pins })
  return save(s)
}

export const quizSeen = (): boolean => useQuiz.getState().seen

/** recommendOrStart() for the learner's answers: undefined only when the questions were never asked. */
export function useRecommendation(): Recommendation | undefined {
  const answers = useQuiz((s) => s.answers)
  const seen = useQuiz((s) => s.seen)
  return useMemo(() => recommendOrStart(answers, seen, PLANS), [answers, seen])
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

// Another window saved (main broadcasts every disk write): take it when it's newer.
bridge.onFeature('quiz:changed', (raw) => {
  const next = cleanSaved(raw)
  if (next.at > useQuiz.getState().at) {
    useQuiz.setState(next)
    writeLocal(next)
  }
})

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      const next = read()
      if (next.at >= useQuiz.getState().at) useQuiz.setState(next)
    }
    if (e.key === ASK_KEY && e.newValue && askers.size) {
      try {
        localStorage.removeItem(ASK_KEY)
      } catch {
        /* no storage */
      }
      askers.forEach((fn) => fn())
    }
  })

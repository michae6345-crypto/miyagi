/**
 * Feature: prebuild (MIC-197). The learner's first real lesson is built while they finish setup, so Home's "Start
 * here" is ready the moment they get there. Pure decisions only (store.ts does the sending and saving).
 *
 *   prepareGoal(answers, seen, plans)  the goal to build: Start here's lesson, once the questions were answered
 *   shouldPrepare(...)                 send learn {prepare: true} now? once per goal, only to an engine that lists
 *                                      "learn.prepare", connected and online
 *   applyPrepared(saved, prepared)     the record after the engine's `library.prepared`
 *   homeState(saved, goal)             what Start here shows: 'ready' | 'building' | undefined (today's card)
 *
 * Only the goal text Start lesson sends anyway goes to the engine, never the answers (MIC-135 is still open).
 */
import type { CatalogPlan, LessonPrepared } from '../../../../../../shared/contracts/events'
import { recommend, type QuizAnswers } from '../onboarding-quiz/model'

export const CAPABILITY = 'learn.prepare'
/** Sends of one goal across relaunches: the first, and one more if the app quit before it was saved. */
export const MAX_TRIES = 2

export type PrebuildState = 'building' | 'ready' | 'failed'
export type Prebuilt = { goal: string; state: PrebuildState; tries: number; id?: string; at: number }

export const sameGoal = (a: string, b: string): boolean => a.trim().toLowerCase().split(/\s+/).join(' ') === b.trim().toLowerCase().split(/\s+/).join(' ')

/** Start here's goal for these answers, only once the questions were left and something was answered. */
export function prepareGoal(answers: QuizAnswers, seen: boolean, plans: readonly CatalogPlan[]): string | undefined {
  if (!seen) return undefined
  const goal = recommend(answers, plans)?.featured.goal?.trim()
  return goal || undefined
}

export function shouldPrepare(o: { goal?: string; saved?: Prebuilt; sentThisRun: ReadonlySet<string>; connected: boolean; canPrepare: boolean; online: boolean }): boolean {
  const { goal, saved } = o
  if (!goal || !o.connected || !o.canPrepare || !o.online) return false
  if ([...o.sentThisRun].some((g) => sameGoal(g, goal))) return false
  if (!saved || !sameGoal(saved.goal, goal)) return true // a new goal (the learner changed an answer): build that one
  if (saved.state !== 'building') return false // saved, or it failed: Start lesson builds as it always did
  return saved.tries < MAX_TRIES // the app quit mid-build: once more
}

/** The record after a send of `goal`. */
export function sent(saved: Prebuilt | undefined, goal: string, now: number): Prebuilt {
  const tries = saved && sameGoal(saved.goal, goal) ? saved.tries + 1 : 1
  return { goal, state: 'building', tries, at: now }
}

/** The record after the engine's `prepared`; unchanged when it is about another goal. */
export function applyPrepared(saved: Prebuilt | undefined, p: LessonPrepared | undefined, now: number): Prebuilt | undefined {
  if (!saved || !p || typeof p.query !== 'string' || !sameGoal(saved.goal, p.query)) return saved
  if (p.state !== 'building' && p.state !== 'ready' && p.state !== 'failed') return saved
  if (p.state === saved.state && p.id === saved.id) return saved
  return { ...saved, state: p.state, id: p.state === 'ready' && typeof p.id === 'string' ? p.id : undefined, at: now }
}

/** What Home's Start here shows for `goal`. */
export function homeState(saved: Prebuilt | undefined, goal: string | undefined): 'ready' | 'building' | undefined {
  if (!saved || !goal || !sameGoal(saved.goal, goal)) return undefined
  return saved.state === 'failed' ? undefined : saved.state
}

export function cleanPrebuilt(raw: unknown): Prebuilt | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.goal !== 'string' || !r.goal.trim()) return undefined
  const state = r.state === 'ready' || r.state === 'failed' || r.state === 'building' ? r.state : undefined
  if (!state) return undefined
  const tries = typeof r.tries === 'number' && Number.isFinite(r.tries) ? Math.max(0, Math.floor(r.tries)) : MAX_TRIES
  return { goal: r.goal, state, tries, at: typeof r.at === 'number' ? r.at : 0, ...(typeof r.id === 'string' ? { id: r.id } : {}) }
}

/** Start here's kicker and line while its lesson is prepared: Ready once it is saved, a quiet spinner line meanwhile. */
export function featuredCopy(state: 'ready' | 'building' | undefined, sub: string): { kicker: string; sub: string; building?: true } {
  if (state === 'ready') return { kicker: 'Ready for you', sub }
  if (state === 'building') return { kicker: 'Start here', sub: 'Getting your lesson ready', building: true }
  return { kicker: 'Start here', sub }
}

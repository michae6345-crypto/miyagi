/**
 * Feature: lesson-card. Which lesson card is open (one at a time), who opened it, and a start in flight.
 *
 *   openLessonCard(ref, {start?, opener?, fallback?})   an entry point's inspect click (a plan row, a Library row, Home's
 *                                                       Up next, a Skills lesson link). `start`: the row's own start
 *                                                       (PlanPage's onStart(i)), so the card starts it the same way.
 *   closeLessonCard(restore?)                           Esc, a click outside, Close. Focus goes back to the opener.
 *
 * Start uses the paths the rows used before, never a new one: a plan lesson goes through plans/store startLesson /
 * startPlan (plan: {id, index}, exactly PlanPage's onStart), a saved lesson through library/store start(id, cont) with
 * cont only when it is in progress (the Home Continue rule). The card closes on its own when the page changes, a plan
 * view opens, the Library's own preview opens, or the lesson starts (lesson.ready).
 */
import { create } from 'zustand'
import { onMessage } from '../../core/bus'
import { start as startSaved, useLibrary } from '../library/store'
import { planById } from '../plans/catalog'
import { myPlan, startLesson, startPlan, usePlans } from '../plans/store'
import { useShell } from '../shell/store'
import { activeTarget, restoreFocus, type FocusTarget } from './focus'
import { refKey, type CardAction, type LessonRef } from './model'

type State = {
  ref?: LessonRef
  /** refKey of a plan lesson whose start is in flight (a saved lesson's is useLibrary().starting). */
  starting?: string
}

export const useLessonCard = create<State>(() => ({}))
const set = useLessonCard.setState
const get = useLessonCard.getState

/** How long a plan start shows busy before it lets the learner try again (library/store waits as long). */
const START_MS = 15_000

let opener: { el: FocusTarget | null; fallback?: string } | undefined
let rowStart: { key: string; fn: () => void } | undefined
let startTimer: ReturnType<typeof setTimeout> | undefined

export type OpenOptions = {
  /** The row's own start for this lesson (else the plan start PlanPage uses). */
  start?: () => void
  /** Where focus goes back on close (default: the element focused now). */
  opener?: FocusTarget | null
  /** A selector for the opener when a re-render replaced it ('[data-plan-lesson="6"]'). */
  fallback?: string
  /** Swap the lesson in an open card (its "Up next"): the original opener keeps its place. */
  keepOpener?: boolean
}

export function openLessonCard(ref: LessonRef, o: OpenOptions = {}): void {
  if (!o.keepOpener || !opener) opener = { el: o.opener !== undefined ? o.opener : activeTarget(), fallback: o.fallback }
  rowStart = o.start ? { key: refKey(ref), fn: o.start } : undefined
  clearTimeout(startTimer)
  set({ ref, starting: undefined })
}

/** Close the card; `restore`: give focus back to what opened it (not when the page under it changed). */
export function closeLessonCard(restore = true): void {
  if (!get().ref) return
  const o = opener
  opener = undefined
  rowStart = undefined
  clearTimeout(startTimer)
  set({ ref: undefined, starting: undefined })
  if (restore && o) void restoreFocus(o.el, o.fallback)
}

/** A plan lesson's start, as PlanPage's rows do it: the learner's plan, else the catalog plan (added first). */
export function startPlanLesson(planId: string, index: number): void {
  const mine = myPlan(planId)
  const plan = planById(planId)
  if (mine) startLesson(mine, index)
  else if (plan) startPlan(plan, index)
}

/** The card's one primary action. */
export function startFromCard(a: CardAction): void {
  if (!a.can) return
  if (a.kind === 'library') {
    void startSaved(a.id, a.cont)
    return
  }
  const key = refKey({ kind: 'plan', planId: a.planId, index: a.index })
  if (get().starting === key) return
  if (rowStart?.key === key) rowStart.fn()
  else startPlanLesson(a.planId, a.index)
  clearTimeout(startTimer)
  set({ starting: key })
  startTimer = setTimeout(() => {
    if (get().starting === key) set({ starting: undefined })
  }, START_MS)
}

/** Is this card's start in flight. */
export function useStarting(a: CardAction | undefined): boolean {
  const plan = useLessonCard((s) => (a?.kind === 'plan' ? s.starting === refKey({ kind: 'plan', planId: a.planId, index: a.index }) : false))
  const lib = useLibrary((s) => (a?.kind === 'library' ? s.starting === a.id : false))
  return plan || lib
}

// The lesson started: the card's job is done (the Library start closes this window after lesson.ready too).
onMessage('lesson.ready', () => closeLessonCard(false))
onMessage('error', () => {
  if (get().starting) set({ starting: undefined })
})
// The page under it changed (the page keys, a skill chip going to Skills, a plan link): the card belongs to the old page.
useShell.subscribe((s, p) => {
  if (s.page !== p.page) closeLessonCard(false)
})
usePlans.subscribe((s, p) => {
  if (s.view !== p.view || (s.dialog && !p.dialog)) closeLessonCard(false)
})
useLibrary.subscribe((s, p) => {
  if (s.openId && s.openId !== p.openId) closeLessonCard(false)
})

/** Tests only. */
export function _openerForTest(): { el: FocusTarget | null; fallback?: string } | undefined {
  return opener
}

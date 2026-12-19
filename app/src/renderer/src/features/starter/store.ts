/**
 * Feature: starter (MIC-196). The starter lesson's state in a window (flow.ts has the rules).
 *
 *   starterDue()          You're ready offers it: never shown before on this Mac (localStorage, every window shares it)
 *   openStarter()         its first step (the browser stage's ?starter=hold|done opens on that step)
 *   send(event)           a click, the keys, a tick, main's ptt:state
 *   finishStarter(how)    Go to Home or Skip: remembered for good, and the old sample tour is declined with it (the
 *                         starter replaces it, MIC-124), so main's auto tour never pops over Home after it
 *
 * Keys: the window's own keydown / keyup (the setup window has focus right after Ready's click), so the hold works
 * with no helper running at all. main's ptt:state (usePtt) passes it too when the helper heard the hold.
 */
import { create } from 'zustand'
import { isElectron } from '../../bridge'
import { declineTour } from '../tips/tourStore'
import { usePtt } from '../ptt/store'
import { CHEER_MS, createSeen, initialStarter, reduceStarter, STEPS, type StarterEvent, type StarterOutcome, type StarterState, type StarterStep } from './flow'

const storage = (() => {
  // The browser stage keeps it in memory (stage shots and walks start fresh), like features/buddy skin.ts.
  if (!isElectron || typeof window === 'undefined') return undefined
  try {
    return window.localStorage
  } catch {
    return undefined
  }
})()
const seen = createSeen(storage)

type Store = StarterState & { open: boolean; startedAt?: number }
export const useStarter = create<Store>(() => ({ ...initialStarter(), open: false }))
const set = useStarter.setState
const get = useStarter.getState

export const starterDue = (): boolean => seen.due()

let cheerTimer: ReturnType<typeof setTimeout> | undefined

export function openStarter(step: StarterStep = 'click'): void {
  clearTimeout(cheerTimer)
  set({ ...initialStarter(step), open: true, startedAt: Date.now() })
}

export function send(e: StarterEvent): void {
  const s = get()
  if (!s.open) return
  const next = reduceStarter(s, e)
  if (next === s) return
  set(next)
  // A pass cheers, then moves on by itself.
  if (next.cheer && !s.cheer) {
    clearTimeout(cheerTimer)
    cheerTimer = setTimeout(() => send({ type: 'next' }), CHEER_MS)
  }
}

export function finishStarter(how: StarterOutcome): void {
  const s = get()
  clearTimeout(cheerTimer)
  seen.mark({ outcome: how, startedAt: s.startedAt, firstPassAt: s.firstPassAt, endedAt: Date.now() })
  declineTour()
  set({ open: false })
}

// main's helper heard a hold (only when push to talk or Talk to bon runs it): that is a pass too.
usePtt.subscribe((p, prev) => {
  if (p.ptt.phase !== prev.ptt.phase) send({ type: 'ptt', phase: p.ptt.phase, at: Date.now() })
})

/** Browser stage: ?starter=click|hold|done opens that step at once (shots, and by hand). */
export function stageStep(): StarterStep | undefined {
  if (isElectron || typeof location === 'undefined') return undefined
  const q = new URLSearchParams(location.search).get('starter')
  return STEPS.find((x) => x === q)
}

/**
 * Feature: drawer (v2). Step navigation (beta feedback Dec 6, MIC-155): where the learner is, and the latest step they
 * reached, so a learner who went Back can return.
 *
 *   viewed   the engine's current step (core/lesson stepId). Back makes the engine start the previous step.
 *   latest   the furthest step started in this lesson (step.started index), kept here: the engine has no "furthest" event.
 *   Next     one step forward, only through steps already reached (never past latest).
 *   Continue the jump straight to latest ("Continue to step 3").
 * Next and Continue send action goto_step {text: stepId}; only an engine that lists "goto_step" in engine.hello gets it.
 * Imports core only.
 */
import { create } from 'zustand'
import { onMessage, onUi } from '../../../core/bus'
import { canSend } from '../../../core/lesson'
import { sendAction } from '../../../core/shortcuts'

type NavState = { latestId?: string; latestIndex: number }

const empty: NavState = { latestId: undefined, latestIndex: -1 }
export const useStepNavStore = create<NavState>(() => ({ ...empty }))
const set = useStepNavStore.setState

/** The engine started a step: it is the latest one when it is at or past the furthest so far. */
export function noteStarted(p: { stepId: string; index?: number }, steps: ReadonlyArray<{ id: string }> = []): void {
  const at = typeof p.index === 'number' && p.index >= 0 ? p.index : steps.findIndex((s) => s.id === p.stepId)
  const s = useStepNavStore.getState()
  if (at >= s.latestIndex) set({ latestId: p.stepId, latestIndex: at })
}
export const resetNav = (): void => set({ ...empty })

onMessage('step.started', (p) => noteStarted(p))
onMessage('lesson.ready', resetNav)
onMessage('lesson.ended', (p) => {
  if ((p.reason as string | undefined) === 'interrupted') return
  resetNav()
})
onUi('reset', resetNav)
// A new engine connection: an engine that restarted and restored the lesson knows only the step it restored (goto_step
// would answer "Not there yet"), so the latest step starts over from the next step.started. Safe side: after a plain
// reconnect Continue waits for the learner to move on again.
onMessage('engine.hello', resetNav)

export type StepNav = {
  /** 0-based position of the step on screen; -1 before the first. */
  index: number
  /** 0-based position of the latest step reached (>= index once known). */
  latestIndex: number
  latestId?: string
  /** Back: there is a step before this one. */
  canBack: boolean
  /** Next: the next step is one the learner already reached (and the engine can go there). */
  canForward: boolean
  nextId?: string
  /** The learner is on an earlier step than their latest: "Continue to step N" takes them back. */
  behind: boolean
}

/** The one rule, pure (tests call it). holding: Les-Passed is up, whose own "Next step" moves on (no Next beside Back). */
export function stepNav(x: {
  steps: ReadonlyArray<{ id: string }>
  index: number
  latestId?: string
  latestIndex: number
  holding: boolean
  canGoto: boolean
}): StepNav {
  const known = x.latestId ? x.steps.findIndex((s) => s.id === x.latestId) : -1
  const latestIndex = Math.max(x.index, known >= 0 ? known : x.latestIndex)
  const latestId = latestIndex === x.index ? x.steps[x.index]?.id : (x.latestId ?? x.steps[latestIndex]?.id)
  const behind = x.canGoto && !x.holding && x.index >= 0 && x.index < latestIndex && !!latestId
  const nextId = behind ? x.steps[x.index + 1]?.id : undefined
  return { index: x.index, latestIndex, latestId, canBack: x.index > 0, canForward: !!nextId, nextId, behind }
}

/** The engine capability (engine.hello) and the action kind are the same word. */
export const GOTO = 'goto_step' as const

/** Next and Continue: start a step the learner already reached. */
export function goToStep(stepId: string | undefined): void {
  if (!stepId || !canSend(GOTO)) return
  sendAction('goto_step', stepId) // the literal kind: scripts/check_contract.py finds the sender by it
}

/**
 * Feature: shell / flow. The first run, inside the home window (Michael, Nov 21: "ONE app", never a login window
 * floating over home). The flow layer covers the whole window, sidebar included, until setup is over; then it hands
 * the window to home.
 *
 *   pending  a first open of the home window on this Mac: it asks main whether the flow is on (onboarding:get)
 *   intro    the branded intro (features/onboarding Intro), the first time only
 *   login    "Sign in to miyagi" (features/auth Login), while main says the login is needed
 *   consent  what miyagi sends, that it is AI, the "I agree" checkbox (features/onboarding Consent, R05 and R06),
 *            while main says this build's policy version isn't agreed to yet. Always before setup: no macOS prompt
 *            and no capture before it
 *   quiz     a few quick questions (features/onboarding-quiz: what to learn, which apps, how new, why), once per
 *            Mac, after consent and before setup, so the answers can trim setup (no VS Code step for Blender only)
 *   setup    guided setup (features/onboarding Guided): Screen Recording, Accessibility, VS Code, Getting miyagi ready
 *   ready    You're ready (or Review setup when something the learner can fix is left)
 *   leaving  the hand-off: the flow fades, the sidebar slides in, the bonsai lands in the sidebar, Home rises
 *   off      home as usual
 *
 * Main decides (main/features/onboarding.ts onboarding:get): the flow is on whenever the launch gate is closed
 * (common/gate.ts: login, then setup), on every launch, not only the first one (Michael, Nov 21: "like it's just
 * starting from new"). It starts on the first part still needed: the login (after the intro, once per Mac), else
 * setup. Home stays covered until the gate opens: a login with setup already through goes straight home after it, and
 * a sign-out (the gate closing again, feat:onboarding:gate) brings the flow back at the login. Without a gate in the
 * answer (an older main, the stage) the old rule holds: flow = setup not done on this Mac and not put off.
 * The guided step on screen is saved (onboarding:step), so a relaunch for Screen Recording lands back on it.
 *
 * In Electron every open waits on 'pending' (the window's plain paper for a few ms) for main's answer, so home never
 * shows over a closed gate. The stage keeps its remembered 'off' (OFF_KEY in localStorage) for a quick first paint.
 *
 * Again (reopenFlow): every ask for setup after the first run (home's Finish setup, the sidebar's Setup, Engine and
 * Cloud rows, Settings' Open setup, here or from the tray's Settings) runs guided setup over home, in this same window:
 * core/surfaces.ts openOnboarding calls requestSetup here (setSetupOpener), and from any other window it opens this
 * one with {setup} (Shell.tsx). Home stays mounted underneath; the flow fades in over it and out again, and the bonsai
 * stays in the sidebar. It is never a trap: "Back to home" (and Esc) in every phase, and You're ready's primary is
 * Done (leaveAgain): back to home, no lesson started.
 */
import { create } from 'zustand'
import { cleanGate, firstNeeded, type GateView } from '../../../../../common/gate'
import { bridge, isElectron } from '../../../bridge'
import { setSetupOpener } from '../../../core/surfaces'
import { markDone, markIntroSeen, useOnboarding, type GuidedStepId } from '../../onboarding/store'
import { stageFlowStep } from '../../onboarding/web'
import { onQuizAsk, quizLoaded, quizSeen } from '../../onboarding-quiz/store'
import { requestAutoTour } from '../../tips/tourStore'
import { ARRIVE_MS } from './motion'
import { phaseAfter } from './phases'

export type FlowPhase = 'pending' | 'intro' | 'login' | 'consent' | 'quiz' | 'setup' | 'ready' | 'leaving' | 'off'

type State = {
  phase: FlowPhase
  /** The login screen is part of this run (main: login on, nobody signed in, no choice made yet). */
  login: boolean
  /** The consent screen is part of this run (main: this build's policy version not agreed to yet). */
  consent: boolean
  /** The guided step saved before a relaunch: the walk opens there. */
  resume?: GuidedStepId
  /** Setup reopened over home (reopenFlow): home stays mounted under the flow, the bonsai stays in the sidebar. */
  again: boolean
  /** The launch gate as main last said (onboarding:get, feat:onboarding:gate). undefined: main sent none. */
  gate?: GateView
}

/** Remembered "no flow here" (setup done or put off), read synchronously on the next open of the window. */
const OFF_KEY = 'miyagi.flow.off'
function readOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === '1'
  } catch {
    return false
  }
}
function writeOff(off: boolean): void {
  try {
    if (off) localStorage.setItem(OFF_KEY, '1')
    else localStorage.removeItem(OFF_KEY)
  } catch {
    /* no storage: the next open waits for main's answer, as on a first run */
  }
}

/** The stage's ?flow=1 always plays the flow (its localStorage outlives a run). */
const stageFlow = !isElectron && !!stageFlowStep()

export const useFlow = create<State>(() => ({ phase: !isElectron && !stageFlow && readOff() ? 'off' : 'pending', login: false, consent: false, again: false }))
const set = useFlow.setState
const get = useFlow.getState

/** onboarding:get, as main/features/onboarding.ts answers it. */
type FlowGet = { done?: boolean; introSeen?: boolean; flow?: boolean; login?: boolean; consent?: boolean; step?: string; gate?: unknown }

const STEPS: readonly GuidedStepId[] = ['screen', 'accessibility', 'companion', 'engine']
const asStep = (s: unknown): GuidedStepId | undefined => STEPS.find((x) => x === s)
/** An answer that never comes must not leave the window blank. */
const GET_WAIT_MS = 1500

/** The flow layer is up (pending shows only the window's plain paper: neither home nor the flow, for a few ms). */
export const flowCovers = (p: FlowPhase): boolean => p === 'intro' || p === 'login' || p === 'consent' || p === 'quiz' || p === 'setup' || p === 'ready'

/** The quick questions are still to be asked on this Mac (asked once: answered or skipped). */
const quizWanted = (): boolean => !quizSeen()

/** The consent screen is still needed: the gate's consent part when main sends a gate, else onboarding:get's consent. */
const consentNeeded = (gate: GateView | undefined, r: FlowGet | undefined): boolean => (gate ? !gate.consent : r?.consent === false)

let started = false
/** 'off' is a guess (remembered, or main took too long), not the learner's choice: main's answer may still start the flow. */
let guessed = get().phase === 'off'

/** The home window asks once, when it first renders. */
export function initFlow(): void {
  if (started) return
  started = true
  setSetupOpener(requestSetup)
  onQuizAsk(reopenQuiz)
  const fallback = setTimeout(() => {
    if (get().phase !== 'pending') return
    guessed = true
    set({ phase: 'off' })
  }, GET_WAIT_MS)
  bridge
    .invoke<FlowGet>('onboarding:get')
    // The quiz's saved answers (localStorage and userData/quiz.json) are reconciled first, so "asked already" is known.
    .then((r) => quizLoaded.then(() => r))
    .then((r) => {
      clearTimeout(fallback)
      const gate = r?.gate === undefined ? undefined : cleanGate(r.gate)
      // The gate decides when main sends it: closed = the flow, at the first part still needed.
      const on = gate ? !gate.open : !!r?.flow
      set({ gate })
      writeOff(!on)
      const p = get().phase
      if (!on) {
        if (p === 'pending') set({ phase: 'off' })
        return
      }
      // On: start it, unless the learner already left it or reopened it themselves.
      if (p !== 'pending' && !(p === 'off' && guessed)) return
      guessed = false
      const login = gate ? firstNeeded(gate) === 'login' : r?.login === true
      const consent = consentNeeded(gate, r)
      set({ login, consent, resume: asStep(r?.step), again: false, phase: !r?.introSeen ? 'intro' : phaseAfter('intro', { login, consent, quiz: quizWanted() && !r?.step }) })
    })
    .catch(() => {
      clearTimeout(fallback)
      if (get().phase === 'pending') set({ phase: 'off' })
    })
}

export function endIntro(): void {
  markIntroSeen()
  set({ phase: phaseAfter('intro', { ...get(), quiz: quizWanted() }) })
}

/**
 * Signed in, or "Continue without an account" (auth:continue already told main): on to consent while it is needed,
 * else setup, or straight home when setup is already done or put off on this Mac (a later launch: the login was all
 * the gate still needed).
 */
export function endLogin(): void {
  if (get().consent) return set({ phase: 'consent', login: false })
  if (get().gate?.setup) return handHome()
  set({ phase: phaseAfter('login', { login: false, consent: false, quiz: quizWanted() }), login: false })
}

/**
 * The consent screen's Continue, after main recorded it (onboarding/store agree()): on to setup, or straight home when
 * setup is already done or put off (a build with a newer policy version asking again).
 */
export function endConsent(): void {
  set({ consent: false })
  if (get().gate?.setup) return handHome()
  set({ phase: phaseAfter('consent', { login: false, consent: false, quiz: quizWanted() }) })
}

/**
 * The questions' last Continue or Skip (the quiz saved its answers): on to setup, which now reads them. Asked again
 * from Settings (reopenQuiz): back to home.
 */
export function endQuiz(): void {
  if (get().again) return handHome()
  if (get().gate?.setup) return handHome()
  set({ phase: 'setup' })
}

let quizWantedLater = false
useFlow.subscribe((s) => {
  if (!quizWantedLater) return
  if (flowCovers(s.phase)) quizWantedLater = false // a first run came up instead: it asks if it needs to
  else if (s.phase === 'off') {
    quizWantedLater = false
    reopenQuiz()
  }
})

/**
 * Settings' "Change" on the questions (onboarding-quiz askQuizAgain): the questions over home, in this window, then back
 * to home. Nothing about setup changes; "Back to home" and Esc leave at any question.
 */
export function reopenQuiz(): void {
  const p = get().phase
  // The window is still deciding or handing over (opened by Settings in another window): once home is there.
  if (p === 'pending' || p === 'leaving') {
    quizWantedLater = true
    return
  }
  if (p !== 'off') return
  clearTimeout(arriveTimer)
  guessed = false
  putOff = false
  set({ phase: 'quiz', login: false, again: true })
}

/** Back to home with nothing marked (no done, no later): the gate opens on main's side by itself. */
function handHome(): void {
  guessed = false
  writeOff(true)
  set({ phase: 'leaving', login: false })
  clearTimeout(arriveTimer)
  arriveTimer = setTimeout(() => set({ phase: 'off', again: false }), ARRIVE_MS)
}

export const toReady = (): void => set({ phase: 'ready' })
export const backToSetup = (): void => set({ phase: 'setup', resume: undefined })

let arriveTimer: ReturnType<typeof setTimeout> | undefined
/** Hand the window to home. `done`: setup is finished (Start); false: "Set up later". */
export function finishFlow(done: boolean): void {
  const p = get().phase
  if (p === 'off' || p === 'leaving') return
  if (done) markDone()
  else bridge.invoke('onboarding:later').catch(() => undefined)
  guessed = false
  writeOff(true)
  set({ phase: 'leaving' })
  clearTimeout(arriveTimer)
  arriveTimer = setTimeout(() => set({ phase: 'off', again: false }), ARRIVE_MS)
}

/** Setup was put off ("Set up later") when it was opened again: leaving before it is done puts it off again. */
let putOff = false

/**
 * Guided setup again, over home in this window: main forgets "Set up later" (onboarding:resume, so a relaunch for
 * Screen Recording comes back to the step), the walk opens on the first step not done (or You're ready).
 */
export function reopenFlow(): void {
  if (get().phase !== 'off') return
  clearTimeout(arriveTimer)
  putOff = !useOnboarding.getState().done
  bridge.invoke('onboarding:resume').catch(() => undefined)
  guessed = false
  writeOff(false)
  set({ phase: 'setup', resume: undefined, login: false, again: true })
}

/** Setup asked for while the window is still deciding or handing over: run it once home is there. */
let wanted = false
/** Any ask for setup in this window (core/surfaces.ts openOnboarding, the {setup} window arg). */
export function requestSetup(): void {
  const p = get().phase
  if (p === 'off') reopenFlow()
  else if (p === 'pending' || p === 'leaving') wanted = true
  // Otherwise the flow is on screen already.
}
useFlow.subscribe((s) => {
  if (!wanted) return
  if (flowCovers(s.phase)) wanted = false // the first run itself started: it is the setup asked for
  else if (s.phase === 'off') {
    wanted = false
    reopenFlow()
  }
})

/**
 * Setup again, handed back to home ("Back to home", Esc, You're ready's Done): never a lesson (no library.start), never
 * "Set up later" of its own. `done`: You're ready's Done (setup finished, as Start would mark it). Leaving before setup
 * is done puts back only the learner's own earlier "Set up later" that reopenFlow cleared, so the next launch doesn't
 * open on the first-run flow; setup that was done stays done.
 */
export function leaveAgain(done = false): void {
  const s = get()
  if (!s.again || !flowCovers(s.phase)) return
  if (done) markDone()
  else if (putOff && !useOnboarding.getState().done) bridge.invoke('onboarding:later').catch(() => undefined)
  putOff = false
  writeOff(true)
  set({ phase: 'leaving' })
  clearTimeout(arriveTimer)
  arriveTimer = setTimeout(() => set({ phase: 'off', again: false }), ARRIVE_MS)
}

// The gate closing again while home shows (a sign-out): the flow covers home again, at the part now needed.
bridge.onFeature('onboarding:gate', (raw) => {
  const gate = cleanGate(raw)
  set({ gate })
  if (!started || gate.open || get().phase !== 'off') return
  clearTimeout(arriveTimer)
  const login = firstNeeded(gate) === 'login'
  const consent = !gate.consent
  guessed = false
  writeOff(false)
  set({ login, consent, resume: undefined, again: false, phase: login ? 'login' : phaseAfter('login', { login, consent, quiz: quizWanted() }) })
})

// Home is on screen with the first run over (handed over, put off, or no flow needed at all): the first-lesson
// walkthrough's turn. Main starts it once, only when a first run made it due and it was never seen (welcome → sign
// in → permissions → tour); setup opened again over home never asks.
useFlow.subscribe((s, prev) => {
  if (s.phase === 'off' && prev.phase !== 'off' && !prev.again) requestAutoTour()
})

// Remember the guided step on screen (main writes it to onboarding.json) while the flow runs, so a relaunch for
// Screen Recording comes back to the same step instead of the intro.
useOnboarding.subscribe((s, prev) => {
  if (!s.step || s.step === prev.step) return
  const p = get().phase
  if (p === 'setup') bridge.invoke('onboarding:step', s.step).catch(() => undefined)
})

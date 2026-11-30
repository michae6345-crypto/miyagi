/**
 * Feature: voice-ask. Talk to bon on the dashboard (Michael, Nov 29): the home window's side.
 *
 *   in front  while the dashboard's bon row is mounted, Talk to bon is on and this window has focus, it writes the time
 *             to HOME_KEY every HOME_BEAT_MS (bubbleState.ts); only this window touches the key. The overlay, which
 *             routes a hold's words, reads it, and so does this row: with no lesson, the hold is this row's (in a lesson
 *             it stays the overlay's: bon's bubble and the right panel). Decided once per hold, when the mic opens.
 *   the hold  the same live bubble as beside bon (Bubble.tsx), from push to talk's state, its partials and mic levels:
 *             listening -> thinking -> the answer here. Nothing heard: "I didn't catch that."
 *   answers   bon.answer whose askId starts with HOME_ASK: the overlay sends the held question's, this window its
 *             Simpler / More / Try again.
 *   the button  talk(): press and hold, or click to start and click again (bubbleState.ts talkButton), through main's
 *             ptt:talk (the helper's hold command). Same session rules as the keys.
 *
 * Nothing here runs while Talk to bon is off: no beat, no state, no ask.
 */
import { create } from 'zustand'
import { cmd } from '../../../../common/wire'
import type { BonAnswer } from '../../../../../../shared/contracts/events'
import { bridge, isElectron } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend, useLesson } from '../../core/lesson'
import { onPttLevel, onPttPartial, usePtt } from '../ptt/store'
import { stripWake } from '../ptt/wake'
import {
  faceFor,
  homeInFront,
  HOME_ASK,
  HOME_BEAT_MS,
  HOME_KEY,
  isHomeAsk,
  pushLevel,
  QUIET,
  stripCall,
  talkButton,
  TALK_IDLE,
  type BubbleError,
  type BubblePhase,
  type TalkButton
} from './bubbleState'

export type HomeAnswer = {
  askId: string
  question: string
  style: 'plain' | 'simpler' | 'more'
  pending: boolean
  /** Under the row. A held question's opens when its answer comes (the bubble says Thinking); Simpler / More keep it. */
  shown: boolean
  title?: string
  lines?: string[]
  error?: 'failed' | 'cap' | 'offline'
}

type State = {
  phase: BubblePhase
  words: string
  levels: number[]
  error?: BubbleError
  holdId?: string
  answer?: HomeAnswer
  button: TalkButton
}

const REST = { phase: 'idle' as BubblePhase, words: '', levels: [...QUIET], error: undefined, holdId: undefined }
export const useHomeTalk = create<State>(() => ({ ...REST, levels: [...QUIET], button: TALK_IDLE }))
const get = useHomeTalk.getState
const set = useHomeTalk.setState

/** After the keys are up, the answer's pending line normally comes within a moment; past this, the row rests. */
export const HOME_WAIT_MS = 2500
export const ANSWER_MAX_MS = 35_000
const ERROR_MS = 3200

const on = (): boolean => usePtt.getState().voiceAsk
let mounted = 0
let beat: ReturnType<typeof setInterval> | undefined
let waitTimer: ReturnType<typeof setTimeout> | undefined
let errTimer: ReturnType<typeof setTimeout> | undefined
let askTimer: ReturnType<typeof setTimeout> | undefined
let seq = 0
const RUN = isElectron ? `w${Date.now().toString(36)}-` : 'w'
/** A hold decided not to be this row's (when its mic opened): never taken over later in the hold. */
let skipped: string | undefined
/** The answers this row waits for: the held question's (HOME_ASK + the hold's id, the overlay sends it) and its own
 *  follow-ups. Any other bon-home- answer is not this row's. */
const expected = new Set<string>()

/** This window is the one the learner is looking at. */
const inFront = (): boolean =>
  typeof document !== 'undefined' && (typeof document.hasFocus !== 'function' || document.hasFocus()) && document.visibilityState !== 'hidden'
const inLessonNow = (): boolean => !!useLesson.getState().lesson && !!useLesson.getState().stepId
/** This hold is the row's: Talk to bon on, the row on screen, no lesson, and the same "Home in front" signal the overlay
 *  routes by (homeInFront), so the two windows never disagree. Decided once, when the mic opens. */
const mine = (): boolean => on() && mounted > 0 && faceFor(inLessonNow(), homeInFront()) === 'home'

/** Only the window that shows the row ever writes or clears the key (another window's focus says nothing about it). */
function writeBeat(): void {
  if (mounted === 0) return
  try {
    if (on() && inFront()) localStorage.setItem(HOME_KEY, String(Date.now()))
    else localStorage.removeItem(HOME_KEY)
  } catch {
    // private window: the overlay answers in its own panel
  }
}

/** The row is on screen (Dashboard.tsx). Returns its unmount. */
export function mountHome(): () => void {
  mounted += 1
  writeBeat()
  if (!beat) beat = setInterval(writeBeat, HOME_BEAT_MS)
  return () => {
    mounted = Math.max(0, mounted - 1)
    if (mounted === 0) {
      if (beat) clearInterval(beat)
      beat = undefined
      try {
        localStorage.removeItem(HOME_KEY)
      } catch {
        /* nothing to clear */
      }
      stopTalk()
    }
  }
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('focus', writeBeat)
  // A held or clicked button never keeps listening after the window goes to the back or closes: the hold is cancelled.
  const away = (): void => {
    if (mounted === 0) return
    writeBeat()
    stopTalk()
  }
  window.addEventListener('blur', away)
  window.addEventListener('pagehide', away)
}

function rest(): void {
  clearTimeout(waitTimer)
  clearTimeout(errTimer)
  set({ ...REST, levels: [...QUIET] })
}

function errorLine(error: BubbleError): void {
  clearTimeout(waitTimer)
  clearTimeout(errTimer)
  set({ phase: 'error', error, levels: [...QUIET] })
  errTimer = setTimeout(rest, ERROR_MS)
}

// ---- the hold ----

usePtt.subscribe((s, prev) => {
  if (!s.voiceAsk) {
    if (get().phase !== 'idle' || get().answer) set({ ...REST, levels: [...QUIET], answer: undefined, button: TALK_IDLE })
    return
  }
  const now = s.ptt
  const was = prev.ptt
  if (now.phase === 'listening') {
    if (now.id !== get().holdId) {
      if (now.id === skipped) return
      if (!mine()) {
        skipped = now.id
        return
      }
      clearTimeout(waitTimer)
      clearTimeout(errTimer)
      set({ phase: 'listening', words: '', levels: [...QUIET], error: undefined, holdId: now.id })
    }
    set({ words: stripCall(stripWake(now.text)) })
    return
  }
  if (now.id && now.id === get().holdId && now.phase === 'sending') {
    expected.add(`${HOME_ASK}${now.id}`) // already now: the overlay's release safety net can ask before the hold is at rest
    set({ phase: 'thinking', levels: [...QUIET], words: stripCall(stripWake(now.text)) || get().words })
    return
  }
  if (now.phase === 'idle' && was.id && was.id === skipped) skipped = undefined
  if (now.phase === 'idle' && was.id && was.id === get().holdId && (was.phase === 'listening' || was.phase === 'sending')) {
    if (now.lastCancel === 'empty' || (was.phase === 'sending' && !get().words)) return errorLine('empty')
    if (was.phase !== 'sending') return rest() // Esc, a key, the cap: nothing was asked
    if (!useLesson.getState().connected) return errorLine('offline')
    // The overlay is sending it (HOME_ASK + this hold's id): Thinking until its pending line comes, or rest.
    expected.add(`${HOME_ASK}${was.id}`)
    clearTimeout(waitTimer)
    waitTimer = setTimeout(() => {
      if (get().phase === 'thinking' && !get().answer?.pending) rest()
    }, HOME_WAIT_MS)
  }
  if (now.phase === 'error' && was.phase !== 'error' && get().phase === 'listening') rest() // the mic is off: the island card asks
})

// Whatever ended a hold (a release, the 60 s cap, Esc, the mic off before it opened, the helper restarting), the button
// lets go too, and tells the helper (a button hold is only over for it when it hears "up": until then no new hold starts).
usePtt.subscribe((s, prev) => {
  const ended = (s.ptt.phase === 'idle' || s.ptt.phase === 'error') && prev.ptt.phase !== s.ptt.phase
  if (ended && get().button.mode !== 'idle') releaseButton()
})
function releaseButton(): void {
  set({ button: TALK_IDLE })
  bridge.invoke('ptt:talk', false).catch(() => undefined)
}

onPttLevel((l) => {
  if (get().phase !== 'listening' || l.id !== get().holdId) return
  set({ levels: pushLevel(get().levels, l.v) })
})
// An older helper (no levels): a beat per partial. Real levels win (the helper sends one every ~85 ms).
let lastLevel = 0
onPttLevel(() => {
  lastLevel = Date.now()
})
onPttPartial((p) => {
  if (get().phase !== 'listening' || p.id !== get().holdId || Date.now() - lastLevel < 400) return
  set({ levels: pushLevel(get().levels, 0.45 + ((p.text.length * 7) % 5) / 10) })
})

// ---- the answers ----

onMessage('bon.answer', (p: BonAnswer) => {
  if (!isHomeAsk(p.askId) || !on()) return
  const a = get().answer
  if (p.pending) {
    // The held question's (its id is the hold's) or a follow-up of ours. A follow-up keeps the answer shown (dimmed).
    if (a?.askId === p.askId || !expected.has(p.askId)) return
    clearTimeout(waitTimer)
    clearTimeout(askTimer)
    askTimer = setTimeout(() => timeout(p.askId), ANSWER_MAX_MS)
    const follow = !!a && a.shown && a.question === p.question
    set({
      ...(follow ? {} : { phase: 'thinking' as const }),
      answer: { askId: p.askId, question: p.question ?? a?.question ?? '', style: p.style ?? 'plain', pending: true, shown: follow, ...(follow ? { title: a.title, lines: a.lines } : {}) }
    })
    return
  }
  if (!a || a.askId !== p.askId) return
  expected.delete(p.askId)
  clearTimeout(askTimer)
  if (p.error === 'empty') {
    set({ answer: undefined })
    return errorLine('empty')
  }
  if (p.error) {
    settle(p.askId, { ...a, pending: false, shown: true, error: p.error })
    return
  }
  settle(p.askId, { ...a, pending: false, shown: true, error: undefined, title: p.title || a.title || 'bon', lines: (p.lines ?? []).slice(0, 4) })
})

/**
 * An answer (or its error) is in: the row rests, unless a newer hold is in progress (listening, or thinking about another
 * question): then only the answer changes, and that hold keeps its face.
 */
function settle(askId: string, answer: HomeAnswer): void {
  const { phase, holdId } = get()
  const another = phase === 'listening' || (phase === 'thinking' && !!holdId && `${HOME_ASK}${holdId}` !== askId)
  if (another) set({ answer })
  else set({ ...REST, levels: [...QUIET], answer })
}

function timeout(askId: string): void {
  const a = get().answer
  if (a?.askId !== askId || !a.pending) return
  settle(askId, { ...a, pending: false, shown: true, error: 'failed' })
}

// The engine link dropped while bon was answering: say so now.
useLesson.subscribe((s, p) => {
  const a = get().answer
  if (p.connected && !s.connected && a?.pending) {
    clearTimeout(askTimer)
    settle(a.askId, { ...a, pending: false, shown: true, error: 'failed' })
  }
})

/** Simpler / More / Try again on the row's answer: asked from this window. */
export function againHome(style: HomeAnswer['style']): void {
  const a = get().answer
  if (!a || !on() || (a.pending && a.style === style) || !canSend('bon.ask')) return
  const askId = `${HOME_ASK}${RUN}${++seq}`
  expected.add(askId)
  bridge.send(cmd('bon.ask', { askId, question: a.question, style, source: 'typed' }))
}

export function closeHomeAnswer(): void {
  clearTimeout(askTimer)
  set({ answer: undefined })
}

// ---- the button ----

/** The Talk to bon button's pointer: 'down' | 'up' | 'stop'. */
export function talk(e: 'down' | 'up' | 'stop', now = Date.now()): void {
  if (!on()) return
  const r = talkButton(get().button, e, now)
  set({ button: r.s })
  if (r.send === 'cancel') {
    // Esc, the pointer cancelled, the window going away: nothing is asked. Cancel the hold, then let the helper's button
    // go (a cancel blocks new holds until it hears "up").
    // Back to back, not chained: main handles them in order (cancel reaches the helper first), and a closing window may
    // never see the first reply.
    bridge.invoke('ptt:cancel').catch(() => undefined)
    bridge.invoke('ptt:talk', false).catch(() => undefined)
  } else if (r.send) bridge.invoke('ptt:talk', r.send === 'down').catch(() => undefined)
}

function stopTalk(): void {
  if (get().button.mode !== 'idle') talk('stop')
}

/** Tests and the stage: back to the start. */
export function resetHome(): void {
  expected.clear()
  skipped = undefined
  clearTimeout(waitTimer)
  clearTimeout(errTimer)
  clearTimeout(askTimer)
  set({ ...REST, levels: [...QUIET], answer: undefined, button: TALK_IDLE })
}

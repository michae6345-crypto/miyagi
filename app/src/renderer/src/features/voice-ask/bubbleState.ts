/**
 * Feature: voice-ask. bon's voice bubble: its state and the pure rules for what it shows. No bridge, no other feature:
 * features/buddy (Companion.tsx, wire.ts) imports this early (features load A to Z), so it must pull nothing else in.
 * The wiring (push to talk -> this state, bon.ask, the answer) is store.ts; the look is Bubble.tsx.
 *
 *   idle        nothing (bon's own bubble, if any)
 *   listening   a hold is open: the waveform moves with the mic level, the words appear as they are said
 *   thinking    the keys are up and bon is working on it
 *   answered    the answer is in the right-side panel: one short line, then rest
 *   error       one calm line: nothing heard, Claude couldn't answer, too many asks, not connected. (The microphone being
 *               off is push to talk's own island card, with its Allow / Open settings: one surface, the one with buttons.)
 */
import { create } from 'zustand'

export type BubblePhase = 'idle' | 'listening' | 'thinking' | 'answered' | 'error'
export type BubbleError = 'empty' | 'failed' | 'cap' | 'offline'

export type BubbleState = {
  phase: BubblePhase
  /** The words heard so far (the call "bon," and "hey miyagi" dropped). */
  words: string
  /** The last LEVELS mic levels, 0..1, oldest first. */
  levels: number[]
  error?: BubbleError
  /** The push-to-talk hold this is about. */
  holdId?: string
  /** At rest because the words went another way that may still think (circle to ask, an engine without bon.ask):
   *  bon's own thinking is left to that path (features/buddy wire.ts). */
  handedOff?: boolean
}

/** Bars in the waveform. */
export const LEVELS = 7
export const QUIET: readonly number[] = Array.from({ length: LEVELS }, () => 0)
export const BUBBLE_REST: BubbleState = { phase: 'idle', words: '', levels: [...QUIET] }

export const useVoiceBubble = create<BubbleState>(() => ({ ...BUBBLE_REST, levels: [...QUIET] }))

/** The newest level goes in on the right; the oldest falls off the left. */
export function pushLevel(levels: readonly number[], v: number, n = LEVELS): number[] {
  const x = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
  const out = [...levels.slice(-(n - 1)), x]
  while (out.length < n) out.unshift(0)
  return out
}

/** Bar heights in px: the levels under a soft envelope (tallest in the middle), never below `min`. */
const ENVELOPE = [0.55, 0.75, 0.92, 1, 0.92, 0.75, 0.55]
export function barHeights(levels: readonly number[], min = 3, max = 16): number[] {
  const n = levels.length
  return levels.map((v, i) => {
    const env = n === ENVELOPE.length ? ENVELOPE[i] : 1
    return Math.round(min + (max - min) * Math.min(1, Math.max(0, v)) * env)
  })
}

const ERROR_LINE: Record<BubbleError, string> = {
  empty: "I didn't catch that.",
  failed: "Couldn't reach Claude just now.",
  cap: "That's a lot of questions. Try again soon.",
  offline: "miyagi isn't connected yet."
}

/** What the bubble's line says. `quiet`: a label (not the learner's own words). */
export function bubbleLine(s: Pick<BubbleState, 'phase' | 'words' | 'error'>): { text: string; quiet: boolean } {
  switch (s.phase) {
    case 'listening':
      return s.words ? { text: s.words, quiet: false } : { text: 'Listening', quiet: true }
    case 'thinking':
      return { text: 'Thinking', quiet: true }
    case 'answered':
      return { text: 'My answer is on the right', quiet: true }
    case 'error':
      return { text: ERROR_LINE[s.error ?? 'failed'], quiet: true }
    default:
      return { text: '', quiet: true }
  }
}

/**
 * The learner calling bon is not part of the question: "bon, what does this mean" asks "what does this mean". Also
 * "hey bon", "okay bon", "so bon" and a speech engine's spelling "Bonn". Only at the start.
 */
const CALL = /^\s*(?:(?:hey|hi|okay|ok|so|um|uh)[\s,]+)?(?:bon|bonn)\b[\s,.!?:;-]*/i
export function stripCall(text: string): string {
  const t = (text ?? '').trim()
  const m = CALL.exec(t)
  if (!m) return t
  const rest = t.slice(m[0].length).trim()
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : ''
}

export type RouteFacts = {
  /** Settings > Talk to bon. */
  on: boolean
  /** A lesson is running, on a step. */
  inLesson: boolean
  /** A highlight is held (Explain what I highlight on and code selected). */
  hasSelection: boolean
  /** The engine link is up. */
  connected: boolean
  /** The engine lists bon.ask. */
  canAsk: boolean
}

/**
 * Where a hold's words go while Talk to bon is on:
 *   bon      bon answers in the right-side panel (bon.ask)
 *   offline  nothing can be asked now: the bubble says so
 *   pass     push to talk's own routing, unchanged: no lesson and nothing highlighted -> the launcher opens prefilled
 *            (nothing is built by surprise); an older engine without bon.ask -> today's ask
 */
export type VoiceRoute = 'bon' | 'offline' | 'pass'
export function voiceRoute(text: string, f: RouteFacts): VoiceRoute {
  if (!f.on || !text.trim()) return 'pass'
  if (!f.inLesson && !f.hasSelection) return 'pass'
  if (!f.connected) return 'offline'
  if (!f.canAsk) return 'pass'
  return 'bon'
}

// ---- the dashboard (Nov 29): Talk to bon on Home --------------------------------------------------------------------

/**
 * The home window says it is in front (focused, Home showing, Talk to bon on) by writing the time here every
 * HOME_BEAT_MS (localStorage: every miyagi window shares it). The overlay, which routes a hold's words, reads it.
 */
export const HOME_KEY = 'miyagi.voiceAsk.home'
export const HOME_BEAT_MS = 1000
export const HOME_FRESH_MS = 2500

export function homeInFront(now = Date.now()): boolean {
  try {
    const t = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(HOME_KEY) : 0)
    return t > 0 && now - t < HOME_FRESH_MS && t <= now + 1000
  } catch {
    return false
  }
}

/** Where a hold shows and is answered: in a lesson, beside bon and in the right-side panel (the overlay); with no lesson
 *  and the dashboard in front, in the dashboard's bon area. */
export type Face = 'overlay' | 'home'
export const faceFor = (inLesson: boolean, homeFront: boolean): Face => (!inLesson && homeFront ? 'home' : 'overlay')

/** A dashboard ask's id starts with this (the overlay sends a held question's, the home window its Simpler / More). */
export const HOME_ASK = 'bon-home-'
export const isHomeAsk = (askId: unknown): boolean => typeof askId === 'string' && askId.startsWith(HOME_ASK)

/**
 * The Talk to bon button: press and hold to talk (let go to send), or click to start and click again to send.
 *   down  pointer down: starts a hold, or (while a clicked one listens) sends it
 *   up    pointer up: a press shorter than CLICK_MS keeps listening (a click); a longer one sends
 *   stop  Esc, the pointer cancelled, the window losing focus or closing: cancels (nothing is asked)
 */
export const CLICK_MS = 350
export type TalkButton = { mode: 'idle' | 'pressing' | 'clicked'; at: number }
export const TALK_IDLE: TalkButton = { mode: 'idle', at: 0 }
export function talkButton(s: TalkButton, e: 'down' | 'up' | 'stop', now: number): { s: TalkButton; send?: 'down' | 'up' | 'cancel' } {
  if (e === 'down') return s.mode === 'clicked' ? { s: TALK_IDLE, send: 'up' } : s.mode === 'idle' ? { s: { mode: 'pressing', at: now }, send: 'down' } : { s }
  if (e === 'up') {
    if (s.mode !== 'pressing') return { s }
    return now - s.at < CLICK_MS ? { s: { mode: 'clicked', at: s.at } } : { s: TALK_IDLE, send: 'up' }
  }
  return s.mode === 'idle' ? { s } : { s: TALK_IDLE, send: 'cancel' }
}

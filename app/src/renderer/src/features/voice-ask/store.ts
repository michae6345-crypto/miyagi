/**
 * Feature: voice-ask ("Talk to bon", Michael Nov 28). The wiring:
 *
 *   on        Settings > "Talk to bon", off by default. Main keeps it (voice-ask.json) and runs the listener with it
 *             (features/ptt setVoiceAsk). Off: nothing here runs (no claim, no levels, no timers, no ask).
 *   bubble    bubbleState.ts's state, from push to talk's own state: listening (words + mic levels) -> thinking -> answered,
 *             or one calm error. bon shows it (features/buddy Companion.tsx).
 *   claim     a hold's words, after circle to ask (ptt claimFinals order 10): in a lesson, or with code highlighted,
 *             bon answers (bon.ask, about the highlight or the current step). With neither, the words go where push to
 *             talk sends them today (the launcher, prefilled: nothing is built by surprise).
 *   ask       the answer, in the right-side panel (slot.ts, shared with Explain what I highlight): the question quoted,
 *             1-4 lines, Simpler and More. It opens when the answer comes (the bubble said Thinking until then).
 *
 * One model call per question, never without the learner holding the keys or pressing Simpler / More / Try again.
 */
import { create } from 'zustand'
import { cmd } from '../../../../common/wire'
import type { BonAnswer } from '../../../../../../shared/contracts/events'
import { bridge, isElectron } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend, useLesson } from '../../core/lesson'
import { useExplainSelect } from '../explain-select/store'
import { claimPanel, releasePanel, usePanelSlot } from '../explain-select/slot'
import { claimFinals, onPttLevel, onPttPartial, setLevels, setVoiceAsk, usePtt } from '../ptt/store'
import { stripWake } from '../ptt/wake'
import { BUBBLE_REST, faceFor, homeInFront, HOME_ASK, pushLevel, QUIET, stripCall, useVoiceBubble, voiceRoute, type BubbleError, type BubbleState } from './bubbleState'

export type Style = 'plain' | 'simpler' | 'more'
export type VoiceAsk = {
  askId: string
  question: string
  style: Style
  selId?: string
  pending: boolean
  /** In the panel. A spoken question's panel opens when its answer comes; Simpler / More keep it open. */
  shown: boolean
  title?: string
  lines?: string[]
  error?: 'failed' | 'cap' | 'offline'
  stepId?: string
  stepTitle?: string
}

/** No answer by then: the bubble and the panel say so (the engine gives up at 30 s). */
export const ASK_MAX_MS = 35_000
/** The answered line, then rest. */
export const ANSWERED_MS = 2600
/** An error line, then rest. */
export const ERROR_MS = 3200
/** After the keys are up and push to talk is at rest, its final may still be on its way: Thinking holds this long. */
export const GRACE_MS = 600
/** While listening: with no new level this long, the bars fall back. */
export const DECAY_MS = 160
const TICK_MS = 110

export const useVoiceAsk = create<{ ask?: VoiceAsk }>(() => ({ ask: undefined }))
const get = useVoiceAsk.getState
const set = useVoiceAsk.setState
const bubble = useVoiceBubble.getState
const setBubble = (patch: Partial<BubbleState>): void => useVoiceBubble.setState(patch)

const isOn = (): boolean => usePtt.getState().voiceAsk

let seq = 0
/** Unique per run in Electron: main's one engine link outlives an overlay reload, and the engine shares an in-flight
 *  call between two asks with the same id on one link. The stage keeps bon-1, bon-2 ... (its mock answers those). */
const RUN = isElectron ? `${Date.now().toString(36)}-` : ''
/** The last hold whose final words reached push to talk's router (any claimer, or none). */
let finalSeen: string | undefined
/** A hold whose face is the dashboard (no lesson, Home in front): this window shows nothing for it. */
let homeHold: string | undefined
const inLessonNow = (): boolean => !!useLesson.getState().lesson && !!useLesson.getState().stepId
let askTimer: ReturnType<typeof setTimeout> | undefined
let restTimer: ReturnType<typeof setTimeout> | undefined
let graceTimer: ReturnType<typeof setTimeout> | undefined
let decay: ReturnType<typeof setInterval> | undefined
let lastLevelAt = 0
/** The hold whose words this feature took (its ask is on the way). */
let claimedHold: string | undefined
/** The ask a learner's Esc dropped while bon was thinking: its answer is not shown. */
const dropped = new Set<string>()

// ---- the bubble ----

function stopDecay(): void {
  if (decay !== undefined) clearInterval(decay)
  decay = undefined
}

function startDecay(): void {
  if (decay !== undefined) return
  decay = setInterval(() => {
    const b = bubble()
    if (b.phase !== 'listening') return stopDecay()
    if (Date.now() - lastLevelAt > DECAY_MS) setBubble({ levels: pushLevel(b.levels, (b.levels[b.levels.length - 1] ?? 0) * 0.55) })
  }, TICK_MS)
}

/** Back to rest: nothing in bon's bubble from here. `handedOff`: the words went another way that may still think. */
export function restBubble(handedOff = false): void {
  clearTimeout(restTimer)
  clearTimeout(graceTimer)
  restTimer = graceTimer = undefined
  stopDecay()
  if (bubble().phase !== 'idle') useVoiceBubble.setState({ ...BUBBLE_REST, levels: [...QUIET], handedOff: handedOff || undefined })
}

function briefly(phase: 'answered' | 'error', error?: BubbleError): void {
  clearTimeout(restTimer)
  clearTimeout(graceTimer)
  graceTimer = undefined
  stopDecay()
  setBubble({ phase, error, levels: [...QUIET] })
  restTimer = setTimeout(restBubble, phase === 'answered' ? ANSWERED_MS : ERROR_MS)
}

// Push to talk's one state -> the bubble (only while Talk to bon is on).
usePtt.subscribe((s, prev) => {
  if (!s.voiceAsk) return
  const now = s.ptt
  const was = prev.ptt
  // Not on the keys going down ('arming'): Control+Option also starts the app's own shortcuts (⌃⌥E, ⌃⌥Q ...), and a key
  // within the first ~200 ms cancels the hold, so nothing shows until the mic opens ('listening').
  if (now.phase === 'arming') return
  if (now.phase === 'listening') {
    if (now.id && now.id === homeHold) return
    if (now.id !== bubble().holdId || bubble().phase !== 'listening') {
      // The dashboard in front with no lesson: its bon is the face of this hold (home.ts), not the overlay's.
      if (faceFor(inLessonNow(), homeInFront()) === 'home') {
        homeHold = now.id
        return
      }
      clearTimeout(restTimer)
      clearTimeout(graceTimer)
      restTimer = graceTimer = undefined
      claimedHold = undefined
      lastLevelAt = 0
      setBubble({ phase: 'listening', words: '', levels: [...QUIET], error: undefined, holdId: now.id, handedOff: undefined })
    }
    setBubble({ words: stripCall(stripWake(now.text)) })
    startDecay()
    return
  }
  if (now.phase === 'sending') {
    stopDecay()
    if (bubble().phase === 'listening' && bubble().holdId === now.id) setBubble({ phase: 'thinking', levels: [...QUIET], words: stripCall(stripWake(now.text)) || bubble().words })
    return
  }
  if (now.phase === 'error' && was.phase !== 'error') {
    // The microphone (or speech) isn't ready: push to talk's island card says so, with its own buttons (Allow, Open
    // settings). The bubble steps back, so bon never covers that card with a second copy of the line.
    if (bubble().phase === 'listening' || bubble().phase === 'thinking') restBubble()
    return
  }
  if (now.phase === 'idle' && (was.phase === 'listening' || was.phase === 'sending')) {
    const hold = was.id
    if (hold && hold === homeHold) return // the dashboard's
    if (claimedHold && claimedHold === hold) return // its ask is on the way: Thinking stays
    if (now.lastCancel === 'empty' && (was.phase === 'listening' || was.phase === 'sending')) return briefly('error', 'empty')
    if (was.phase !== 'sending') {
      // Esc, a key, the cap while listening. bon is still answering an earlier question: back to Thinking.
      const a = get().ask
      if (a?.pending && !a.shown) return void setBubble({ phase: 'thinking', levels: [...QUIET], words: a.question })
      return restBubble()
    }
    // Released with words: the final may still be on its way (main sends the state first, then the final).
    clearTimeout(graceTimer)
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      // Nobody gave the words to bon. Another claimer (circle to ask) took them: that path drives bon's thinking. Or they
      // never came (the helper died in the tail, the hard cap, a cancel from another window): bon rests.
      if (claimedHold !== hold && bubble().phase === 'thinking') restBubble(finalSeen === hold)
    }, GRACE_MS)
  }
})

// The waveform: the hold's mic levels (the helper sends them only while this is on).
onPttLevel((l) => {
  if (!isOn() || bubble().phase !== 'listening' || l.id !== bubble().holdId) return
  lastLevelAt = Date.now()
  setBubble({ levels: pushLevel(bubble().levels, l.v) })
})
// An older helper sends no levels: each new partial is a beat instead, so the bars still move while words come.
onPttPartial((p) => {
  if (!isOn() || bubble().phase !== 'listening' || p.id !== bubble().holdId) return
  if (lastLevelAt && Date.now() - lastLevelAt < 400) return
  const beat = 0.45 + ((p.text.length * 7) % 5) / 10
  setBubble({ levels: pushLevel(bubble().levels, beat) })
})

// ---- the words ----

/** The held highlight "this part" means: the chip's, else the last one VS Code reported, else the one explained. */
function heldSelection(): string | undefined {
  const x = useExplainSelect.getState()
  if (!x.on) return undefined
  return (x.sel ?? x.last ?? x.shown)?.selId
}

// First in line, claims nothing: notes that a hold's words arrived, whoever takes them.
claimFinals((f) => {
  finalSeen = f.id
  return false
}, -1)

claimFinals((f) => {
  if (!isOn()) return false
  const question = stripCall(f.text)
  if (!question && f.text.trim()) {
    briefly('error', 'empty') // only "bon": nothing to ask
    return true
  }
  const l = useLesson.getState()
  // Decided once, when the mic opened (homeHold): a window switch during the release tail never moves it.
  if (f.id === homeHold) {
    // The dashboard's: its bon shows the answer (home.ts, by the bon-home- id). Nothing is said here; with no words or
    // no engine link the dashboard says so itself. An engine without bon.ask: push to talk's own route, as before.
    if (!question || !l.connected) return true
    if (!canSend('bon.ask')) return false
    claimedHold = f.id
    // The id is the hold's (both windows know it): the dashboard takes only the answer to the question it showed.
    bridge.send(cmd('bon.ask', { askId: `${HOME_ASK}${f.id}`, question, style: 'plain', source: 'voice' }))
    return true
  }
  const selId = heldSelection()
  const where = voiceRoute(question, { on: true, inLesson: !!l.lesson && !!l.stepId, hasSelection: !!selId, connected: l.connected, canAsk: canSend('bon.ask') })
  if (where === 'pass') {
    // An engine without bon.ask: the typed ask goes, and the engine's own thinking is bon's. Else the launcher opens.
    if (bubble().holdId === f.id) restBubble(!!question && !!l.lesson && !!l.stepId && l.connected && !canSend('bon.ask'))
    return false
  }
  claimedHold = f.id
  if (where === 'offline') {
    briefly('error', 'offline')
    return true
  }
  clearTimeout(graceTimer)
  graceTimer = undefined
  setBubble({ phase: 'thinking', words: question, levels: [...QUIET], holdId: f.id })
  ask(question, selId, 'plain', false)
  return true
}, 10)

/** One bon.ask. `shown`: the panel is already open (Simpler / More / Try again). */
export function ask(question: string, selId: string | undefined, style: Style, shown: boolean): void {
  if (!isOn() || !canSend('bon.ask')) return
  const askId = `bon-${RUN}${++seq}`
  bridge.send(cmd('bon.ask', { askId, question, style, source: 'voice', ...(selId ? { selId } : {}) }))
  clearTimeout(askTimer)
  askTimer = setTimeout(() => {
    const a = get().ask
    if (a?.askId !== askId || !a.pending) return
    set({ ask: { ...a, pending: false, shown: true, error: 'failed' } })
    claimPanel('voice')
    if (bubble().phase === 'thinking') briefly('error', 'failed')
  }, ASK_MAX_MS)
  const prev = shown ? get().ask : undefined // a follow-up keeps what the panel shows until the new answer comes
  set({ ask: { askId, question, style, selId, pending: true, shown, title: prev?.title, lines: prev?.lines, stepId: prev?.stepId, stepTitle: prev?.stepTitle } })
  if (shown) claimPanel('voice')
}

/** Simpler / More / Try again on the open answer. */
export function again(style: Style): void {
  const a = get().ask
  if (!a || (a.pending && a.style === style)) return
  ask(a.question, a.selId, style, true)
}

export function closeAnswer(): void {
  clearTimeout(askTimer)
  const a = get().ask
  if (a?.pending) dropped.add(a.askId)
  set({ ask: undefined })
  releasePanel('voice')
}

onMessage('bon.answer', (p: BonAnswer) => {
  const a = get().ask
  if (!a || p.askId !== a.askId || dropped.has(p.askId)) return
  const where = { stepId: p.stepId ?? a.stepId, stepTitle: p.stepTitle ?? a.stepTitle }
  if (p.pending) {
    set({ ask: { ...a, ...where } })
    return
  }
  clearTimeout(askTimer)
  const thinking = bubble().phase === 'thinking'
  if (p.error === 'empty') {
    set({ ask: undefined })
    releasePanel('voice')
    if (thinking) briefly('error', 'empty')
    return
  }
  if (p.error) {
    set({ ask: { ...a, ...where, pending: false, shown: true, error: p.error } })
    claimPanel('voice')
    if (thinking) briefly('error', p.error === 'cap' ? 'cap' : 'failed')
    return
  }
  set({ ask: { ...a, ...where, pending: false, shown: true, error: undefined, title: p.title || a.title || 'bon', lines: (p.lines ?? []).slice(0, 4) } })
  claimPanel('voice')
  if (thinking) briefly('answered')
})

// The engine link dropped while bon was answering: no answer can come, so say so now rather than after ASK_MAX_MS.
useLesson.subscribe((s, prev) => {
  const a = get().ask
  if (!prev.connected || s.connected || !a?.pending) return
  clearTimeout(askTimer)
  set({ ask: { ...a, pending: false, shown: true, error: 'failed' } })
  claimPanel('voice')
  if (bubble().phase === 'thinking') briefly('error', 'failed')
})

// The other answer (a highlight's) took the right-side panel: this one goes.
usePanelSlot.subscribe((s) => {
  if (s.owner !== 'voice' && get().ask?.shown) {
    clearTimeout(askTimer)
    set({ ask: undefined })
  }
})

// ---- on / off ----

let promptAfterOn = false

/**
 * The one first-use prompt, right after the learner turned it on (an explicit click, never a bare key press): the
 * microphone first, then keyboard access to hear the shortcut (main spaces the two dialogs). Only once the listener is
 * up and has said where the permissions stand (after a park and resume, the old answers are still in the state, but a
 * request sent before the helper is back would be lost).
 */
function maybePrompt(s = usePtt.getState()): void {
  if (!promptAfterOn || !s.voiceAsk || !s.ptt.available || s.ptt.perms.mic === 'unknown') return
  promptAfterOn = false
  const { mic, input } = s.ptt.perms
  if (mic === 'undetermined') void bridge.invoke('ptt:allow', input === 'granted' ? 'mic' : 'both').catch(() => undefined)
  else if (input !== 'granted') void bridge.invoke('ptt:allow', 'input').catch(() => undefined)
}

/** Settings > Talk to bon. On: the listener starts, and the first-use permission prompt (once). Off: everything stops. */
export function setOn(on: boolean): void {
  if (on) promptAfterOn = true
  else off()
  void setVoiceAsk(on)
}

function off(): void {
  promptAfterOn = false
  clearTimeout(askTimer)
  claimedHold = undefined
  restBubble()
  if (get().ask) set({ ask: undefined })
  releasePanel('voice')
}

usePtt.subscribe((s, prev) => {
  if (s.voiceAsk !== prev.voiceAsk) {
    setLevels(s.voiceAsk)
    if (!s.voiceAsk) off()
  }
  maybePrompt(s)
})
// Already on at launch (main read voice-ask.json): ask for the levels.
if (isOn()) setLevels(true)

// Esc (where the key arrives: the stage; the overlay never has focus in Electron): bon stops thinking about it, or the
// answer closes. A field's own Esc is the field's. Listening only while Talk to bon is on.
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  const t = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  const a = get().ask
  if (a && !a.shown && a.pending) {
    closeAnswer()
    restBubble()
  } else if (a?.shown) closeAnswer()
  else if (bubble().phase === 'answered' || bubble().phase === 'error') restBubble()
}
// Not onUi('dismiss'): in Electron that is another card's close button (core/ui/atoms CloseButton), never the learner's
// Esc, and closing a card must not drop a question bon is answering (#324's explain-select does the same).
let listening = false
function listen(on: boolean): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || on === listening) return
  listening = on
  if (on) window.addEventListener('keydown', onKey)
  else window.removeEventListener('keydown', onKey)
}
listen(isOn())
usePtt.subscribe((s) => listen(s.voiceAsk))

/** Tests and the stage: back to the start (keeps `on`). */
export function resetVoiceAsk(): void {
  clearTimeout(askTimer)
  claimedHold = undefined
  dropped.clear()
  restBubble()
  set({ ask: undefined })
  releasePanel('voice')
}

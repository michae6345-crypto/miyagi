/**
 * Feature: explain-select ("Explain what I highlight", Nov 28; shared/contracts/events.ts selection.*). The state:
 *
 *   on        Settings > "Explain what I highlight" (off by default). Kept in localStorage under KEY, which every miyagi
 *             window shares (the `storage` event tells the others), like features/ambient/prefs.ts. The overlay window
 *             tells the engine with selection.watch on every engine.hello and every change, only when the hello lists it.
 *   sel       the selection the engine just reported (selection.seen): bon's chip shows for it. {cleared} hides the
 *             chip, never the panel.
 *   ask       the explanation in the right-side panel: pending, then 1-4 lines, or an error. Simpler / More ask again
 *             about the same selection. Works in every lesson state: nothing here reads or changes the lesson.
 *
 * No model call ever starts without a click: the chip, Simpler, More or Try again each send one selection.explain.
 */
import { create } from 'zustand'
import { cmd } from '../../../../common/wire'
import type { SelectionExplanation, SelectionSeen } from '../../../../../../shared/contracts/events'
import { bridge } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend } from '../../core/lesson'
import { ownsEngine } from '../ambient/prefs'
import { claimPanel, releasePanel, usePanelSlot } from './slot'

export const KEY = 'miyagi.explainSelect'
/** No answer by then: the panel says so (the engine's coach call times out at 30 s). */
export const ASK_MAX_MS = 35000
/** The chip goes by itself after this long untouched. */
export const CHIP_MS = 15000

export type Style = 'plain' | 'simpler' | 'more'
export type Ask = {
  askId: string
  selId: string
  style: Style
  title: string
  pending: boolean
  lines?: string[]
  error?: SelectionExplanation['error']
}

type State = {
  on: boolean
  sel?: SelectionSeen
  /** The last selection seen, kept after the chip goes (until VS Code says it was cleared): what "this part" means in a
   *  spoken question (features/voice-ask sends its selId). */
  last?: SelectionSeen
  /** The selection the panel is about (kept when the chip goes). */
  shown?: SelectionSeen
  ask?: Ask
}

function readOn(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const useExplainSelect = create<State>(() => ({ on: readOn() }))
const get = useExplainSelect.getState
const set = useExplainSelect.setState

/** Tell the engine (overlay window only; gated on the hello). `caps`: the hello's own list, before core has stored it. */
export function syncEngine(caps?: readonly string[]): void {
  if (!ownsEngine()) return
  if (!(caps ? caps.includes('selection.watch') : canSend('selection.watch'))) return
  bridge.send(cmd('selection.watch', { on: get().on }))
}

let chipTimer: ReturnType<typeof setTimeout> | undefined
let askTimer: ReturnType<typeof setTimeout> | undefined
let seq = 0

export function setOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // private window: this session only
  }
  apply(on)
  syncEngine()
}

function apply(on: boolean): void {
  if (on === get().on) return
  if (!on) {
    clearTimeout(chipTimer)
    clearTimeout(askTimer)
    set({ on: false, sel: undefined, last: undefined, shown: undefined, ask: undefined })
    releasePanel('select')
  } else set({ on: true })
}

/** Another window (Settings) flipped it. */
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === KEY) {
      apply(e.newValue === '1')
      syncEngine()
    }
  })

export function hideChip(): void {
  clearTimeout(chipTimer)
  set({ sel: undefined })
}

/** The chip (style plain, about the selection now), or Simpler / More / Try again (about the one shown). */
export function explain(style: Style = 'plain', from: 'chip' | 'panel' = 'panel'): void {
  const s = get()
  const sel = from === 'chip' ? s.sel : s.shown
  if (!s.on || !sel || !canSend('selection.explain')) return
  if (s.ask?.pending && s.ask.selId === sel.selId && s.ask.style === style) return // asked already: the answer is coming
  const askId = `sel-ask-${++seq}`
  bridge.send(cmd('selection.explain', { selId: sel.selId, askId, style }))
  clearTimeout(chipTimer)
  clearTimeout(askTimer)
  askTimer = setTimeout(() => {
    const a = get().ask
    if (a?.askId === askId && a.pending) set({ ask: { ...a, pending: false, error: 'failed' } })
  }, ASK_MAX_MS)
  set({ sel: undefined, shown: sel, ask: { askId, selId: sel.selId, style, title: sel.title, pending: true } })
  claimPanel('select')
}

export function close(): void {
  clearTimeout(askTimer)
  set({ ask: undefined, shown: undefined })
  releasePanel('select')
}

// A spoken answer took the right-side panel (features/voice-ask): this explanation goes.
usePanelSlot.subscribe((s) => {
  if (s.owner !== 'select' && get().ask) {
    clearTimeout(askTimer)
    set({ ask: undefined, shown: undefined })
  }
})

/** Dev / tests: back to the start (keeps `on`). */
export function resetExplainSelect(): void {
  clearTimeout(chipTimer)
  clearTimeout(askTimer)
  set({ sel: undefined, last: undefined, shown: undefined, ask: undefined })
  releasePanel('select')
}

// The engine starts with it off: a hello needs selection.watch only when it is on (setOn always tells it).
onMessage('engine.hello', (p) => {
  if (get().on) syncEngine(p.capabilities)
})

onMessage('selection.seen', (p) => {
  if (!get().on) return
  if ('cleared' in p) {
    hideChip()
    set({ last: undefined })
    return
  }
  clearTimeout(chipTimer)
  chipTimer = setTimeout(hideChip, CHIP_MS)
  set({ sel: p, last: p })
})

onMessage('selection.explanation', (p) => {
  const a = get().ask
  if (!a || p.askId !== a.askId) return // an older ask, or the panel was closed
  if (p.pending) return
  clearTimeout(askTimer)
  if (p.error) set({ ask: { ...a, pending: false, error: p.error } })
  else set({ ask: { ...a, pending: false, title: p.title || a.title, lines: (p.lines ?? []).slice(0, 4), error: undefined } })
})

// Not onUi('dismiss'): that is every other card's close (core/ui/atoms CloseButton) and the lesson's Esc, and closing one
// of those must not close this, nor this one close a lesson card (features/circle does the same). The panel closes on its
// own X, and on Esc where the key arrives (the stage; the overlay never has focus in Electron). The listener exists
// only while the setting is on.
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented || (!get().ask && !get().sel)) return
  const t = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return // Esc in a field is that field's
  hideChip()
  close()
}
let listening = false
function listen(on: boolean): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || on === listening) return
  listening = on
  if (on) window.addEventListener('keydown', onKey)
  else window.removeEventListener('keydown', onKey)
}
listen(get().on)
useExplainSelect.subscribe((s) => listen(s.on))

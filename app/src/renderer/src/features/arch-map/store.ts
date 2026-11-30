/**
 * Feature: arch-map. The state (zustand). INTERFACE FROZEN for the parallel lanes (Nov 29): lane A implements the
 * action bodies and may add private fields; nobody renames or removes what is here without telling the other lanes.
 *
 * Read by: arch-map/ArchLayer, Board, Branch, FlyoutRow (lanes B, C), drawer/LiveNet + drawer/Flyout hooks (lane C).
 * The step's parts / focus / code are read from core/lesson's `step` (the step.started payload): never copied here.
 *
 * Lane A additions (below the frozen part): locate / accept (code.locate out, code.located in: only reqIds sent from
 * here, "mock" = the oldest still waiting, the newest ask per part wins), unsettle (a stop's part needs a fresh read),
 * newStep / resetArch, showFocus, markAutoShown, firingParts (the pure body of useFiringParts) and flyoutRect. The bus,
 * the diagram flyout and the timers are wired in wire.ts; the global Esc in keys.ts.
 */
import { useMemo } from 'react'
import { create } from 'zustand'
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import type { Rect } from '../../core/geometry'
import { canSend, useLesson } from '../../core/lesson'
import { noteStop, pointAway } from './bon'
import { codeAsks, focusIds, isConnected, litElements, nextLocated, partForElement, probeIds, tourIds } from './model'
import type { ArchMode, ArchView, DiagramPart, FiringParts, Located, LocatedPart } from './types'

export type ArchState = {
  /** The probe found at least one part in the file whose lines are on screen or can be scrolled to (model.connected). */
  connected: boolean
  /** Per part id: the last answer (and whether it is stable). Cleared on a new step. */
  located: Record<string, Located>
  view: ArchView
  /** The flyout's rect (window coordinates) when the board opened: where the board grows from and shrinks back to. */
  fromRect?: Rect
  /** The board's rect (window coordinates), fixed while it is open (geometry.boardRect). */
  boardRect?: Rect
  mode: ArchMode
  /** Part ids of the current tour / focus view / single part. */
  stops: string[]
  /** Index into stops of the part shown now. */
  i: number
  /** Bumped on every new stop (a new bon mark id, a new stroke key). */
  n: number
  /** Element under the learner's pointer on the drawing (hover lift). */
  hover?: string
  /** Steps whose focus view already opened once (later opens open small). */
  autoShown: string[]
  /** Date.now() of the last code.locate sent with reveal. */
  lastRevealAt: number
}

export const initial: ArchState = {
  connected: false,
  located: {},
  view: 'small',
  fromRect: undefined,
  boardRect: undefined,
  mode: 'off',
  stops: [],
  i: 0,
  n: 0,
  hover: undefined,
  autoShown: [],
  lastRevealAt: 0
}

export const useArchMap = create<ArchState>(() => ({ ...initial }))
const set = useArchMap.setState
const get = useArchMap.getState

// bon's mark ids carry the stop counter (bon.ts), without bon importing this store.
useArchMap.subscribe((s, prev) => {
  if (s.n !== prev.n) noteStop(s.n)
})

// ---- selectors (React) ------------------------------------------------------------------------------------------

/** The current step's diagram parts ([] when it has none). */
export function useParts(): DiagramPart[] {
  const parts = useLesson((s) => s.step?.diagramParts)
  return Array.isArray(parts) ? parts : EMPTY
}
const EMPTY: DiagramPart[] = []

/** The part shown now, if any. */
export function useShown(): DiagramPart | undefined {
  const parts = useParts()
  const id = useArchMap((s) => (s.mode === 'off' ? undefined : s.stops[s.i]))
  return id ? parts.find((p) => p.id === id) : undefined
}

/** The map's controls may show: parts, the capability, the live network on screen, and the probe connected. */
export function useArchAvailable(): boolean {
  // Both hooks every render (a short-circuit would change the hook order when `connected` flips).
  const connected = useArchMap((s) => s.connected)
  const parts = useParts()
  return connected && parts.length > 0
}

/** Props for Firing: in the small flyout ('flyout') or on the board ('board'). Undefined: Firing as today. */
export function useFiringParts(where: 'flyout' | 'board'): FiringParts | undefined {
  const parts = useParts()
  const focus = useLesson((s) => s.step?.diagramFocus)
  const connected = useArchMap((s) => s.connected)
  const view = useArchMap((s) => s.view)
  const shown = useArchMap((s) => (s.mode === 'off' ? undefined : s.stops[s.i]))
  return useMemo(() => firingParts(where, { parts, focus, connected, view, shown }), [where, parts, focus, connected, view, shown])
}

/**
 * The body of useFiringParts, pure (tested). Small flyout: the focus elements lit (else everything), clicks open the
 * board on that part; only while connected. Board: wide, the tour slots' labels (and the shown part's own label on its
 * element), the shown part's element lit and hot while a stop is up, else the focus elements; while the board is open.
 */
export function firingParts(
  where: 'flyout' | 'board',
  s: { parts: readonly DiagramPart[]; focus?: readonly string[]; connected: boolean; view: ArchView; shown?: string }
): FiringParts | undefined {
  const { parts, focus, connected, view, shown } = s
  if (!parts.length) return undefined
  const focusLit = litElements(parts, focusIds(parts, focus))
  const lit = focusLit.length ? focusLit : undefined
  if (where === 'flyout') return connected ? { lit, onPart: clickElement } : undefined
  if (!connected && view !== 'board') return undefined
  const labels: Record<string, string> = {}
  for (const id of tourIds(parts)) {
    const p = parts.find((q) => q.id === id)
    if (p?.element) labels[p.element] = p.label
  }
  const part = shown ? parts.find((p) => p.id === shown) : undefined
  if (part?.element) labels[part.element] = part.label
  const shownLit = part ? litElements(parts, [part.id]) : []
  return { wide: true, labels, lit: shownLit.length ? shownLit : lit, hot: part?.element, onPart: clickElement }
}

// ---- non-React reads ----------------------------------------------------------------------------------------------

/** The current step's parts, focus and id, as step.started sent them. */
export function currentParts(): DiagramPart[] {
  const parts = useLesson.getState().step?.diagramParts
  return Array.isArray(parts) ? parts : EMPTY
}
export function currentFocus(): string[] | undefined {
  const f = useLesson.getState().step?.diagramFocus
  return Array.isArray(f) ? f : undefined
}
export function currentStepId(): string | undefined {
  return useLesson.getState().step?.stepId
}

/**
 * The Diagram flyout's rect in window coordinates, read from the DOM (its offset box in the overlay root: no stage
 * scale, no slide-in transform). Undefined when it isn't drawn. Read before the board opens (the flyout then steps away).
 */
export function flyoutRect(): Rect | undefined {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return undefined
  const el = document.querySelector<HTMLElement>('[data-part="diagram-flyout"]')
  if (!el || !el.offsetWidth) return undefined
  return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }
}

// ---- code.locate out, code.located in ---------------------------------------------------------------------------

type Pending = { reqId: string; at: number; reveal?: string; ids: string[] }
/** Asks sent and not answered yet, oldest first. */
let pending: Pending[] = []
let seq = 0
/** Per part: when the ask behind its current answer went out (an older ask answering late is dropped). */
const askedAt = new Map<string, number>()
/** An ask unanswered this long is let go (the engine restarted, the socket dropped). */
export const PENDING_MAX_MS = 20_000
const PENDING_MAX = 16

/** Asks waiting for an answer (tests, diagnostics). */
export function pendingAsks(): readonly Pending[] {
  return pending
}

/**
 * Ask where the parts `ids` are (those with code, at most 12). reveal: that part's lines are scrolled into view first
 * when they are off screen. Sent only when the engine speaks code.locate. Returns the reqId ("arch:<n>"), or undefined.
 */
export function locate(ids: readonly string[], reveal?: string, now: number = Date.now()): string | undefined {
  if (!canSend('code.locate')) return undefined
  const asks = codeAsks(currentParts(), ids)
  if (!asks.length) return undefined
  const reqId = `arch:${++seq}`
  const rv = reveal && asks.some((a) => a.id === reveal) ? reveal : undefined
  try {
    bridge.send(cmd('code.locate', rv ? { reqId, parts: asks, reveal: rv } : { reqId, parts: asks }))
  } catch {
    return undefined
  }
  pending = [...pending.filter((p) => now - p.at < PENDING_MAX_MS), { reqId, at: now, reveal: rv, ids: asks.map((a) => a.id) }].slice(-PENDING_MAX)
  if (rv) set({ lastRevealAt: now })
  return reqId
}

/**
 * One code.located. Only an answer to an ask sent from here counts ("mock", the stage's mock that can't echo, answers
 * the oldest one waiting). Its parts apply one by one, only parts of the current step, and only when no newer ask
 * already answered for that part. Returns whether the answer was ours.
 */
export function accept(answer: { reqId?: unknown; parts?: unknown } | undefined, now: number = Date.now()): boolean {
  const reqId = typeof answer?.reqId === 'string' ? answer.reqId : undefined
  if (!reqId) return false
  const k = reqId === 'mock' ? (pending.length ? 0 : -1) : pending.findIndex((p) => p.reqId === reqId)
  if (k < 0) return false
  const req = pending[k]
  pending = pending.filter((_, j) => j !== k)
  const mine = new Set(currentParts().map((p) => p.id))
  const s = get()
  const located = { ...s.located }
  let changed = false
  const list = answer?.parts
  for (const lp of Array.isArray(list) ? (list as LocatedPart[]) : []) {
    if (!lp || typeof lp.id !== 'string' || !mine.has(lp.id)) continue
    const seen = askedAt.get(lp.id)
    if (seen !== undefined && seen > req.at) continue
    askedAt.set(lp.id, req.at)
    located[lp.id] = nextLocated(s.located[lp.id], lp, now, s.lastRevealAt, req.at)
    changed = true
  }
  if (changed) set({ located, connected: isConnected(located) })
  return true
}

/**
 * A stop starts on part `id` (wire.ts): its last read no longer counts as stable. That read may be a prefetch from
 * while the stop before was up, and a scroll since would leave the branch on old lines. Its rect stays (what the next
 * read must agree with), and answers to asks sent before `now` no longer apply to it, so only a fresh read that agrees
 * lands the branch.
 */
export function unsettle(id: string, now: number = Date.now()): void {
  const seen = askedAt.get(id)
  if (seen === undefined || seen < now) askedAt.set(id, now)
  const s = get()
  const l = s.located[id]
  if (l?.stable) set({ located: { ...s.located, [id]: { ...l, stable: false } } })
}

/** A new step: its parts are found afresh (nothing located, nothing waiting), and nothing is shown. */
export function newStep(): void {
  pending = []
  askedAt.clear()
  set({ located: {}, connected: false })
  end()
}

/** A reset or a new lesson: back to blank. */
export function resetArch(): void {
  newStep()
  set({ autoShown: [], lastRevealAt: 0 })
}

/** This step's focus view opened once: later opens open small. */
export function markAutoShown(stepId: string): void {
  const s = get()
  if (!s.autoShown.includes(stepId)) set({ autoShown: [...s.autoShown, stepId] })
}

// ---- actions ------------------------------------------------------------------------------------------------------

/** Ask where every part with code is (no reveal). Called when the flyout opens (and every PROBE_MS while not connected). */
export function probe(): void {
  locate(probeIds(currentParts(), currentFocus()))
}

/** Open the board, growing from the flyout's rect (window coordinates; default: the flyout as drawn now). */
export function openBoard(from?: Rect): void {
  if (get().view === 'board' || !currentParts().length) return
  set({ view: 'board', fromRect: from ?? flyoutRect(), boardRect: undefined })
}

/** Back to the small flyout: everything drawn comes off. */
export function closeBoard(): void {
  pointAway()
  set({ view: 'small', mode: 'off', stops: [], i: 0, boardRect: undefined, hover: undefined })
}

/** Show `ids` as `mode` from the first (opens the board if it's small). A new stop: n moves on. */
function showStops(mode: Exclude<ArchMode, 'off'>, ids: readonly string[], i = 0): void {
  if (!ids.length) return
  openBoard()
  if (get().view !== 'board') return
  set((s) => ({ mode, stops: [...ids], i: Math.max(0, Math.min(i, ids.length - 1)), n: s.n + 1 }))
}

/** "Explain the diagram": opens the board if needed, then the tour from its first stop. */
export function startTour(): void {
  showStops('tour', tourIds(currentParts()))
}

/** The step's focus parts found in the code (wire.ts, the step's first open): one is a single view, several a short tour. */
export function showFocus(ids: readonly string[]): void {
  showStops('focus', ids)
}

/** The next stop; on the last one this is Done: the stop ends, bon goes home, the board stays. */
export function next(): void {
  const s = get()
  if (s.mode === 'off' || !s.stops.length) return
  if (s.i < s.stops.length - 1) {
    set({ i: s.i + 1, n: s.n + 1 })
    return
  }
  pointAway()
  set({ mode: 'off', stops: [], i: 0 })
}

export function back(): void {
  const s = get()
  if (s.mode === 'off' || s.i <= 0) return
  set({ i: s.i - 1, n: s.n + 1 })
}

/** A click on an element of the drawing (small flyout: opens the board first). */
export function clickElement(element: string): void {
  const id = partForElement(currentParts(), element, currentFocus())
  if (id) showPart(id)
}

/** Show one part alone (by id). During a tour (or the focus view) a part that is one of its stops jumps there. */
export function showPart(id: string): void {
  if (!currentParts().some((p) => p.id === id)) return
  const s = get()
  const at = s.mode === 'tour' || s.mode === 'focus' ? s.stops.indexOf(id) : -1
  if (at >= 0 && s.view === 'board') {
    set({ i: at, n: s.n + 1 })
    return
  }
  showStops('one', [id])
}

/** End everything: tour / focus / single off, bon home (only arch: marks), board closed. Does NOT close the diagram. */
export function end(): void {
  pointAway()
  const s = get()
  if (s.mode === 'off' && !s.stops.length && s.view === 'small' && !s.fromRect && !s.boardRect && !s.hover) return
  set({ mode: 'off', stops: [], i: 0, view: 'small', fromRect: undefined, boardRect: undefined, hover: undefined })
}

/** The board's rect, measured once by the layer when it opens (geometry.boardRect). */
export function setBoardRect(r: Rect): void {
  useArchMap.setState({ boardRect: r })
}

export function setHover(element?: string): void {
  if (useArchMap.getState().hover !== element) useArchMap.setState({ hover: element })
}

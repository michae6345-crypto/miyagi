/**
 * Feature: arch-map. The state (zustand). INTERFACE FROZEN for the parallel lanes (Nov 29): lane A implements the
 * action bodies and may add private fields; nobody renames or removes what is here without telling the other lanes.
 *
 * Read by: arch-map/ArchLayer, Board, Branch, FlyoutRow (lanes B, C), drawer/LiveNet + drawer/Flyout hooks (lane C).
 * The step's parts / focus / code are read from core/lesson's `step` (the step.started payload): never copied here.
 */
import { create } from 'zustand'
import type { Rect } from '../../core/geometry'
import { useLesson } from '../../core/lesson'
import type { ArchMode, ArchView, DiagramPart, FiringParts, Located } from './types'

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

// ---- selectors (React) ------------------------------------------------------------------------------------------

/** The current step's diagram parts ([] when it has none). */
export function useParts(): DiagramPart[] {
  return useLesson((s) => s.step?.diagramParts) ?? EMPTY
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
  return useArchMap((s) => s.connected) && useParts().length > 0
}

/** Props for Firing: in the small flyout ('flyout') or on the board ('board'). Undefined: Firing as today. */
export function useFiringParts(where: 'flyout' | 'board'): FiringParts | undefined {
  // Lane A implements (model.litElements, labels from the parts, onPart -> clickElement). Placeholder: as today.
  void where
  return undefined
}

// ---- actions (lane A implements) --------------------------------------------------------------------------------

/** Ask where every part with code is (no reveal). Called when the flyout opens (and every PROBE_MS while not connected). */
export function probe(): void {}

/** Open the board, growing from the flyout's rect (window coordinates). */
export function openBoard(from?: Rect): void {
  void from
}

/** Back to the small flyout: everything drawn comes off. */
export function closeBoard(): void {}

/** "Explain the diagram": opens the board if needed, then the tour from its first stop. */
export function startTour(): void {}

export function next(): void {}
export function back(): void {}

/** A click on an element of the drawing (small flyout: opens the board first). */
export function clickElement(element: string): void {
  void element
}

/** Show one part alone (by id). */
export function showPart(id: string): void {
  void id
}

/** End everything: tour / focus / single off, bon home (only arch: marks), board closed. Does NOT close the diagram. */
export function end(): void {}

/** The board's rect, measured once by the layer when it opens (geometry.boardRect). */
export function setBoardRect(r: Rect): void {
  useArchMap.setState({ boardRect: r })
}

export function setHover(element?: string): void {
  if (useArchMap.getState().hover !== element) useArchMap.setState({ hover: element })
}

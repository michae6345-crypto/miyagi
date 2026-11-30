/**
 * Feature: arch-map (the architecture map, Nov 29). Shared types: the lanes that build this feature agree on these.
 * Brief: app/agents/architecture-map.md; design: app/agents/architecture-map-design.md.
 *
 * Words used across the feature:
 *   part      one DiagramPart of the current step (step.started diagramParts): id, label, note, element, code anchor
 *   element   a part of the drawing a part points at: "layer:<k>", "weights:<k>" (the connections out of layer k) or
 *             "weights" (all of them). Firing marks each with a transparent rect carrying data-arch-el="<element>".
 *   located   the engine's last trustworthy answer for a part (code.located), and whether two reads agreed (stable)
 *   small     the Diagram flyout as today (plus the Explain control and the expand icon when connected)
 *   board     the larger view, drawn by this feature's own overlay layer (z 44) over the lesson panel's column
 *   stop      one part the tour (or the step's focus view, or a click) shows: bon on the part, its loop, the branch
 *             from the part to the code lines in VS Code, the note beside them
 */
import type { CodeAnchor, DiagramPart, LocatedPart } from '../../../../../../shared/contracts/events'
import type { Rect } from '../../core/geometry'

export type { CodeAnchor, DiagramPart, LocatedPart }

export type LocateReason = NonNullable<LocatedPart['reason']>

/** One part's last answer, kept per part id. `stable`: this rect agrees with the read before it (model.stable). */
export type Located = {
  line?: number
  endLine?: number
  /** Screen points (the spotlight space), as the engine sent it. */
  rect?: Rect
  reason?: LocateReason
  direction?: 'up' | 'down'
  /** Date.now() when the answer came. */
  at: number
  /** The rect before this one (for the two-reads rule). */
  prev?: Rect
  /** Two reads agree within STABLE_PX, and the later one was asked >= REVEAL_SETTLE_MS after any reveal. */
  stable: boolean
}

export type ArchView = 'small' | 'board'
/**
 * off    nothing shown (the board may still be open in browse mode)
 * tour   "Explain the diagram": stops = the tour slots, i = where it is
 * focus  the step's focus parts, shown on the step's first open (one = a single view, several = a short tour)
 * one    a part the learner clicked, alone
 */
export type ArchMode = 'off' | 'tour' | 'focus' | 'one'

/** What Firing takes to mark its parts (diagrams/Firing.tsx `parts` prop). Absent: Firing renders exactly as today. */
export type FiringParts = {
  /** Elements drawn at full strength; the others at DIM (30%). Undefined: everything lit. */
  lit?: string[]
  /** The element being shown (drawn a touch brighter, its label stronger). */
  hot?: string
  /** Element -> label from the data (the board's wide mode draws them over the columns / the band). */
  labels?: Record<string, string>
  /** A click on an element's hit rect. Undefined: no hit rects take the mouse (still drawn for measuring). */
  onPart?: (element: string) => void
  /** The board: no 588 px cap, labels drawn. */
  wide?: boolean
}

/** Elements the network drawing marks, for a network of `layers` (e.g. [1,4,4,1]). */
export function networkElements(layers: number): string[] {
  const out: string[] = []
  for (let k = 0; k < layers; k++) out.push(`layer:${k}`)
  for (let k = 0; k < layers - 1; k++) out.push(`weights:${k}`)
  out.push('weights')
  return out
}

/** Dimmed elements draw at this opacity. */
export const DIM = 0.3
/** Two reads agree when every edge moved less than this (screen points). */
export const STABLE_PX = 6
/** The later of two agreeing reads must be asked at least this long after a reveal (OCR frames are <= 1 s old). */
export const REVEAL_SETTLE_MS = 1100
/**
 * While a part is shown its lines are asked for again (no reveal, model.pollDelay): every POLL_MS for the stop's first
 * POLL_FAST_FOR_MS, then every POLL_SLOW_MS, none after POLL_STOP_MS (a new stop, a click on a part, starts it again).
 * A part not in the file yet is asked only in the first POLL_FAST_FOR_MS.
 */
export const POLL_MS = 1500
export const POLL_FAST_FOR_MS = 20_000
export const POLL_SLOW_MS = 5000
export const POLL_STOP_MS = 120_000
/**
 * The probe while the flyout is open on the live network and not connected yet (model.probeDelay): every PROBE_MS for
 * PROBE_TRIES asks, then every PROBE_SLOW_MS for as long as that lasts. A check.updated for the step on screen also
 * probes, PROBE_CHECK_MS after the last one (code pasted with the flyout open shows the controls).
 */
export const PROBE_MS = 3000
export const PROBE_TRIES = 5
export const PROBE_SLOW_MS = 10_000
export const PROBE_CHECK_MS = 1000
/** bon's mark ids start with this, so only ours are faded. */
export const MARK_PREFIX = 'arch:'

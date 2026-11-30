/**
 * Feature: arch-map. The small Diagram flyout's two controls (hooked into drawer/Flyout.tsx, design "Small flyout,
 * connected"):
 *   ArchExplain  under the drawing: the sky option "Explain the diagram" (the tour, on the board) and the hint
 *                "Click a part to see its code."
 *   ArchExpand   left of the close button: a round neutral icon button, "Larger view" (the board, no tour).
 * Both render nothing unless the step's map is connected (useArchAvailable) and the flyout shows the live network drawn
 * by Firing, so without parts, capability, VS Code or the network the flyout is exactly as before.
 *
 * The board grows from the flyout's rect, measured by store.flyoutRect (its offset box in the overlay root: no stage
 * scale, no slide-in transform) before the board opens and the flyout steps away.
 */
import type { ReactNode } from 'react'
import { Maximize2 } from 'lucide-react'
import { glass } from '../../core/theme'
import { OptionButton } from '../../core/ui/atoms'
import { isFiringNetwork } from '../diagrams/Firing'
import { isLiveNetwork, useDiagram } from '../diagrams/store'
import { flyoutRect, openBoard, startTour, useArchAvailable, useArchMap } from './store'

/** Copy (design, "Copy"). */
const EXPLAIN = 'Explain the diagram'
const HINT = 'Click a part to see its code.'
const LARGER = 'Larger view'

/** The flyout shows the live network, drawn by Firing (the drawing that carries the parts). */
function useLiveFiring(): boolean {
  return useDiagram((s) => !!s.diagram && isLiveNetwork(s.diagram) && isFiringNetwork((s.diagram.data ?? {}) as Record<string, unknown>))
}

/**
 * The outer components read only `connected`; the rows (which call useArchAvailable, useLiveFiring and the rest) mount
 * only while connected, so nothing is subscribed to the lesson or the diagram for an unconnected step.
 */
function useConnected(): boolean {
  return useArchMap((s) => s.connected)
}

export function ArchExplain(): ReactNode {
  return useConnected() ? <ExplainRow /> : null
}

function ExplainRow(): ReactNode {
  const available = useArchAvailable()
  const live = useLiveFiring()
  if (!available || !live) return null
  const explain = (): void => {
    // The board first, grown from the flyout as it is now; the tour then starts on it.
    openBoard(flyoutRect())
    startTour()
  }
  return (
    <div className="mt-[10px] flex flex-wrap items-center gap-x-[12px] gap-y-[6px]">
      <span data-part="arch-explain-small" className="inline-flex">
        <OptionButton action="explain" label={EXPLAIN} onClick={explain} />
      </span>
      <span className="text-[12.5px] leading-[17px]" style={{ color: glass.label }}>
        {HINT}
      </span>
    </div>
  )
}

export function ArchExpand(): ReactNode {
  return useConnected() ? <ExpandButton /> : null
}

function ExpandButton(): ReactNode {
  const available = useArchAvailable()
  const live = useLiveFiring()
  if (!available || !live) return null
  return (
    <button
      type="button"
      data-part="arch-expand"
      className="grid h-[22px] w-[22px] shrink-0 cursor-pointer place-items-center rounded-full"
      style={{ background: glass.key, color: glass.keyText }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => openBoard(flyoutRect())}
      aria-label={LARGER}
      title={LARGER}
    >
      <Maximize2 size={11} strokeWidth={2.2} />
    </button>
  )
}

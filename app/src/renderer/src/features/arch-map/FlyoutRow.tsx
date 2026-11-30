/**
 * Feature: arch-map. The small Diagram flyout's two controls (hooked into drawer/Flyout.tsx, design "Small flyout,
 * connected"):
 *   ArchExplain  under the drawing: the sky option "Explain the diagram" (the tour, on the board) and the hint
 *                "Click a part to see its code."
 *   ArchExpand   left of the close button: a round neutral icon button, "Larger view" (the board, no tour).
 * Both render nothing unless the step's map is connected (useArchAvailable) and the flyout shows the live network drawn
 * by Firing, so without parts, capability, VS Code or the network the flyout is exactly as before.
 *
 * The board grows from the flyout's rect: `flyoutRect` measures it in overlay-window coordinates (buddy/Reach frame()
 * undoes the browser stage's CSS scale; 1 in Electron).
 */
import { useRef, type ReactNode } from 'react'
import { Maximize2 } from 'lucide-react'
import type { Rect } from '../../core/geometry'
import { glass } from '../../core/theme'
import { OptionButton } from '../../core/ui/atoms'
import { frame } from '../buddy/Reach'
import { isFiringNetwork } from '../diagrams/Firing'
import { isLiveNetwork, useDiagram } from '../diagrams/store'
import { openBoard, startTour, useArchAvailable, useArchMap } from './store'

/** Copy (design, "Copy"). */
const EXPLAIN = 'Explain the diagram'
const HINT = 'Click a part to see its code.'
const LARGER = 'Larger view'
const FLYOUT = '[data-part="diagram-flyout"]'

/**
 * The Diagram flyout's rect in overlay-window coordinates. `from`: any element inside it (else the flyout on the
 * page). Undefined when there is no flyout on screen.
 */
export function flyoutRect(from?: Element | null): Rect | undefined {
  const fly = from?.closest<HTMLElement>(FLYOUT) ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(FLYOUT))
  if (!fly) return undefined
  // frame() takes a direct child of the overlay root (the flyout's offsetParent): climb to it.
  const root = fly.offsetParent
  let child: HTMLElement | null = fly
  while (child && child.parentElement !== root) child = child.parentElement
  const fr = frame(child)
  if (!fr) return undefined
  const r = fly.getBoundingClientRect()
  return { x: (r.left - fr.box.left) * fr.k, y: (r.top - fr.box.top) * fr.k, w: r.width * fr.k, h: r.height * fr.k }
}

/** The flyout shows the live network, drawn by Firing (the drawing that carries the parts). */
function useLiveFiring(): boolean {
  return useDiagram((s) => !!s.diagram && isLiveNetwork(s.diagram) && isFiringNetwork((s.diagram.data ?? {}) as Record<string, unknown>))
}

/**
 * useArchAvailable() asks for the step's parts only while connected (its second hook is behind `&&`), so the parts
 * that call it mount only while connected: its hook count never changes under a mounted component.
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
  const at = useRef<HTMLSpanElement>(null)
  if (!available || !live) return null
  const explain = (): void => {
    // The board first, grown from the flyout as it is now; the tour then starts on it.
    openBoard(flyoutRect(at.current))
    startTour()
  }
  return (
    <div className="mt-[10px] flex flex-wrap items-center gap-x-[12px] gap-y-[6px]">
      <span ref={at} data-part="arch-explain-small" className="inline-flex">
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
      onClick={(e) => openBoard(flyoutRect(e.currentTarget))}
      aria-label={LARGER}
      title={LARGER}
    >
      <Maximize2 size={11} strokeWidth={2.2} />
    </button>
  )
}

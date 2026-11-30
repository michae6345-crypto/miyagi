/**
 * Feature: drawer. The live network (a `network` diagram with real weights) drawn on glass, compact: scaled to the
 * flyout's width, in glass ink, with its caption. It used to sit in the drawer's panel and float out of it; since
 * Michael's Nov 15 call it shows only in the Diagram flyout (Flyout.tsx), and redraws in place while that is open.
 */
import type { ReactNode } from 'react'
import type { DiagramPayload } from '../diagrams/store'
import { glass } from '../../core/theme'
import { Firing, isFiringNetwork } from '../diagrams/Firing'
import { NeuralNet } from '../diagrams/NeuralNet'
import { SafeDiagram } from '../diagrams/SafeDiagram'
import { useFiringParts } from '../arch-map/store'

/**
 * The network itself (compact: scaled to the surface's width) and its caption. `where`: the small flyout (default) or
 * arch-map's board, which draws the same body with the board's parts (wide, labelled).
 */
export function NetBody({ d, where = 'flyout' }: { d: DiagramPayload; where?: 'flyout' | 'board' }): ReactNode {
  const data = d.data as Record<string, unknown>
  // arch-map: the drawing's parts (hit rects, dimming) when the step's map is connected; undefined = as before.
  const parts = useFiringParts(where)
  return (
    <>
      <SafeDiagram resetKey={data}>{isFiringNetwork(data) ? <Firing data={data} compact parts={parts} /> : <NeuralNet data={data} compact />}</SafeDiagram>
      {d.caption && (
        <div className="mt-[6px] line-clamp-2 break-words text-[12.5px] leading-[17px]" style={{ color: glass.label }}>
          {d.caption}
        </div>
      )}
    </>
  )
}

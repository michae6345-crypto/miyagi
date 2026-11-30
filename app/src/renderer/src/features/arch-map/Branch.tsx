/**
 * Feature: arch-map. The two strokes of a stop, drawn with bon's own stroke (features/buddy/Reach.tsx `Stroke`, exported
 * for this): the same width, taper, keyline, color (the learner's bon color) and the same way on and off.
 *
 *   stroke 1  bon's loop round the part on the board, thrown from where bon perched beside it. It uses exactly the
 *             inputs buddy's ReachLayer uses for that mark (from = trip.body, the mark's rect and key, heading = rect
 *             center - body, the screen), so it lies on the loop that layer draws hidden under the board (z 30).
 *             If bon has not perched within PERCH_WAIT_MS of being sent (or is not in this build), the loop starts
 *             LATE_ABOVE px above the ring's top center, heading down.
 *   stroke 2  the branch: out of that loop (geometry.branchFrom) to the code lines in VS Code, looping them. Only
 *             while the lines are placeable (the layer passes `code`: located stable and clipCode passing). It starts
 *             at BRANCH_AT of stroke 1's draw time; it comes off tail to head (bon's leave) when the stop changes or
 *             the lines stop being stable, and draws again (a new stroke) once they are.
 *
 * Click-through: the strokes are in the layer's one svg (pointer-events none, not data-ui), so the engine still reads
 * the code under them. Reduced motion: Stroke fades in place.
 */
import { AnimatePresence } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import type { Point, Rect } from '../../core/geometry'
import { drawTime, reach, type Shown } from '../buddy/marks'
import { usePointing } from '../buddy/pointing'
import { Stroke, type Drawn } from '../buddy/Reach'
import { branchFrom, codeLoopRect, elementRing } from './geometry'
import { MARK_PREFIX } from './types'

/** How long bon gets to perch beside the part after it was sent, before the loop is drawn without it (ms). */
export const PERCH_WAIT_MS = 1200
/** Without bon, the loop starts this far above the ring's top center, heading down. */
export const LATE_ABOVE = 18
/** The branch starts when stroke 1 is this far through its draw time. */
export const BRANCH_AT = 0.85
/** The note fades in when the branch is this far through its draw. */
export const NOTE_AT = 0.9

/** A stroke to draw: bon's Drawn (mark, reach, delay) plus its React key. */
export type ArchStroke = Drawn & { id: string }
export type Strokes = {
  /** Stroke 1: the loop round the part. */
  loop?: ArchStroke
  /** Stroke 2: the branch to the code lines. */
  code?: ArchStroke
  /** When the note may fade in (seconds after the branch mounts). */
  noteDelay: number
}

type Birth = { from: Point; heading: Point; key: string; at: number }

/**
 * The strokes for the part shown now. `stop` names the stop (part id and store n): a new one is a new loop.
 * `box`: the part's element box on the board (window coordinates); `code`: the code lines' window rect when a branch
 * may land there (else undefined); `input`: the part has nothing lit to its left (its branch leaves sideways);
 * `sent`: the stop (store n) bon was last sent to and its mark's key (bon.pointPart's answer): a perch at that key
 * gives stroke 1 its start, and being sent starts the perch wait.
 */
export function useStrokes(o: { layout: Layout; partId?: string; n: number; box?: Rect; code?: Rect; input: boolean; sent?: { n: number; key?: string }; reduced: boolean }): Strokes {
  const { layout, partId, n, box, code, input, reduced } = o
  const stop = partId ? `${partId}:${n}` : undefined
  // bon's mark for this stop (bon.pointPart's key): only a perch at THIS stop's mark counts.
  const here = o.sent?.n === n
  const markKey = here ? o.sent?.key : undefined
  const trip = usePointing((s) => s.trip)
  const body = markKey && trip.phase === 'perched' && trip.at === markKey ? trip.body : undefined

  // bon did not perch in time (or is not here): the stop it gave up on.
  const [late, setLate] = useState<string>()
  useEffect(() => {
    if (!stop || !here) return
    const id = setTimeout(() => setLate(stop), PERCH_WAIT_MS)
    return () => clearTimeout(id)
  }, [stop, here])

  // A loop keeps the start it was born with (as ReachLayer's births), so bon flying home leaves it where it is.
  const births = useRef(new Map<string, Birth>())
  const screen = useMemo(() => ({ x: 0, y: 0, w: layout.width, h: layout.height }), [layout.width, layout.height])
  const bx = body?.x
  const by = body?.y
  const loop = useMemo((): ArchStroke | undefined => {
    for (const k of [...births.current.keys()]) if (k !== stop) births.current.delete(k)
    if (!stop || !box) return undefined
    let b = births.current.get(stop)
    if (!b) {
      const cx = box.x + box.w / 2
      const cy = box.y + box.h / 2
      if (bx !== undefined && by !== undefined && markKey) {
        b = { from: { x: bx, y: by }, heading: { x: cx - bx, y: cy - by }, key: markKey, at: Date.now() }
      } else if (late === stop) {
        const ring = elementRing(box, screen)
        b = { from: { x: ring.x + ring.w / 2, y: ring.y - LATE_ABOVE }, heading: { x: 0, y: 1 }, key: markKey ?? `${MARK_PREFIX}${stop}`, at: Date.now() }
      } else return undefined
      births.current.set(stop, b)
    }
    const shown: Shown = { key: b.key, rect: box, why: 'point', born: b.at }
    return { id: `arch-loop:${stop}`, mark: shown, r: reach(b.from, box, b.key, b.heading, screen), delay: 0 }
  }, [stop, box, bx, by, markKey, late, screen])

  // Stroke 2: a new stroke (key) each time the lines become placeable again; its delay is fixed when it appears.
  const gen = useRef<{ stop?: string; on: boolean; n: number; delay: number }>({ on: false, n: 0, delay: 0 })
  const branch = useMemo((): ArchStroke | undefined => {
    const g = gen.current
    if (g.stop !== stop) {
      g.stop = stop
      g.on = false
    }
    if (!loop || !code || !partId) {
      g.on = false
      return undefined
    }
    if (!g.on) {
      g.on = true
      g.n += 1
      const born = births.current.get(stop as string)?.at ?? Date.now()
      g.delay = reduced ? 0 : Math.max(0, BRANCH_AT * drawTime(loop.r.length) - (Date.now() - born) / 1000)
    }
    const { from, heading } = branchFrom(loop.r.ring, input, screen)
    const key = `arch-code:${partId}`
    const shown: Shown = { key, rect: code, why: 'point', born: 0 }
    // The loop goes round the lines a little shorter than their pitch (codeLoopRect), so it stays off the next lines.
    return { id: `${key}:${stop}:${g.n}`, mark: shown, r: reach(from, codeLoopRect(code), key, heading, screen), delay: g.delay }
  }, [loop, code, partId, input, stop, reduced, screen])

  const noteDelay = branch && !reduced ? branch.delay + drawTime(branch.r.length) * NOTE_AT : 0
  return { loop, code: branch, noteDelay }
}

/** The strokes, inside the layer's svg. The branch's group carries data-arch-branch, the loop's data-arch-loop. */
export function Branch({ partId, strokes, reduced }: { partId?: string; strokes: Strokes; reduced: boolean }): ReactNode {
  const { loop, code } = strokes
  return (
    <AnimatePresence>
      {loop && (
        <g key={loop.id} data-arch-loop={partId}>
          <Stroke mark={loop.mark} r={loop.r} delay={loop.delay} near={false} reduced={reduced} />
        </g>
      )}
      {code && (
        <g key={code.id} data-arch-branch={partId}>
          {/* keep: the branch stays drawn while the stop is up (bon's own stroke lets go of it once it lands). */}
          <Stroke mark={code.mark} r={code.r} delay={code.delay} near={false} reduced={reduced} keep />
        </g>
      )}
    </AnimatePresence>
  )
}

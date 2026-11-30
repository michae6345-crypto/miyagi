/**
 * Feature: arch-map. The layer (z 44: over the drawer and its flyout at 40, under annotate 48, the island 50 and bon's
 * body 55). Three things, in this order:
 *   the board     Board.tsx, while the view is 'board' and the diagram on screen is the live network (data-hit)
 *   the strokes   ONE svg (data-part arch-strokes): bon's loop round the part shown and the branch to its code lines
 *                 (Branch.tsx). Click-through and NOT data-ui, so the engine still reads the code under them.
 *   the note      the part's note beside the code loop (data-ui, data-part arch-note): island black, 13 px, 2 lines
 *
 * It reads the drawing's element boxes ([data-arch-el] inside the board, from diagrams/Firing.tsx) in window
 * coordinates (buddy Reach.frame() undoes the browser stage's scale): every frame while the board grows in and
 * SETTLE_MS after, then on a ResizeObserver (and when the board scrolls). Once a stop's box is known it sends bon
 * there (bon.pointPart, once per stop: store n), with the box in screen points (+ layout.origin).
 *
 * The branch lands only on lines that are placeable: two reads agreed (located.stable) and geometry.clipCode passes.
 * Data attributes for checks: data-arch-shown (the part shown), and on the strip data-arch-stop / data-arch-why.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Layout } from '../../../../preload/api'
import type { Rect } from '../../core/geometry'
import { useLesson } from '../../core/lesson'
import { color, radius2, spring, type2 } from '../../core/theme'
import { fade } from '../../core/ui/motion'
import { frame } from '../buddy/Reach'
import { isLiveNetwork, useDiagram } from '../diagrams/store'
import { useEditorLayout } from '../drawer/v2/fitBeside'
import { Board, type BranchState } from './Board'
import { Branch, useStrokes, type Strokes } from './Branch'
import { pointPart } from './bon'
import { clipCode, elementBox, leftmost, noteSpot, sameBoxes, toWindow, type NoteSide } from './geometry'
import { useArchMap, useShown } from './store'
import type { Located } from './types'

/** After the board opens, its boxes are read every frame for this long (its grow, plus 400 ms), then on resize. */
const SETTLE_MS = 900

export function ArchLayer({ layout }: { layout: Layout }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion() ?? false
  const view = useArchMap((s) => s.view)
  const d = useDiagram((s) => (s.open ? s.diagram : undefined))
  const live = !!d && isLiveNetwork(d)
  const on = view === 'board' && live
  const { boxes, settled } = useElementBoxes(root, on)

  const shown = useShown()
  const n = useArchMap((s) => s.n)
  const mode = useArchMap((s) => s.mode)
  const located = useArchMap((s) => (shown ? s.located[shown.id] : undefined))
  const boardRect = useArchMap((s) => s.boardRect)
  const stepId = useLesson((s) => s.stepId)
  const editor = useEditorLayout((s) => s.rect)
  const part = on && mode !== 'off' ? shown : undefined
  const box = part ? elementBox(part.element, boxes) : undefined

  // bon flies to the part once per stop, when its box is known and the board has stopped moving.
  // `sent`: the stop bon was sent to, and its mark's key (what buddy's trip.at names once bon perches there).
  const [sent, setSent] = useState<{ n: number; key?: string }>()
  const sentFor = useRef<number | undefined>(undefined)
  const { x: ox, y: oy } = layout.origin
  useEffect(() => {
    if (!part || !box || !settled || sentFor.current === n) return
    sentFor.current = n
    let key: string | undefined
    try {
      key = pointPart(part.id, { x: box.x + ox, y: box.y + oy, w: box.w, h: box.h }, stepId ?? '', n)
    } catch (e) {
      console.warn('[arch-map] bon could not be sent', e) // the loop is drawn without bon after the perch wait
    }
    setSent({ n, key })
  }, [part, box, settled, n, ox, oy, stepId])

  // The code lines, when a branch may land on them (screen points in, window coordinates out).
  const board = boardRect && { ...boardRect, x: boardRect.x + ox, y: boardRect.y + oy }
  const code = part?.code && located?.stable ? clipCode(located.rect, layout, board, editor, spanOf(located)) : undefined
  const branch: BranchState = { drawn: !!code, why: whyOf(part?.code ? located : undefined, !!part?.code, !!code) }

  // The input column's branch leaves sideways. Judged on the whole drawing, not what is lit: during a stop only the
  // shown part is lit, which would make every part look leftmost.
  const input = !!part?.element && leftmost(part.element, boxes)
  const strokes = useStrokes({ layout, partId: part?.id, n, box, code, input, sent, reduced })

  return (
    <div ref={root} className="pointer-events-none absolute inset-0" data-arch-shown={part?.id}>
      {/* The overlay root pins the island's dark set; the board is glass like the drawer's flyout, so it follows
          Settings > Appearance (drawer/index.tsx does the same). display: contents keeps it placed against the layer. */}
      <div data-theme="auto" className="contents">
        <AnimatePresence>{on && d && <Board key="arch-board" layout={layout} d={d} branch={branch} />}</AnimatePresence>
      </div>
      <svg data-part="arch-strokes" className="pointer-events-none absolute inset-0 h-full w-full" style={{ overflow: 'visible' }} aria-hidden>
        <Branch partId={part?.id} strokes={strokes} reduced={reduced} />
      </svg>
      <AnimatePresence>
        {part && strokes.code && boardRect && (
          <Note key={strokes.code.id} text={part.note} strokes={strokes} boardLeft={boardRect.x} layout={layout} reduced={reduced} />
        )}
      </AnimatePresence>
    </div>
  )
}

/** How many lines the located span has (endLine - line + 1; 1 when unknown). */
function spanOf(l: Located): number {
  return l.line !== undefined && l.endLine !== undefined ? Math.max(1, l.endLine - l.line + 1) : 1
}

/** data-arch-why for the shown part. */
function whyOf(l: Located | undefined, hasCode: boolean, drawn: boolean): string {
  if (!hasCode) return 'no-code'
  if (drawn) return 'ok'
  if (!l) return 'waiting'
  if (l.reason) return l.reason
  if (l.rect) return l.stable ? 'clipped' : 'settling'
  return 'waiting'
}

/**
 * The drawing's element boxes, window coordinates, keyed by data-arch-el. Read every frame for SETTLE_MS after the
 * board opens (`settled` false meanwhile), then on a ResizeObserver on the board and its drawing, and on its scroll.
 */
function useElementBoxes(root: RefObject<HTMLDivElement | null>, on: boolean): { boxes: Record<string, Rect>; settled: boolean } {
  const [boxes, setBoxes] = useState<Record<string, Rect>>(NONE)
  const [settled, setSettled] = useState(false)
  useLayoutEffect(() => {
    if (!on) {
      setBoxes(NONE)
      setSettled(false)
      return
    }
    const read = (): void => {
      const fr = frame(root.current)
      const layer = root.current
      if (!fr || !layer) return
      const next: Record<string, Rect> = {}
      layer.querySelectorAll<SVGElement>('[data-part="arch-board"] [data-arch-el]').forEach((el) => {
        const name = el.getAttribute('data-arch-el')
        const r = el.getBoundingClientRect()
        if (name && !next[name] && r.width > 0 && r.height > 0) next[name] = toWindow(r, fr.box, fr.k)
      })
      setBoxes((prev) => (sameBoxes(prev, next) ? prev : next))
    }
    let raf = 0
    let ro: ResizeObserver | undefined
    let scroller: HTMLElement | null = null
    const start = performance.now()
    const tick = (now: number): void => {
      read()
      if (now - start < SETTLE_MS) {
        raf = requestAnimationFrame(tick)
        return
      }
      setSettled(true)
      scroller = root.current?.querySelector<HTMLElement>('[data-part="arch-board"]') ?? null
      if (!scroller) return
      ro = new ResizeObserver(read)
      ro.observe(scroller)
      const drawing = scroller.querySelector('[data-arch-drawing]')
      if (drawing) ro.observe(drawing)
      scroller.addEventListener('scroll', read, { passive: true })
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
      scroller?.removeEventListener('scroll', read)
    }
  }, [on, root])
  return { boxes, settled }
}
const NONE: Record<string, Rect> = {}

/** The note chip's padding, line height and lines (the annotate coach text box's look). */
const NOTE_PAD = { x: 10, y: 7 } as const
const NOTE_LINE = 18
const NOTE_LINES = 2
const nudge: Record<NoteSide, { x?: number; y?: number }> = { right: { x: -6 }, below: { y: -6 }, above: { y: 6 } }

/** A first guess at the note's size before it is measured: about 7 px a character, wrapped at 260, 2 lines at most. */
function guessSize(text: string): { w: number; h: number } {
  const one = text.length * 7 + NOTE_PAD.x * 2
  return { w: Math.min(260, one), h: (one > 260 ? NOTE_LINES : 1) * NOTE_LINE + NOTE_PAD.y * 2 }
}

/** The part's note beside the code loop (geometry.noteSpot): fades in as the branch lands, off the branch. */
function Note({ text, strokes, boardLeft, layout, reduced }: { text: string; strokes: Strokes; boardLeft: number; layout: Layout; reduced: boolean }): ReactNode {
  const el = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(() => guessSize(text))
  // Measured before paint (offsetWidth / Height are layout sizes, unscaled by the stage).
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const w = node.offsetWidth
    const h = node.offsetHeight
    if (w > 0 && h > 0 && (Math.abs(w - size.w) > 0.5 || Math.abs(h - size.h) > 0.5)) setSize({ w, h })
  })
  const r = strokes.code?.r
  const code = strokes.code?.mark.rect
  const spot = useMemo(() => {
    if (!r) return undefined
    // The branch's own stretch of the spine (up to where it meets the code loop): what the note keeps off.
    const join = r.at.findIndex((t) => t >= r.split)
    const arm = r.spine.slice(0, join < 0 ? r.spine.length : join + 1)
    return noteSpot(r.ring, size, boardLeft, { x: 0, y: 0, w: layout.width, h: layout.height }, arm, code)
  }, [r, code, size, boardLeft, layout.width, layout.height])
  // Keep the last place while the branch comes off, so the note leaves from where it was.
  const last = useRef(spot)
  if (spot) last.current = spot
  const at = spot ?? last.current
  if (!at) return null
  const delay = strokes.noteDelay
  return (
    <div className="absolute left-0 top-0" style={{ transform: `translate(${at.x}px, ${at.y}px)` }}>
      <motion.div
        ref={el}
        data-ui
        data-theme="dark"
        data-part="arch-note"
        className="line-clamp-2 break-words"
        style={{
          width: 'max-content',
          maxWidth: at.w,
          padding: `${NOTE_PAD.y}px ${NOTE_PAD.x}px`,
          borderRadius: radius2.card,
          background: color.island,
          color: color.text,
          fontSize: type2.sm,
          lineHeight: `${NOTE_LINE}px`
        }}
        initial={reduced ? { opacity: 0 } : { opacity: 0, ...nudge[at.side] }}
        animate={{ opacity: 1, x: 0, y: 0, transition: reduced ? fade.in : { opacity: { ...fade.in, delay }, x: { ...spring, delay }, y: { ...spring, delay } } }}
        exit={{ opacity: 0, transition: fade.out }}
      >
        {text}
      </motion.div>
    </div>
  )
}

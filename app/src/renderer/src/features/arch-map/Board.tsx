/**
 * Feature: arch-map. The board: the larger view of the live network, drawn in this feature's own layer (z 44) over
 * the lesson panel's column (design "Board"). The small flyout returns null while it is up; useDiagram.open stays
 * true, so every close rule the flyout has still applies.
 *
 * Look: the flyout's glass (glass.bg plus the same inset layer, so it is about opaque), radius.card, hairline. Header:
 * the seafoam Diagram tile, the tabs (or "Architecture"), Preview, then two neutral round icon buttons: Smaller view
 * (back to the flyout) and close (ends the map and closes the diagram). Body: Firing in its wide mode with the parts
 * (every element labelled from the data, clickable), and the caption. At the bottom the strip:
 *   browse    "Click a part to see its code." and the sky option "Explain the diagram"
 *   a stop    the part's label and note, then where its code is (the line ref) when the branch can land, else why not
 *             (and for a part not written yet, up to 6 lines of this step's code); during a tour or a focus view of
 *             more than one part: "2 of 5", Back and Next (the one primary; "Done" on the last)
 *
 * Place: geometry.boardRect, fixed when it opens (its right on the panel's right edge, its left clear of the code the
 * probe found); it hugs its content up to the work area's bottom. Motion: it grows out of the flyout's rect (FLIP:
 * translate + scale from there, the one spring, transform only) and shrinks back into it; reduced motion fades in
 * place. Once open it reports its rect (setBoardRect), so the branch never lands under it.
 */
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ArrowLeft, Minimize2, Waypoints, X, type LucideIcon } from 'lucide-react'
import type { Layout } from '../../../../preload/api'
import { panelRect, useDock } from '../../core/dock'
import { toLocal, type Rect } from '../../core/geometry'
import { islandBottom } from '../../core/islandEdge'
import { useLesson } from '../../core/lesson'
import { actionTone, color, font, glass, radius } from '../../core/theme'
import { OptionButton } from '../../core/ui/atoms'
import { GlassPrimary, GlassQuiet } from '../../core/ui/glass'
import { fade, spring, springOut } from '../../core/ui/motion'
import { Firing, isFiringNetwork } from '../diagrams/Firing'
import { NeuralNet } from '../diagrams/NeuralNet'
import { SafeDiagram } from '../diagrams/SafeDiagram'
import { closeDiagram, type DiagramPayload } from '../diagrams/store'
import { DiagramTabs, titleOf } from '../diagrams/Tabs'
import { boardRect, codeRight, flyoutFallback, type BoardPlace } from './geometry'
import { lineRef, reasonLine, stepSnippet } from './model'
import { back, closeBoard, end, next, setBoardRect, startTour, useArchMap, useFiringParts, useShown } from './store'
import type { DiagramPart, FiringParts, Located } from './types'

const PAD = 16
/** The flyout keeps this much air under the island's bottom (Flyout.tsx PILL_SLACK + PILL_GAP). */
const UNDER_ISLAND = 12
/** At most this many lines of the step's own code for a part not written yet. */
const SNIPPET_LINES = 6
/** The grow never starts smaller than this share of the board (a tiny or odd flyout rect). */
const MIN_SCALE = 0.3

/**
 * Firing with the arch-map `parts` prop (diagrams/Firing.tsx hook, lane C). Typed here so this compiles before and
 * after that prop lands: a component that ignores `parts` still fits this type.
 */
const FiringWithParts = Firing as ComponentType<{ data: Record<string, unknown>; compact?: boolean; parts?: FiringParts }>

/** What the strip says about where the shown part's code is (the layer decides; see ArchLayer). */
export type BranchState = {
  /** The branch can land on the code lines: they are placeable now. */
  drawn: boolean
  /** data-arch-why: 'ok', the engine's reason, 'clipped' (lines on screen but not placeable), 'settling', 'waiting', 'no-code'. */
  why: string
}

export function Board({ layout, d, branch }: { layout: Layout; d: DiagramPayload; branch: BranchState }): ReactNode {
  const reduced = useReducedMotion() ?? false
  const el = useRef<HTMLDivElement>(null)
  const docked = useDock((s) => (s.open ? s.rect : undefined))
  // Fixed at open (the component mounts once per opening): the flyout it grows from, and the board's own place.
  const [geo] = useState(() => {
    const panel = docked ? toLocal(docked, layout.origin) : panelRect(layout)
    const s = useArchMap.getState()
    const from = s.fromRect ?? flyoutFallback(panel, islandBottom(layout) + UNDER_ISLAND)
    const right = codeRight(Object.values(s.located).map((l) => l.rect && toLocal(l.rect, layout.origin)))
    const place: BoardPlace = boardRect(layout, from, panel, right)
    return { from, place, k: Math.min(1, Math.max(MIN_SCALE, from.w / place.w)) }
  })
  const { from, place, k } = geo
  const dx = from.x - place.x
  const dy = from.y - place.y

  // FLIP: start on the flyout's rect (translate + uniform scale from the top-left), spring to the board's own.
  const x = useMotionValue(reduced ? 0 : dx)
  const y = useMotionValue(reduced ? 0 : dy)
  const scale = useMotionValue(reduced ? 1 : k)
  const opacity = useMotionValue(reduced ? 0 : 1)
  useLayoutEffect(() => {
    const runs = reduced ? [animate(opacity, 1, fade.in)] : [animate(x, 0, spring), animate(y, 0, spring), animate(scale, 1, spring)]
    return () => runs.forEach((r) => r.stop())
    // Once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Report where it is (window coordinates): its place, and its height as it hugs its content.
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const report = (): void => {
      const r: Rect = { x: place.x, y: place.y, w: place.w, h: node.offsetHeight }
      const cur = useArchMap.getState().boardRect
      if (!cur || cur.x !== r.x || cur.y !== r.y || cur.w !== r.w || Math.abs(cur.h - r.h) > 1) setBoardRect(r)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(node)
    return () => ro.disconnect()
  }, [place])

  const parts = useFiringParts('board')
  const data = (d.data ?? {}) as Record<string, unknown>
  return (
    <motion.div
      ref={el}
      data-hit
      data-glass
      data-part="arch-board"
      className="pointer-events-auto absolute overflow-y-auto overflow-x-hidden border"
      style={{
        left: place.x,
        top: place.y,
        width: place.w,
        maxHeight: place.maxH,
        borderRadius: radius.card,
        background: glass.bg,
        borderColor: glass.hairline,
        // The flyout's own glass: an inset layer of the same token makes it about opaque (no blur over other windows).
        boxShadow: `${glass.shadow}, inset 0 0 0 ${place.w}px ${glass.bg}`,
        color: glass.text,
        paddingLeft: PAD,
        paddingRight: PAD,
        scrollbarWidth: 'thin',
        transformOrigin: '0 0',
        x,
        y,
        scale,
        opacity
      }}
      exit={reduced ? { opacity: 0, transition: fade.out } : { x: dx, y: dy, scale: k, opacity: 0, transition: { ...springOut, opacity: fade.out } }}
    >
      <div className="flex min-w-0 items-center gap-[10px] pb-[10px] pt-[12px]">
        <span className="grid h-[24px] w-[24px] shrink-0 place-items-center rounded-[7px]" style={{ background: actionTone.diagram, color: color.onPastel }}>
          <Waypoints size={13} strokeWidth={1.9} />
        </span>
        <DiagramTabs glassy fallback={<span className="min-w-0 truncate text-[14px] font-semibold" style={{ color: glass.text }}>{titleOf(d)}</span>} />
        {data.preview === true && (
          <span className="shrink-0 text-[12px]" style={{ color: glass.faint }}>
            Preview
          </span>
        )}
        <span className="flex-1" />
        <RoundButton part="arch-smaller" label="Smaller view" icon={Minimize2} onClick={closeBoard} />
        <RoundButton
          part="arch-close"
          label="Close diagram"
          title="Close"
          icon={X}
          onClick={() => {
            end()
            closeDiagram()
          }}
        />
      </div>
      <SafeDiagram resetKey={data}>{isFiringNetwork(data) ? <FiringWithParts data={data} parts={parts} /> : <NeuralNet data={data} />}</SafeDiagram>
      {d.caption && (
        <div className="mt-[6px] line-clamp-2 break-words text-[12.5px] leading-[17px]" style={{ color: glass.label }}>
          {d.caption}
        </div>
      )}
      <Strip branch={branch} />
    </motion.div>
  )
}

/** A neutral round icon button in the header (the flyout's close button's look). */
function RoundButton({ part, label, title, icon: I, onClick }: { part: string; label: string; title?: string; icon: LucideIcon; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      data-part={part}
      className="grid h-[22px] w-[22px] shrink-0 cursor-pointer place-items-center rounded-full"
      style={{ background: glass.key, color: glass.keyText }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
    >
      <I size={12} strokeWidth={2.2} />
    </button>
  )
}

/** The strip at the board's bottom: browse (the Explain option), or the stop now shown. */
function Strip({ branch }: { branch: BranchState }): ReactNode {
  const shown = useShown()
  const mode = useArchMap((s) => s.mode)
  const i = useArchMap((s) => s.i)
  const total = useArchMap((s) => s.stops.length)
  const located = useArchMap((s) => (shown ? s.located[shown.id] : undefined))
  const stepCode = useLesson((s) => s.step?.code)
  const touring = (mode === 'tour' || mode === 'focus') && total > 1
  const last = i >= total - 1
  return (
    <div data-part="arch-strip" data-arch-stop={shown?.id ?? ''} data-arch-why={shown ? branch.why : ''} className="mt-[12px] border-t pb-[14px] pt-[12px]" style={{ borderColor: glass.hairline }}>
      {!shown ? (
        <div className="flex items-center gap-[12px]">
          <span className="min-w-0 flex-1 text-[12.5px] leading-[17px]" style={{ color: glass.label }}>
            Click a part to see its code.
          </span>
          <span data-part="arch-explain" className="inline-flex shrink-0">
            <OptionButton action="explain" label="Explain the diagram" onClick={startTour} />
          </span>
        </div>
      ) : (
        <>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold leading-[18px]" style={{ color: glass.text }}>
              {shown.label}
            </div>
            <div className="mt-[2px] text-[12.5px] leading-[17px]" style={{ color: glass.label }}>
              {shown.note}
            </div>
            <Where part={shown} located={located} branch={branch} stepCode={stepCode} />
          </div>
          {touring && (
            <div className="mt-[12px] flex items-center gap-[8px]">
              <span className="text-[12px] tabular-nums" style={{ color: glass.faint }}>
                {i + 1} of {total}
              </span>
              <span className="flex-1" />
              <span data-part="arch-back" aria-disabled={i === 0 || undefined} className="inline-flex" style={i === 0 ? { opacity: 0.4, pointerEvents: 'none' } : undefined}>
                <GlassQuiet label="Back" icon={ArrowLeft} onClick={back} />
              </span>
              <span data-part="arch-next" className="inline-flex">
                <GlassPrimary label={last ? 'Done' : 'Next'} onClick={next} />
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Where the part's code is: the line ref while the branch can land (or while the lines settle), else the reason line;
 * a part not in the file yet shows "You write this in this step." and its lines from this step's code instead, when
 * the anchor is there. The words come from model.ts (lane A); this only picks which.
 */
function Where({ part, located, branch, stepCode }: { part: DiagramPart; located?: Located; branch: BranchState; stepCode?: string }): ReactNode {
  if (!part.code || !located) return null
  const file = part.code.file
  const ref = lineRef(file, located.line, located.endLine)
  if (branch.drawn || branch.why === 'settling') return ref ? <Line text={ref} /> : null
  // Lines on screen that the branch can't honestly reach (under the board, partly visible, off this display): as if
  // scrolled away.
  const why: Located = branch.why === 'clipped' ? { ...located, reason: located.reason ?? 'off_screen' } : located
  if (why.reason === 'not_in_file') {
    const snip = snippetLines(stepSnippet(stepCode, part.code))
    if (snip.length)
      return (
        <>
          <Line text="You write this in this step." />
          <pre
            data-part="arch-snippet"
            className="mt-[6px] overflow-hidden whitespace-pre rounded-[8px] px-[10px] py-[7px] text-[11.5px] leading-[16px]"
            style={{ fontFamily: font.mono, background: glass.field, color: glass.text }}
          >
            {snip.join('\n')}
          </pre>
        </>
      )
  }
  const reason = reasonLine(why.reason, file)
  return (
    <>
      {reason && <Line text={reason} />}
      {why.reason !== 'not_in_file' && ref && <Line text={ref} />}
    </>
  )
}

function Line({ text }: { text: string }): ReactNode {
  return (
    <div className="mt-[4px] text-[12px] tabular-nums leading-[16px]" style={{ color: glass.faint }}>
      {text}
    </div>
  )
}

/** stepSnippet's answer as lines, at most SNIPPET_LINES (a string or a list of lines; nothing when empty). */
function snippetLines(s: string | readonly string[] | undefined | null): string[] {
  const lines = typeof s === 'string' ? s.split('\n') : Array.isArray(s) ? [...(s as readonly string[])] : []
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.slice(0, SNIPPET_LINES)
}

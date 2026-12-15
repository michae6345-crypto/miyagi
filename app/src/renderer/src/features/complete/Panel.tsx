/**
 * Prog-Completion: the lesson-complete card grown out of the notch island, 408 wide.
 *
 *   header   the bonsai and wordmark, the dismiss keycap and ✕
 *   hero     a green check and "Lesson complete" only when every counted step passed; otherwise (a skip, a step
 *            that never reported passed, or no counts at all) it is "Lesson finished" under the plain ring (green
 *            only means passed)
 *   result   what the engine said the learner built (card title / body), and the number their own run printed
 *            (the newest metric series, else the trained network's loss). Left out when there's none.
 *   steps    "6 of 6 passed" / "5 of 6 passed, 1 skipped" from card.result, else counted from this lesson's
 *            step.passed events, and every step with its state
 *   skills   what this lesson grew: the track's mastered skills from skillMap, this lesson's first with a "new" tag
 *            (node.lesson, when the engine sends it) (a green check is a mastered skill, the
 *            one place green is earned here besides the hero), up to four, then "and N more"
 *   next up  skillMap.next[0]
 *   recap    with the skill graph (skills/extras LessonRecap): what this lesson moved (mastered, ready now, N skills
 *            away) replaces Skills and the unlock motion plays on its rings. When the graph's NEXT can start (or there
 *            is no next lesson) it leads: the primary becomes "Next: <skill> · N min" and Next up hides; otherwise
 *            Next up and Start next lesson stay. Without a graph, or nothing on it from this lesson, as before.
 * Fit: the card never grows past the screen (complete/room.ts: pillTop to the work area's bottom, less 16 px). When the
 * middle (result to next up) doesn't fit, Skills folds to one row (one chip, then "and N more") and the middle
 * scrolls with a faded edge, while the hero and the actions stay put: Done / Start next lesson are always on screen.
 * Motion: no confetti. The hero check springs in, then each block settles in turn (40 ms apart) and the step rows tick
 * in one after another, so the card reads as a short replay of what was built. Opacity only with reduced motion.
 *   actions  Done (quiet) and the one primary, Start next lesson. Start next lesson needs a way to start: a cached
 *            lesson (next.id + library.start, zero model calls), or the goal outside the browser stage. Otherwise it
 *            is shown disabled. With no next lesson, Done is the primary.
 * Every number on the card comes from the engine's card, its metric lines or its network diagrams.
 *
 * Where (Michael's Nov 28 live test, the YC demo's last screen): while the right lesson panel is open the finished
 * state lives IN that panel (CompleteBody where="panel", features/drawer/v2/LessonPanel), so there is one finished
 * state and nothing hangs over the editor and terminal; the island card is only the fallback with no panel (collapsed
 * to the Mini pill, or yielded), capped at ISLAND_MAX_H. The panel form drops the miyagi header (the panel has its own)
 * and folds the step list to its count line unless a step did not pass. Labels never clip: the primary's label is
 * fitted to its button (fit.ts), the full text in its tooltip.
 */
import { motion, useReducedMotion } from 'motion/react'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { engineMode } from '../../bridge'
import { useCapability, useLesson } from '../../core/lesson'
import { CloseButton, CodeText } from '../../core/ui/atoms'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { Keycap } from '../../core/ui/Keycap'
import { MiyagiMark, MiyagiWordmark } from '../../core/ui/Mark'
import { StatusGlyph, type StatusState } from '../../core/ui/status'
import { color, fill, font, radius2, spring, surface, type2 } from '../../core/theme'
import { useOverlayWidth, useSeries } from '../cards/store'
import { fitLabel, fitsChars, resultLead } from './fit'
import { lossStat, plain } from './net'
import { useRoom } from './room'
import { continueNextPart, endLesson, startCached, startLesson, useComplete, type CompleteCard, type LessonResult } from './store'
import type { SkillNext } from './types'
import { fade } from '../../core/ui/motion'
import { LessonRecap, useLessonRecap } from '../skills/extras/LessonRecap'
import { nextLabel } from '../skills/extras/recap'
import type { SkillGraphPick } from '../skills/model'

export const COMPLETE_W = 408
/** The island card never grows past this, so it reads as a card out of the notch, not a slab down the screen. */
export const ISLAND_MAX_H = 640
const PAD = 24
/** Inside the lesson panel: the panel's own 20 px gutter. */
const PANEL_PAD = 20
/** Step rows that tick in one after another (26 px each); any later rows arrive with the last of them. */
const ROWS = 8

/** The overlay keeps 16 px from each edge. */
export function panelWidth(overlay: number): number {
  return Math.max(320, Math.min(COMPLETE_W, overlay - 32))
}

const tab = { fontVariantNumeric: 'tabular-nums' } as const
/** Each block's entrance: up and in on the house spring, `i` blocks after the hero. */
const STEP_S = 0.04
function useEnter(): (i: number) => Record<string, unknown> {
  const reduce = useReducedMotion()
  return (i) => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { ...spring, delay: reduce ? 0 : 0.08 + i * STEP_S, opacity: { ...fade.in, delay: reduce ? 0 : 0.08 + i * STEP_S } }
  })
}
const caption = { fontSize: type2.xs, color: color.label } as const

/** The first up-next lesson (readSkillMap already checked its optional cached id and minutes). */
type Next = SkillNext
const readNext = (card: CompleteCard): Next | undefined => card.map?.next[0]

/** The lesson's steps as this window saw them: positions, titles and states (skipped is never passed). */
function useSteps(): Array<{ id: string; title: string; state: StatusState }> {
  const key = useLesson(
    useShallow((s) => ({
      ids: s.steps.map((x) => x.id).join('\u0001'),
      titles: s.steps.map((x) => x.title).join('\u0001'),
      passed: s.passed.join('\u0001'),
      skipped: s.skipped.join('\u0001')
    }))
  )
  return useMemo(() => {
    if (!key.ids) return []
    const ids = key.ids.split('\u0001')
    const titles = key.titles.split('\u0001')
    const passed = new Set(key.passed ? key.passed.split('\u0001') : [])
    const skipped = new Set(key.skipped ? key.skipped.split('\u0001') : [])
    return ids.map((id, i) => ({ id, title: titles[i] ?? '', state: skipped.has(id) ? 'skipped' : passed.has(id) ? 'passed' : 'next' }))
  }, [key])
}

/** The counts: the engine's result when it adds up, else this lesson's own events. Undefined when there are none. */
function useCounts(result?: LessonResult): LessonResult | undefined {
  const steps = useSteps()
  return useMemo(() => {
    if (result) return result
    if (!steps.length) return undefined
    return { passed: steps.filter((s) => s.state === 'passed').length, skipped: steps.filter((s) => s.state === 'skipped').length, total: steps.length }
  }, [result, steps])
}

function countLine(c: LessonResult): string {
  return `${c.passed} of ${c.total} passed${c.skipped ? `, ${c.skipped} skipped` : ''}`
}

/**
 * The number the learner's own run printed (the newest metric series, never the tutorial's run): first and last
 * point under the metric's own name. Else the trained network's loss frames. Undefined when neither exists.
 */
function useRunNumber(): { label: string; value: string } | undefined {
  const { name, series } = useSeries()
  const trained = useComplete((s) => s.trained)
  const net = useComplete((s) => s.net)
  return useMemo(() => {
    const pts = series?.run.points
    if (pts?.length && name) {
      const a = pts[0].value
      const b = pts[pts.length - 1].value
      return { label: `Your run's ${name}`, value: pts.length > 1 && a !== b ? `${plain(a)} → ${plain(b)}` : plain(b) }
    }
    const s = lossStat(trained?.frames ?? []) ?? (net ? lossStat(net.frames) : undefined)
    if (!s) return undefined
    return { label: s.epochs ? `Loss over ${s.epochs.toLocaleString('en-US')} epochs` : 'Loss', value: s.from !== undefined ? `${plain(s.from)} → ${plain(s.to)}` : plain(s.to) }
  }, [series, name, trained, net])
}

function Header(): ReactNode {
  return (
    <div className="flex items-center justify-between" style={{ height: 28 }}>
      <div className="flex items-center gap-[8px]">
        <MiyagiMark size={18} />
        <MiyagiWordmark height={15} className="h-[15px] w-auto" />
      </div>
      <div className="flex items-center gap-[8px]">
        <Keycap k="dismiss" size="sm" />
        <CloseButton />
      </div>
    </div>
  )
}

function Result({ card, recap }: { card: CompleteCard; recap: boolean }): ReactNode {
  const run = useRunNumber()
  const lead = resultLead(card.title, recap)
  if (!lead && !run && !card.body) return null
  return (
    <div data-complete-result className="flex flex-col gap-[4px]" style={{ padding: 16, borderRadius: radius2.chip, background: surface.row, boxShadow: `inset 0 0 0 1px ${fill.chipBorder}` }}>
      {lead && <span style={caption}>{lead}</span>}
      {run && (
        <div className="flex items-baseline justify-between gap-[12px]" data-complete-loss>
          <span className="min-w-0 truncate font-semibold" style={{ fontSize: type2.sm, color: color.text }}>
            {run.label}
          </span>
          <span className="shrink-0 font-semibold" style={{ fontFamily: font.mono, fontSize: 22, letterSpacing: '-0.01em', color: color.text, ...tab }}>
            {run.value}
          </span>
        </div>
      )}
      {card.body && (
        <span style={{ ...caption, lineHeight: '16px', textWrap: 'pretty' }}>
          <CodeText text={card.body} />
        </span>
      )}
    </div>
  )
}

function Steps({ counts, from = 0, compact = false }: { counts?: LessonResult; from?: number; compact?: boolean }): ReactNode {
  const all = useSteps()
  // Compact (inside the lesson panel, whose header already shows every step's dot): only the steps that did not pass.
  const steps = compact ? all.filter((s) => s.state !== 'passed') : all
  const enter = useEnter()
  // Compact and every step passed: the hero's line already says "6 of 6 passed".
  if (compact && !steps.length) return null
  if (!steps.length && !counts) return null
  return (
    <div className="flex flex-col gap-[4px]" data-complete-steps>
      <div className="mb-[4px] flex items-baseline justify-between">
        <span className="font-semibold" style={caption}>
          Steps
        </span>
        {counts && (
          <span style={{ ...caption, ...tab }} data-complete-count>
            {countLine(counts)}
          </span>
        )}
      </div>
      {steps.length > 0 && (
        <ol className="m-0 flex list-none flex-col p-0">
          {steps.map((s, i) => (
            <motion.li
              key={s.id}
              data-complete-step={s.state}
              className="flex shrink-0 items-center gap-[12px]"
              style={{ height: 24, fontSize: type2.sm, color: s.state === 'passed' ? color.text : color.label }}
              {...enter(from + Math.min(i, ROWS - 1))}
            >
              <StatusGlyph state={s.state} size={16} still />
              <span className="min-w-0 truncate">{s.title}</span>
            </motion.li>
          ))}
        </ol>
      )}
    </div>
  )
}

/**
 * The track's mastered skills, up to four chips, then "and N more". The skills THIS lesson taught (node.lesson, not in
 * the contract yet: Core request in agents/progress.md) come first and carry a quiet "new" tag, so the card says which
 * skill leveled up. Without the flag the order is the track's own and nothing is tagged (never a guess).
 */
const SKILL_CHIPS = 4
/** On a short screen (the middle would scroll): one row, the first chip (this lesson's own when tagged) and "and N more". */
const TIGHT_CHIPS = 1
function Skills({ card }: { card: CompleteCard }): ReactNode {
  const tight = useContext(Tight)
  const map = card.map
  if (!map) return null
  const all = map.nodes.filter((n) => n.state === 'mastered')
  if (!all.length) return null
  const mastered = [...all.filter((n) => n.lesson), ...all.filter((n) => !n.lesson)]
  const shown = mastered.slice(0, tight ? TIGHT_CHIPS : SKILL_CHIPS)
  const more = mastered.length - shown.length
  return (
    <div className="flex flex-col gap-[8px]" data-complete-skills>
      <div className="flex items-baseline justify-between gap-[12px]">
        <span className="min-w-0 truncate font-semibold" style={caption}>
          {map.track ? `Skills in ${map.track}` : 'Skills'}
        </span>
      </div>
      <div className={tight ? 'flex min-w-0 flex-nowrap gap-[6px]' : 'flex flex-wrap gap-[6px]'} data-complete-skills-tight={tight || undefined}>
        {shown.map((n) => (
          <span
            key={n.id}
            title={tight ? `${n.label}${n.detail ? `: ${n.detail}` : ''}` : n.detail}
            className={tight ? 'flex h-[26px] min-w-0 shrink items-center gap-[6px]' : 'flex h-[26px] max-w-full items-center gap-[6px]'}
            style={{ padding: '0 10px 0 0', fontSize: type2.xs, color: color.text }}
          >
            <StatusGlyph state="passed" size={14} />
            <span className="truncate">{n.label}</span>
            {n.lesson && (
              <span className="shrink-0" style={{ fontSize: type2.micro, color: color.label }} data-complete-new>
                new
              </span>
            )}
          </span>
        ))}
        {more > 0 && (
          <span className="flex h-[26px] shrink-0 items-center whitespace-nowrap" style={{ padding: '0 4px', fontSize: type2.xs, color: color.label }}>
            and {more} more
          </span>
        )}
      </div>
    </div>
  )
}

function NextUp({ next }: { next: Next }): ReactNode {
  return (
    <div className="flex flex-col gap-[8px]" data-complete-next>
      <span className="font-semibold" style={caption}>
        Next up
      </span>
      <div className="flex items-center gap-[12px]" style={{ padding: '12px 14px', borderRadius: radius2.card, boxShadow: `inset 0 0 0 1px ${surface.border}` }}>
        <div className="flex min-w-0 flex-col gap-[2px]">
          <span className="truncate font-semibold" style={{ fontSize: type2.md, color: color.text }} title={next.goal}>
            {next.title}
          </span>
          {next.estMinutes && <span style={caption}>About {next.estMinutes} min</span>}
        </div>
      </div>
    </div>
  )
}

/**
 * How the skill graph's NEXT starts: its saved lesson (library.start), else its goal (a new lesson, never in the browser
 * stage). Undefined when it can't start from here.
 */
function usePickStart(pick?: SkillGraphPick): (() => void) | undefined {
  const cached = useCapability('library.start')
  if (!pick) return undefined
  if (pick.libraryId && cached) return () => startCached(pick.libraryId!)
  if (pick.goal && engineMode() !== 'inline') return () => startLesson(pick.goal!)
  return undefined
}

/**
 * The pick leads (it is the card's one primary) when it can start, or when there is no next lesson to start instead
 * (it then shows disabled). Panel and Actions both use this one check, so Next up hides only when the pick leads and
 * a "Start next lesson" button always has its Next up row.
 */
function leadPick(pick: SkillGraphPick | undefined, pickStart: (() => void) | undefined, next: Next | undefined): SkillGraphPick | undefined {
  return pick && (pickStart || !next) ? pick : undefined
}

function Actions({ next, pick, pickStart, partLabel }: { next?: Next; pick?: SkillGraphPick; pickStart?: () => void; partLabel?: string }): ReactNode {
  const ending = useComplete((s) => s.ending)
  const cached = useCapability('library.start')
  if (partLabel)
    return (
      <div className="flex items-center gap-[8px]">
        <div style={{ width: 104 }} className="shrink-0">
          <QuietButton label="Done" size="lg" block busy={ending} onClick={endLesson} />
        </div>
        <div className="min-w-0 flex-1" data-complete-next-part>
          <FitPrimary label={partLabel} onClick={continueNextPart} />
        </div>
      </div>
    )
  if (pick)
    return (
      <div className="flex items-center gap-[8px]">
        <div style={{ width: 104 }} className="shrink-0">
          <QuietButton label="Done" size="lg" block busy={ending} onClick={endLesson} />
        </div>
        <div className="min-w-0 flex-1" data-complete-skill-next={pick.skillId}>
          <FitPrimary label={nextLabel(pick)} disabled={!pickStart} why={pickStart ? pick.why : 'miyagi can’t start this lesson from here yet'} onClick={() => pickStart?.()} />
        </div>
      </div>
    )
  if (!next) return <PrimaryButton label="Done" size="lg" block busy={ending} onClick={endLesson} />
  // A cached lesson starts with zero model calls; a goal builds a new lesson, which the browser stage never does.
  const start = next.id && cached ? () => startCached(next.id!) : engineMode() !== 'inline' ? () => startLesson(next.goal) : undefined
  return (
    <div className="flex items-center gap-[8px]">
      <div style={{ width: 104 }} className="shrink-0">
        <QuietButton label="Done" size="lg" block busy={ending} onClick={endLesson} />
      </div>
      <div className="min-w-0 flex-1">
        <FitPrimary label="Start next lesson" disabled={!start} why={start ? next.goal : 'miyagi can’t start this lesson from here yet'} onClick={() => start?.()} />
      </div>
    </div>
  )
}

/** The lg primary's text: 15 px / 600 in the app face, 24 px padding each side. */
const PRIMARY_FONT = `600 ${type2.body}px ${font.ui}`
const PRIMARY_PAD = 48
let canvas: HTMLCanvasElement | undefined
function textWidth(s: string): number | undefined {
  if (typeof document === 'undefined') return undefined
  canvas ??= document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.font = PRIMARY_FONT
  return ctx.measureText(s).width
}

/**
 * The one primary, its label fitted to the room it has (fit.ts): "Next: Learning rate & optimizers (Adam)" in a 248 px
 * button reads "Next: Learning rate" instead of "xt: Learning rate & optimizers (Ada" (Michael, Nov 28). The tooltip
 * keeps the full label.
 */
function FitPrimary({ label, disabled, why, onClick }: { label: string; disabled?: boolean; why?: string; onClick: () => void }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  // Fit again once the app face has loaded: a fallback font measured first could fit the label too wide.
  const [, setFonts] = useState(0)
  useEffect(() => {
    let on = true
    void document.fonts?.ready.then(() => on && setFonts((n) => n + 1))
    return () => {
      on = false
    }
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = (): void => setW(el.clientWidth)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const room = w - PRIMARY_PAD
  const shown = w ? fitLabel(label, (s) => { const m = textWidth(s); return m === undefined ? fitsChars(room)(s) : m <= room }) : label
  const title = shown === label ? why : why ? `${label}. ${why}` : label
  return (
    <div ref={ref} className="min-w-0" data-complete-primary={shown === label ? 'full' : 'fitted'}>
      <PrimaryButton label={shown} size="lg" block disabled={disabled} title={title} onClick={onClick} />
    </div>
  )
}

/** The island card (the fallback when no lesson panel is open). */
export function CompletePanel(): ReactNode {
  return <CompleteBody where="island" />
}

export function CompleteBody({ where }: { where: 'island' | 'panel' }): ReactNode {
  const inPanel = where === 'panel'
  const live = useComplete((s) => s.card)
  // In the panel the screen fades out after the card closes (Esc, Back): it keeps the last card while it leaves,
  // instead of going blank under the incoming screen.
  const last = useRef(live)
  if (live) last.current = live
  const card = inPanel ? (live ?? last.current) : live
  const lessonTitle = useLesson((s) => s.lesson?.title)
  const counts = useCounts(card?.result)
  const overlayW = panelWidth(useOverlayWidth((s) => s.w))
  const enter = useEnter()
  // The blocks after the step rows wait for the last visible row, so the replay reads top to bottom.
  const rows = useSteps().length
  const after = 4 + Math.min(rows, ROWS)
  const room = useRoom((s) => s.h)
  const recap = useLessonRecap(!!card, card?.result?.lessonId)
  const pickStart = usePickStart(recap?.next)
  if (!card) return null
  // Green only when every counted step passed; no counts, a skip or a missed pass all get the plain ring.
  const clean = !!counts && counts.skipped === 0 && counts.passed >= counts.total
  // The panel's header already names the lesson: its hero line carries the count instead.
  const subtitle = inPanel ? (counts ? countLine(counts) : '') : card.result?.title || lessonTitle || card.map?.track || ''
  const minutes = card.result?.minutes
  const next = readNext(card)
  const pick = leadPick(recap?.next, pickStart, next)
  return (
    <section
      aria-label="Lesson complete"
      data-complete={inPanel ? 'panel-body' : 'panel'}
      className="flex flex-col"
      style={inPanel ? { width: '100%', padding: PANEL_PAD, gap: 20 } : { width: overlayW, maxHeight: Math.min(room, ISLAND_MAX_H), padding: PAD, gap: 20 }}
    >
      <div className="flex shrink-0 flex-col" style={{ gap: 20 }}>
        {!inPanel && <Header />}
        {/* Overlay round: the check sits beside the title (it was a 40 px glyph on its own line), so the card is shorter. */}
        <div className="flex flex-col gap-[6px]">
          <div className="flex items-center gap-[10px]">
            <StatusGlyph state={clean ? 'passed' : 'skipped'} size={26} />
            <motion.h1 className="m-0 font-semibold" style={{ fontSize: 22, lineHeight: '28px', letterSpacing: '-0.01em', color: color.text }} data-complete-head {...enter(0)}>
              {clean ? 'Lesson complete' : 'Lesson finished'}
            </motion.h1>
          </div>
          {(subtitle || minutes) && (
            <motion.p className="m-0" style={{ fontSize: type2.sm, lineHeight: '18px', color: color.label, ...tab }} {...enter(1)}>
              {[subtitle, minutes ? `${minutes} min` : ''].filter(Boolean).join(' · ')}
            </motion.p>
          )}
        </div>
      </div>
      <Middle room={room} still={inPanel}>
        <motion.div className="empty:hidden" {...enter(2)}>
          <Result card={card} recap={!!recap} />
        </motion.div>
        <motion.div className="empty:hidden" {...enter(3)}>
          <Steps counts={counts} from={4} compact={inPanel} />
        </motion.div>
        {recap ? (
          <motion.div {...enter(after)}>
            <LessonRecap recap={recap} from={after} />
          </motion.div>
        ) : (
          <motion.div className="empty:hidden" {...enter(after)}>
            <Skills card={card} />
          </motion.div>
        )}
        {next && !pick && (
          <motion.div {...enter(after + 1)}>
            <NextUp next={next} />
          </motion.div>
        )}
      </Middle>
      <motion.div className="shrink-0" {...enter(after + 2)}>
        <Actions next={next} pick={pick} pickStart={pickStart} partLabel={card.nextPartLabel} />
      </motion.div>
    </section>
  )
}

/** The middle is short on room: blocks show their compact form. */
const Tight = createContext(false)

/** The entrance replay is over by then (the last block starts at 0.08 + (6 + ROWS) * STEP_S s, then springs in). */
const SETTLE_MS = 1400

/** How far the edge fade reaches when the middle scrolls. */
const FADE = 28
const thinScroll = { scrollbarWidth: 'thin', scrollbarColor: `${fill.track} transparent` } as CSSProperties
/** A mask (alpha only, no color): the edge that hides more fades out. */
function fadeMask(top: boolean, bottom: boolean): string | undefined {
  if (!top && !bottom) return undefined
  const start = top ? `transparent 0, black ${FADE}px` : 'black 0'
  const end = bottom ? `black calc(100% - ${FADE}px), transparent 100%` : 'black 100%'
  return `linear-gradient(to bottom, ${start}, ${end})`
}

/**
 * The card's middle (result, steps, skills, next up). On a short screen it scrolls on its own, between the hero and the
 * actions, so Done / Start next lesson never leave the screen (round 3 review: an 8-step lesson with skills ran past
 * 900 px and the overlay clipped the primary).
 */
function Middle({ room, still, children }: { room: number; still?: boolean; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ top: false, bottom: false })
  // Tight: the full middle didn't fit, so Skills folds to one row. Sticky until the room changes, so folding (which
  // makes it fit) never unfolds it again in a loop.
  const [tight, setTight] = useState(false)
  useEffect(() => setTight(false), [room])
  const measure = useCallback((): void => {
    const el = ref.current
    if (!el) return
    const top = el.scrollTop > 1
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
    if (el.scrollHeight > el.clientHeight + 1) setTight(true)
    setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }))
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    for (const c of Array.from(el.children)) ro.observe(c)
    return () => ro.disconnect()
  }, [measure])
  // Folding Skills changes the middle's height after the observers above fired, and the entrance's y offsets add
  // overflow that no resize reports when they settle: look again next frame and once the replay is over.
  useLayoutEffect(() => {
    measure()
    const raf = requestAnimationFrame(measure)
    const late = setTimeout(measure, SETTLE_MS)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(late)
    }
  }, [tight, measure])
  // Inside the lesson panel the panel's own body scrolls: the middle is a plain column.
  if (still)
    return (
      <div data-complete-middle className="flex flex-col" style={{ gap: 20 }}>
        {children}
      </div>
    )
  const scrolls = edges.top || edges.bottom
  const mask = fadeMask(edges.top, edges.bottom)
  return (
    <div
      ref={ref}
      data-complete-middle
      data-overflow={scrolls ? [edges.top && 'top', edges.bottom && 'bottom'].filter(Boolean).join(' ') : undefined}
      // Focusable only while it scrolls, so a keyboard learner can read the rest with the arrow keys.
      tabIndex={scrolls ? 0 : undefined}
      aria-label={scrolls ? 'Lesson summary' : undefined}
      className="flex min-h-0 flex-col overflow-y-auto"
      style={{ gap: 20, ...thinScroll, maskImage: mask, WebkitMaskImage: mask }}
      onScroll={measure}
    >
      <Tight.Provider value={tight}>{children}</Tight.Provider>
    </div>
  )
}

/**
 * Feature: lesson-card. The card itself (Michael, Nov 28: "click a lesson, a small, beautiful card tells you everything
 * about it"), centered over the home window on the plan dialogs' dim:
 *
 *   head     the plan it belongs to ("Intro to C · lesson 6 of 10", a link to the plan) or where it came from; the title;
 *            one line of what you'll build
 *   facts    Passes when · Grows (chips) · Needs (done, or not yet) · Works in (the app's icon) · Source · Length ·
 *            Progress · Up next. A fact with no data is left out, never guessed.
 *   steps    the step names, folded to the first three with "All steps"
 *   actions  ONE white primary (Start lesson / Continue lesson / Start again, the row's own start), then quiet ones:
 *            Open video (only with a video; opens in the browser, never plays here) and Restart (the lesson menu's
 *            reset, two taps). Add to playlist waits for #318's playlists (AddToPlaylistSlot renders nothing).
 *
 * Tokens only (core/theme.ts, core/ui/motion.ts), so Adrian's MIC-116 color and motion tokens restyle it in one place.
 * Green only for passed (a finished lesson, a done prerequisite); "not yet" has no hue. Draws the view model from
 * model.ts and nothing lesson-specific.
 */
import { motion, type TargetAndTransition, type Transition } from 'motion/react'
import { ArrowUpRight, Check, ChevronRight, Play, RotateCcw, SquarePlay, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { color, copy, elevation, fill, highlight, radius2, scrim, surface, type2 } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { enter, fade } from '../../core/ui/motion'
import { AppIcon } from '../apps/ui'
import { Ring } from '../library/motion'
import { Skeleton } from '../library/parts'
import { MENU_COPY, tapOutcome } from '../library/menuOptions'
import { SkillChip } from '../plans/ui'
import { MiyagiMark } from '../../core/ui/Mark'
import { dayLabel, foldSteps, progressLine, sizeLine, type CardNeed, type CardSource, type LessonCardView, type LessonRef } from './model'

/** The dialog's title id (one card at a time). */
export const TITLE_ID = 'lesson-card-title'
const LINE_ID = 'lesson-card-line'

const meta: CSSProperties = { fontSize: type2.sm, lineHeight: '18px', color: color.label, fontVariantNumeric: 'tabular-nums' }
const value: CSSProperties = { fontSize: type2.md, lineHeight: '20px', color: color.text, minWidth: 0 }
const hair = `1px solid ${color.hairline}`
/** The quiet text controls' look (All steps, the plan link, Up next): the rows' hover fill (CardStyle) and the focus ring. */
const textControl = 'mg-lc-text cursor-pointer border-0 outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid'

/** The text controls' hover fill on the tint fade, their radius the control radius: tokens only (core/theme, motion). */
const TEXT_TINT = `background-color ${fade.tint.duration}s cubic-bezier(${fade.tint.ease.join(',')})`
function CardStyle(): ReactNode {
  return <style>{`.mg-lc-text{background:transparent;border-radius:${radius2.control}px;transition:${TEXT_TINT}}.mg-lc-text:hover{background:${surface.rowHover}}`}</style>
}

/** The card's frame: one look for the card, its skeleton and the gone line. */
const frame: CSSProperties = { borderRadius: radius2.panel, background: surface.sheet, boxShadow: `${highlight.top}, inset 0 0 0 1px ${surface.border}, ${elevation.overlay}`, color: color.text }

/**
 * The dim behind the card. A press on the dim itself (not on the card) closes it: click-outside. Hook-free, so the
 * rule is tested by calling it. data-no-drag: the window's drag strip under it must not eat the click.
 */
export function Scrim({ onClose, children }: { onClose: () => void; children?: ReactNode }): ReactNode {
  return (
    <motion.div
      data-lesson-card-scrim
      data-no-drag
      className="fixed inset-0 z-40 flex items-center justify-center"
      style={{ padding: 24, background: scrim.spotlight }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: fade.slow }}
      exit={{ opacity: 0, transition: fade.out }}
      onMouseDown={(e: { target: unknown; currentTarget: unknown }) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {children}
    </motion.div>
  )
}

/** The card's arrival: a small rise and a fade on the house spring; with Reduce Motion, the fade alone. */
export function cardMotion(reduced: boolean): { initial: TargetAndTransition; animate: TargetAndTransition; exit: TargetAndTransition; transition: Transition } {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 },
    animate: reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 },
    exit: reduced ? { opacity: 0, transition: fade.out } : { opacity: 0, y: 4, scale: 0.98, transition: fade.out },
    transition: enter()
  }
}

/** #318 (Library playlists) adds "Add to playlist" here once its API is on main. Until then: nothing, no dead button. */
export function AddToPlaylistSlot(): null {
  return null
}

export type CardProps = {
  view: LessonCardView
  reduced: boolean
  /** It takes the skeleton's place: no second rise. */
  settled?: boolean
  busy: boolean
  /** Another lesson is starting (one start at a time). */
  blocked?: boolean
  /** A failed start of this lesson (fixed copy from the library store). */
  error?: string
  /** The steps are on their way (the preview was asked for). */
  loadingSteps?: boolean
  /** The plan link goes nowhere new: this plan's page is the one under the card. */
  onPlanPage?: boolean
  canReset: boolean
  onClose: () => void
  onStart: () => void
  onOpenSource?: (url: string, kind: CardSource['kind']) => void
  onPlan: (planId: string) => void
  onOpenRef: (ref: LessonRef) => void
  /** Restart: the lesson menu's reset. Resolves to an error line, or undefined when it worked. */
  onReset: () => Promise<string | undefined>
  boxRef?: Ref<HTMLDivElement>
}

export function LessonCard(p: CardProps): ReactNode {
  const { view } = p
  const m = cardMotion(p.reduced)
  return (
    <motion.div
      ref={p.boxRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={TITLE_ID}
      aria-describedby={view.build ? LINE_ID : undefined}
      data-lesson-card={view.key}
      className="flex w-full flex-col overflow-hidden"
      style={{ ...frame, maxWidth: 560, maxHeight: '100%' }}
      initial={p.settled ? false : m.initial}
      animate={m.animate}
      exit={m.exit}
      transition={m.transition}
    >
      <CardStyle />
      <Head {...p} />
      <div data-lesson-card-body className="min-h-0 flex-1 overflow-y-auto" style={{ padding: '18px 24px 20px', scrollbarWidth: 'thin', scrollbarColor: `${fill.track} transparent` }}>
        <Facts {...p} />
        <Steps key={view.key} steps={view.steps} loading={!!p.loadingSteps && !view.steps} />
      </div>
      <Actions key={view.key} {...p} />
    </motion.div>
  )
}

function Head({ view, onClose, onPlan, onPlanPage }: CardProps): ReactNode {
  const k = view.kicker
  return (
    <div className="flex shrink-0 flex-col" style={{ padding: '18px 16px 0 24px' }}>
      <div className="flex items-center justify-between" style={{ gap: 12, minHeight: 28 }}>
        {k?.planId && !onPlanPage ? (
          <button type="button" data-lesson-card-plan onClick={() => onPlan(k.planId!)} className={`inline-flex min-w-0 items-center gap-[2px] ${textControl}`} style={{ ...meta, padding: '2px 6px', margin: '-2px -6px', outlineColor: color.text }}>
            <span className="truncate">{k.text}</span>
            <ChevronRight aria-hidden size={14} strokeWidth={1.8} className="shrink-0" />
          </button>
        ) : (
          <span className="truncate" style={meta}>
            {k?.text ?? ''}
          </span>
        )}
        <CloseButton onClose={onClose} />
      </div>
      <h2 id={TITLE_ID} className="m-0" style={{ marginTop: 4, paddingRight: 8, fontSize: type2.xl, lineHeight: '26px', fontWeight: 650, letterSpacing: '-0.3px', color: color.text }}>
        {view.title}
      </h2>
      {view.build && (
        <p id={LINE_ID} className="m-0" style={{ marginTop: 6, paddingRight: 8, fontSize: type2.md, lineHeight: '20px', color: color.label }}>
          {view.build}
        </p>
      )}
    </div>
  )
}

function CloseButton({ onClose }: { onClose: () => void }): ReactNode {
  return (
    <button
      type="button"
      data-lesson-card-close
      aria-label="Close"
      title="Close"
      onClick={onClose}
      className="mg-press grid shrink-0 cursor-pointer place-items-center outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
      style={{ width: 28, height: 28, borderRadius: radius2.control, background: fill.clear, border: 0, padding: 0, color: color.label, outlineColor: color.text }}
    >
      <X aria-hidden size={16} strokeWidth={1.8} />
    </button>
  )
}

/** A green disc with an ink tick: passed (a finished lesson, a done prerequisite). */
function PassMark({ size = 16 }: { size?: number }): ReactNode {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size, borderRadius: radius2.round, background: color.green, color: color.onGreen }}>
      <Check size={Math.round(size * 0.7)} strokeWidth={3} />
    </span>
  )
}

/** Not yet: a hollow ring, no hue. */
function Hollow({ size = 14 }: { size?: number }): ReactNode {
  return <span aria-hidden className="inline-block shrink-0" style={{ width: size, height: size, borderRadius: radius2.round, boxShadow: `inset 0 0 0 1.5px ${fill.ring}` }} />
}

function Need({ need }: { need: CardNeed }): ReactNode {
  return (
    // The icons are aria-hidden; the visible words (plus a hidden ", done") carry the state for screen readers.
    <span data-lesson-card-need={need.done ? 'done' : 'not-yet'} className="inline-flex items-center whitespace-nowrap" style={{ gap: 6, fontSize: type2.md, lineHeight: '20px', color: color.text }}>
      {need.done ? <PassMark size={14} /> : <Hollow />}
      <span>{need.label}</span>
      {need.done ? (
        <span className="sr-only">, done</span>
      ) : (
        <span style={{ ...meta, color: color.faint }}>
          <span className="sr-only">, </span>not yet
        </span>
      )}
    </span>
  )
}

function SourceValue({ source }: { source: CardSource }): ReactNode {
  if (source.kind === 'miyagi')
    return (
      <span className="inline-flex items-center" style={{ gap: 8 }}>
        <MiyagiMark size={14} />
        written by {copy.name}
      </span>
    )
  if (source.kind === 'by') return <span>by {source.name}</span>
  const text = source.kind === 'video' ? [source.title, source.channel].filter(Boolean).join(' · ') : [source.site, source.author].filter(Boolean).join(' · ')
  return (
    <span className="flex min-w-0 items-center" style={{ gap: 8 }} title={text}>
      {source.kind === 'video' && <SquarePlay aria-hidden size={15} strokeWidth={1.6} className="shrink-0" style={{ color: color.label }} />}
      <span className="truncate">{text}</span>
    </span>
  )
}

function Facts({ view, onOpenRef }: CardProps): ReactNode {
  const size = sizeLine(view)
  const progress = progressLine(view.progress, (at) => dayLabel(at))
  const going = view.progress.state === 'in_progress' && view.progress.step && view.progress.total ? view.progress : undefined
  const rows: Array<[string, ReactNode]> = []
  if (view.passes) rows.push(['Passes when', <span key="v">{view.passes}</span>])
  if (view.grows.length)
    rows.push([
      'Grows',
      <span key="v" className="flex flex-wrap" style={{ gap: 6 }}>
        {view.grows.map((s) => (
          <SkillChip key={s.id} skill={s}>
            {s.label}
          </SkillChip>
        ))}
      </span>
    ])
  if (view.needs.length)
    rows.push([
      'Needs',
      <span key="v" className="flex flex-wrap" style={{ columnGap: 14, rowGap: 4 }}>
        {view.needs.map((n) => (
          <Need key={n.id} need={n} />
        ))}
      </span>
    ])
  if (view.app)
    rows.push([
      'Works in',
      <span key="v" className="inline-flex items-center" style={{ gap: 8 }}>
        {view.app.icon && <AppIcon id={view.app.icon} size={15} style={{ color: color.label }} />}
        {view.app.label}
      </span>
    ])
  if (view.source) rows.push(['Source', <SourceValue key="v" source={view.source} />])
  if (size) rows.push(['Length', <span key="v">{size}</span>])
  rows.push([
    'Progress',
    <span key="v" data-lesson-card-progress={view.progress.state} className="inline-flex items-center" style={{ gap: 10 }}>
      {view.progress.state === 'finished' && <PassMark />}
      {going && (
        <span role="img" aria-hidden className="relative block shrink-0 overflow-hidden" style={{ width: 56, height: 3, borderRadius: radius2.round, background: fill.track }}>
          <span className="absolute inset-y-0 left-0 block" style={{ width: `${((going.step! - 1) / going.total!) * 100}%`, background: color.text, borderRadius: radius2.round }} />
        </span>
      )}
      {progress}
    </span>
  ])
  if (view.next) {
    const n = view.next
    rows.push([
      'Up next',
      n.ref ? (
        <button key="v" type="button" data-lesson-card-next onClick={() => onOpenRef(n.ref!)} className={`inline-flex max-w-full items-center gap-[2px] text-left ${textControl}`} style={{ ...value, padding: '0 6px', margin: '0 -6px', outlineColor: color.text }}>
          <span className="truncate">{n.title}</span>
          <ChevronRight aria-hidden size={14} strokeWidth={1.8} className="shrink-0" style={{ color: color.faint }} />
        </button>
      ) : (
        <span key="v">{n.project ? `The project · ${n.title}` : n.title}</span>
      )
    ])
  }
  return (
    <dl className="m-0 grid" style={{ gridTemplateColumns: '108px minmax(0,1fr)', columnGap: 16, rowGap: 12, alignItems: 'start' }}>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt style={{ ...meta, lineHeight: '20px', fontSize: type2.sm }}>{k}</dt>
          <dd className="m-0 flex min-w-0" style={value}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Steps({ steps, loading }: { steps?: string[]; loading: boolean }): ReactNode {
  const [all, setAll] = useState(false)
  if (loading)
    return (
      <div aria-hidden className="flex flex-col" style={{ marginTop: 22, gap: 12 }}>
        <Skeleton h={10} w={64} />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} h={12} w={`${78 - i * 14}%`} />
        ))}
      </div>
    )
  if (!steps?.length) return null
  const fold = foldSteps(steps, all)
  return (
    <section aria-label="Steps" style={{ marginTop: 22 }}>
      <h3 className="m-0" style={{ ...meta, fontWeight: 500, marginBottom: 4 }}>
        Steps
      </h3>
      <ol className="m-0 list-none p-0">
        {fold.rows.map((t, i) => (
          <li key={`${i}-${t}`} className="flex items-baseline" style={{ gap: 12, padding: '7px 0', borderBottom: i === fold.rows.length - 1 ? 0 : hair }}>
            <span className="shrink-0 text-right" style={{ ...meta, width: 16 }}>
              {i + 1}
            </span>
            <span className="min-w-0 flex-1 truncate" title={t} style={value}>
              {t}
            </span>
          </li>
        ))}
      </ol>
      {(fold.hidden > 0 || all) && (
        <button type="button" data-lesson-card-all-steps aria-expanded={all} onClick={() => setAll(!all)} className={textControl} style={{ ...meta, marginTop: 6, marginLeft: 22, height: 28, padding: '0 6px', outlineColor: color.text }}>
          {all ? 'Fewer steps' : `All ${steps.length} steps`}
        </button>
      )}
    </section>
  )
}

/** How long Restart stays armed for its second tap. A copy of library/LessonMenu.tsx ARM_MS: export from menuOptions after #343. */
const ARM_MS = 10_000

function Actions({ view, busy, blocked, error, canReset, onStart, onOpenSource, onReset }: CardProps): ReactNode {
  const a = view.action
  const [armed, setArmed] = useState<number | undefined>()
  const [resetting, setResetting] = useState(false)
  const [line, setLine] = useState<string | undefined>()
  /** The Reset click's count (e.detail, as LessonMenu passes it): QuietButton's onClick gets no event. */
  const tapDetail = useRef(0)
  useEffect(() => {
    if (armed === undefined) return
    const t = setTimeout(() => setArmed(undefined), ARM_MS)
    return () => clearTimeout(t)
  }, [armed])
  const src = view.source
  const openable = src && (src.kind === 'video' || src.kind === 'page') && onOpenSource ? src : undefined
  const restart = canReset && !!view.reset
  const why = line ?? error ?? a.why
  return (
    <div data-lesson-card-actions className="flex shrink-0 flex-col" style={{ padding: '14px 24px 18px', borderTop: hair, gap: 8 }}>
      <div className="flex flex-wrap items-center" style={{ gap: 10 }}>
        <Ring>
          <PrimaryButton label={a.label} icon={Play} busy={busy} disabled={!a.can || (!!blocked && !busy)} onClick={onStart} />
        </Ring>
        {openable && (
          <Ring>
            <QuietButton label={openable.kind === 'video' ? 'Open video' : 'Open page'} title="Opens in your browser" icon={ArrowUpRight} onClick={() => onOpenSource!(openable.url, openable.kind)} />
          </Ring>
        )}
        {restart && (
          <span className="contents" onClickCapture={(e) => void (tapDetail.current = e.detail)}>
            <Ring>
              <QuietButton
                label={armed !== undefined ? MENU_COPY.resetArmed : MENU_COPY.reset}
                icon={RotateCcw}
                busy={resetting}
                onClick={() => {
                  if (resetting) return
                  // The lesson menu's two-tap rule: the first tap arms, a second (not the same double-click) resets.
                  const tap = tapOutcome('reset', armed !== undefined ? 'reset' : undefined, armed ?? 0, Date.now(), tapDetail.current)
                  if (tap === 'ignore') return
                  if (tap === 'arm') {
                    setArmed(Date.now())
                    setLine(undefined)
                    return
                  }
                  setResetting(true)
                  void onReset().then((err) => {
                    setResetting(false)
                    setArmed(undefined)
                    setLine(err)
                  })
                }}
              />
            </Ring>
          </span>
        )}
        <AddToPlaylistSlot />
      </div>
      {why && (
        <span role="status" style={meta}>
          {why}
        </span>
      )}
    </div>
  )
}

type FrameProps = { reduced: boolean; onClose: () => void; boxRef?: Ref<HTMLDivElement> }

/**
 * A saved lesson on its way (its preview asked for, or the list not back yet): the card's frame with the Library's
 * placeholder rows (their pulse stops with Reduce Motion) and Close. No spinner, no button that does nothing.
 */
export function LoadingCard({ reduced, onClose, boxRef }: FrameProps): ReactNode {
  const m = cardMotion(reduced)
  return (
    <motion.div
      ref={boxRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={TITLE_ID}
      aria-busy="true"
      data-lesson-card="loading"
      className="flex w-full flex-col overflow-hidden"
      style={{ ...frame, maxWidth: 560, maxHeight: '100%' }}
      initial={m.initial}
      animate={m.animate}
      exit={m.exit}
      transition={m.transition}
    >
      <div className="flex shrink-0 flex-col" style={{ padding: '18px 16px 0 24px' }}>
        <div className="flex items-center justify-between" style={{ gap: 12, minHeight: 28 }}>
          <Skeleton h={10} w={160} />
          <CloseButton onClose={onClose} />
        </div>
        <h2 id={TITLE_ID} className="sr-only">
          Lesson details
        </h2>
        <div aria-hidden className="flex flex-col" style={{ marginTop: 8, gap: 10 }}>
          <Skeleton h={18} w="52%" />
          <Skeleton h={12} w="70%" />
        </div>
      </div>
      <div aria-hidden className="grid" style={{ padding: '22px 24px 24px', gridTemplateColumns: '108px minmax(0,1fr)', columnGap: 16, rowGap: 14 }}>
        {[64, 48, 72, 40].map((w, i) => (
          <div key={i} className="contents">
            <Skeleton h={10} w={w} />
            <Skeleton h={12} w={`${82 - i * 12}%`} />
          </div>
        ))}
      </div>
    </motion.div>
  )
}

/** The lesson the ref names is gone (a plan removed, a lesson deleted): one calm line and Close. */
export function GoneCard({ reduced, onClose, boxRef }: FrameProps): ReactNode {
  const m = cardMotion(reduced)
  return (
    <motion.div
      ref={boxRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={TITLE_ID}
      data-lesson-card="gone"
      className="flex w-full flex-col"
      style={{ ...frame, maxWidth: 420, padding: '22px 24px 20px', gap: 16 }}
      initial={m.initial}
      animate={m.animate}
      exit={m.exit}
      transition={m.transition}
    >
      <h2 id={TITLE_ID} className="m-0" style={{ fontSize: type2.body, lineHeight: '22px', fontWeight: 600 }}>
        That lesson isn’t here any more.
      </h2>
      <div className="flex">
        <Ring>
          <QuietButton label="Close" onClick={onClose} />
        </Ring>
      </div>
    </motion.div>
  )
}

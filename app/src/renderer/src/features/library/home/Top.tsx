/**
 * Feature: library. Home v4's top: the ask field and the Continue card (Adrian's ui-next mock, `askField` and `contCard`).
 *
 *   Ask       one framed field, the bonsai and "ask miyagi, or paste a YouTube link", the launcher's keycap, and three
 *             suggestion chips inside the same frame (options, so pastels). Typing swaps the keycap for the action.
 *   Continue  the page's one card: a cover, "Step 4 of 7", the lesson, the step, the ONE primary action, and the
 *             lesson's progress as a 3 px edge along the bottom.
 */
import { lessonKeyFor } from '../../plans/Thumb'
import { GrowBar } from '../../plans/Motion'
import { motion } from 'motion/react'
import { riseIn } from '../../../core/ui/motion'
import { ArrowRight, Play } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useLesson } from '../../../core/lesson'
import { useAppearance } from '../../../core/prefs'
import { color, copy, elevation, fill, highlight, layer, surface, tone, type Tone } from '../../../core/theme'
import { Spinner } from '../../../core/ui/atoms'
import { QuietButton } from '../../../core/ui/buttons'
import { Keycap } from '../../../core/ui/Keycap'
import { MiyagiMark } from '../../../core/ui/Mark'
import { groupTracks, nodeStates } from '../../dashboard/model'
import type { DashData } from '../../dashboard/types'
import { readAsk, setAskText, submitAsk, useAsk } from '../homeModel'
import { useLibrary } from '../store'
import { Cover, T } from './bits'
import { IDEAS } from './catalog'
import { downLine, type CoverKind } from './data'
import { useBoot } from '../../errors/startup'

/** The ask field's placeholder on Home (the mock's words; the launcher keeps "ask miyagi anything"). */
export const ASK_PLACEHOLDER = 'ask miyagi, or paste a YouTube link'

const IDEA_TONES: Tone[] = ['sky', 'lilac', 'pink']

/**
 * The chips: the featured lesson (catalog.ts IDEAS, first), then skills the learner is ready for next (every
 * prerequisite mastered, not started), named with their track ("Broadcasting in numpy"). Topped up with general ideas,
 * always three.
 */
export function pickIdeas(data: DashData | undefined, ideas: readonly string[] = IDEAS): Array<{ text: string; tone: Tone }> {
  const mine: string[] = []
  for (const g of groupTracks(data)) {
    const st = nodeStates(g.track)
    const where = g.kicker ?? g.track.track
    for (const s of g.track.skills) {
      if (st[s.id] !== 'available') continue
      const label = s.label.split(String.fromCharCode(96)).join('')
      const text = label.toLowerCase().includes(where.toLowerCase()) ? label : `${label} in ${where}`
      if (!mine.includes(text)) mine.push(text)
    }
  }
  // `ideas`: the quick questions' lessons when the learner answered them (Home), else the catalog's.
  const [lead, ...rest] = ideas.length ? ideas : IDEAS
  return [lead, ...mine.slice(0, 2), ...rest]
    .filter((t, i, all) => all.indexOf(t) === i)
    .slice(0, 3)
    .map((text, i) => ({ text, tone: IDEA_TONES[i] }))
}

/** Puts the caret in Home's ask field, optionally with text in it. */
export function focusAsk(text?: string): void {
  if (text !== undefined) setAskText(text)
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-home-ask] input')?.focus())
}

/** The card surface (Continue): white on the cream pane in light with a soft shadow, a lifted gray with an edge in dark. */
export function useCardSurface(): { background: string; boxShadow: string } {
  const light = useAppearance() === 'light'
  return { background: layer.overlay.background, boxShadow: [highlight.topSoft, `inset 0 0 0 1px ${surface.border}`, light ? elevation.raised : ''].filter(Boolean).join(', ') }
}

/** How many of a row's children fit on one line (the mock keeps the chips on one row; the rest are left out). */
function useFits(row: RefObject<HTMLDivElement | null>, key: string): number {
  const [fits, setFits] = useState(99)
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const measure = (): void => {
      const kids = Array.from(el.children) as HTMLElement[]
      const right = el.clientWidth - parseFloat(getComputedStyle(el).paddingRight || '0')
      let n = 0
      for (const k of kids) {
        if (k.offsetLeft + k.offsetWidth > right + 0.5) break
        n++
      }
      setFits(Math.max(1, n))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    for (const k of Array.from(el.children)) ro.observe(k)
    void document.fonts?.ready.then(measure)
    return () => ro.disconnect()
  }, [row, key])
  return fits
}

export function Ask({ ideas }: { ideas: Array<{ text: string; tone: Tone }> }): ReactNode {
  const ask = useAsk()
  const items = useLibrary((s) => s.items)
  const canStart = useLibrary((s) => s.caps.start)
  const connected = useLesson((s) => s.connected)
  const boot = useBoot()
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const chips = useRef<HTMLDivElement>(null)
  const fits = useFits(chips, ideas.map((t) => t.text).join('|'))
  const read = readAsk(ask.text, items, canStart)
  const go = (): void => {
    if (!submitAsk(connected) && !useAsk.getState().sending) input.current?.focus()
  }
  const actionLabel = read.kind === 'link' ? (read.match ? 'Start lesson' : 'Build lesson') : 'Teach me'
  return (
    <section
      aria-label="Learn something new"
      data-home-ask
      style={{ borderRadius: 12, background: layer.overlay.background, boxShadow: `inset 0 0 0 ${focused ? 2 : 1}px ${focused ? color.label : fill.chipBorder}`, transition: 'box-shadow 140ms ease' }}
    >
      <form
        className="flex cursor-text items-center gap-[10px]"
        style={{ height: 48, padding: '0 10px 0 14px' }}
        onClick={() => input.current?.focus()}
        onSubmit={(e) => {
          e.preventDefault()
          go()
        }}
      >
        <span aria-hidden className="flex shrink-0">
          <MiyagiMark size={18} />
        </span>
        <input
          ref={input}
          aria-label={ASK_PLACEHOLDER}
          placeholder={ASK_PLACEHOLDER}
          autoComplete="off"
          spellCheck={false}
          value={ask.text}
          disabled={!!ask.sending}
          onChange={(e) => setAskText(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="min-w-0 flex-1 self-stretch bg-transparent outline-none placeholder:text-[var(--c-faint)]"
          style={{ fontSize: 15, color: color.text }}
        />
        {read.kind === 'idle' ? (
          <span className="flex shrink-0 items-center" style={{ paddingRight: 4 }}>
            <Keycap k="launcher" size="sm" />
          </span>
        ) : (
          <QuietButton label={actionLabel} icon={read.kind === 'link' && read.match ? Play : ArrowRight} busy={!!ask.sending} onClick={go} />
        )}
      </form>
      <div ref={chips} className="relative flex flex-nowrap items-center gap-[8px] overflow-hidden" style={{ padding: '0 14px 12px', minHeight: 40 }}>
        {read.kind === 'idle'
          ? ideas.map((t, i) => (
              <button
                key={t.text}
                type="button"
                data-idea
                aria-hidden={i >= fits || undefined}
                tabIndex={i >= fits ? -1 : undefined}
                onClick={() => focusAsk(t.text)}
                className="mg-press inline-flex cursor-pointer items-center outline-offset-2 focus-visible:outline-2"
                style={{ height: 28, padding: '0 12px', borderRadius: 14, fontSize: 13, fontWeight: 500, background: tone[t.tone].bg, color: tone[t.tone].fg, outlineColor: color.text, whiteSpace: 'nowrap', flexShrink: 0, visibility: i >= fits ? 'hidden' : undefined }}
              >
                {t.text}
              </button>
            ))
          : (
              <span role="status" className="truncate" title={ask.note} style={{ fontSize: T.meta, color: ask.note ? color.text : color.label }}>
                {ask.note ?? (read.kind === 'link' && read.match ? read.match.title : !connected ? downLine(boot.phase, boot.line, copy.name) : 'Press Return to start.')}
              </span>
            )}
      </div>
    </section>
  )
}

export type ContView = { kicker: string; title: string; sub?: string; fraction?: number; cover: CoverKind; building?: boolean; seed?: string }

/**
 * The one big card on the page (Dec 6, Duolingo-style pass): a large picture, what's next, a thick progress bar and
 * the one button. `action` is the hero's primary (Home.tsx ContAction), so every state keeps its one button.
 * `menu`: the lesson menu (features/library/LessonMenu), beside the action.
 */
export function ContinueCard({ view, action, menu }: { view: ContView; action: ReactNode; menu?: ReactNode }): ReactNode {
  const card = useCardSurface()
  const f = view.fraction === undefined ? undefined : Math.max(0, Math.min(1, view.fraction))
  return (
    <motion.section {...riseIn} aria-labelledby="home-continue" data-home-hero data-lesson-menu-card={menu ? '' : undefined} className="mg-lift relative flex flex-wrap items-center overflow-hidden" style={{ ...card, borderRadius: 16, padding: 16, columnGap: 22, rowGap: 16 }}>
      <span className="shrink-0" style={{ width: 'min(240px, 100%)' }}>
        <Cover kind={view.cover} seed={view.seed} lesson={lessonKeyFor(view.title) ?? null} width="100%" radius={12} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col" style={{ minWidth: 200, gap: 10 }}>
        <span style={{ fontSize: T.small, fontWeight: 600, color: color.label, fontVariantNumeric: 'tabular-nums' }}>{view.kicker}</span>
        <h3 id="home-continue" className="m-0" title={view.title} style={{ fontSize: 21, lineHeight: 1.25, fontWeight: 650, letterSpacing: '-0.015em', color: color.text, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', textWrap: 'balance' }}>
          {view.title}
        </h3>
        {view.sub && (
          <span className="flex min-w-0 items-center gap-[8px]" style={{ fontSize: T.small, color: color.label }}>
            {view.building && <Spinner size={12} c={color.label} />}
            <span className="truncate" title={view.sub}>
              {view.sub}
            </span>
          </span>
        )}
        {f !== undefined && (
          <span className="flex">
            <GrowBar fraction={f} maxWidth={320} label={`${Math.round(f * 100)}% done`} />
          </span>
        )}
        <div className="flex items-center gap-[4px]" style={{ marginTop: 4 }}>
          {action}
          {menu}
        </div>
      </div>
    </motion.section>
  )
}

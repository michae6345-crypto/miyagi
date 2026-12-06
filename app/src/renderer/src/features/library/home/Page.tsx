/**
 * Feature: library. Home v4, the page (Adrian's ui-next mock, `home` and `home-empty`, after the Nov 24 trim pass and
 * the demo pass: no greeting, no date, no empty boxes).
 *
 * A main column and, when it has something to show, a 316 px rail with one hairline between them; under ~960 px of pane
 * the rail drops under the main column. With nothing for the rail (a light learner) there is no rail and no hairline:
 * one centered column. Rows and hairlines, no tiles; the only card is Continue (or Start here on the first run).
 *
 *   main    ask · Continue (one big card) · Up next and Your plans as picture cards (Dec 6, Duolingo-style pass:
 *           few words, big targets; Recently passed, Keep fresh and Learn in moved off Home to Progress and the sidebar)
 *   rail    This week (bars + practiced, steps passed, skills mastered) · Goal · Skills, each only when it has
 *           something in it
 *   first   the one thing left to set up · ask · Start here (one lesson, one Start lesson) · Or try a short one ·
 *           How a lesson works. One column, no rail.
 */
import { CircleCheck, Eye, Flag, MessageCircle, MousePointerClick } from 'lucide-react'
import type { ReactNode } from 'react'
import { openOnboarding } from '../../../core/surfaces'
import { brand, color, fill } from '../../../core/theme'
import { QuietButton } from '../../../core/ui/buttons'
import { setPage } from '../../shell/store'
import { openBrowsePlans, openPlan } from '../../plans/store'
import { Pane } from '../layout'
import { setSection } from '../store'
import { planRefFromNextId } from '../../lesson-card/model'
import { openLessonCard } from '../../lesson-card/store'
import { Bar, Cover, Hollow, RailRow, Sec, T, WeekChart, hair, muted, rowCss } from './bits'
import { artForId, lessonKey, lessonKeyFor, Thumb } from '../../plans/Thumb'
import { motion } from 'motion/react'
import { liftCard, Shelf } from '../../plans/Motion'
import { hoursMinutes, leftLabel, railParts, type CoverKind, type FirstRow, type HomeModel } from './data'

/** Pane width where the rail sits beside the main column (a static class string so Tailwind sees it). */
const TWO = '@min-[960px]/pane:grid-cols-[minmax(0,1fr)_316px] @min-[960px]/pane:gap-x-[40px]'
const RAIL = 'rail border-t pt-[8px] @min-[960px]/pane:border-t-0 @min-[960px]/pane:border-l @min-[960px]/pane:pt-0 @min-[960px]/pane:pl-[32px]'
const PAD = 'mx-auto w-full px-[40px] @max-[760px]/pane:px-[24px]'

/** No rail: one centered column (720 wide), so a light learner's page has no empty third and no stray hairline. */
function Frame({ main, rail, data }: { main: ReactNode; rail?: ReactNode; data: string }): ReactNode {
  return (
    <Pane data-home={data} className="flex flex-1 flex-col overflow-y-auto" style={{ color: color.text, scrollbarWidth: 'thin', scrollbarColor: `${fill.track} transparent` }}>
      <style>{rowCss}</style>
      {rail ? (
        <div className={`${PAD} max-w-[1120px]`} style={{ paddingTop: 44, paddingBottom: 60 }}>
          <div className={`grid grid-cols-1 items-start gap-y-[32px] ${TWO}`}>
            <div data-home-main className="min-w-0">
              {main}
            </div>
            <aside data-home-rail aria-label="Your week" className={RAIL} style={{ borderColor: hair, paddingBottom: 48, minWidth: 0 }}>
              {rail}
            </aside>
          </div>
        </div>
      ) : (
        <div className={`${PAD} max-w-[800px]`} style={{ paddingTop: 44, paddingBottom: 60 }}>
          <div data-home-main className="min-w-0">
            {main}
          </div>
        </div>
      )}
    </Pane>
  )
}

// ---- the main column ------------------------------------------------------------------------------------------------

function Plans({ m }: { m: HomeModel }): ReactNode {
  if (!m.plans.length) return null
  return (
    <section aria-labelledby="home-plans" data-home-plans>
      <Sec id="home-plans" link="Browse plans" onLink={openBrowsePlans}>
        Your plans
      </Sec>
      <Shelf className="grid gap-[14px] @min-[560px]/pane:grid-cols-2">
        {m.plans.map((p) => (
          <motion.button key={p.id} type="button" {...liftCard} aria-label={`${p.title}, ${p.done} of ${p.total}${p.next ? `, next ${p.next}` : ''}`} onClick={() => openPlan(p.id)} data-plan={p.id} className="mg-h4-card mg-lift flex w-full min-w-0 cursor-pointer items-center gap-[14px] text-left">
            <Thumb art={artForId(p.id)} seed={p.id} w={112} h={63} radius={10} />
            <span className="flex min-w-0 flex-1 flex-col gap-[8px]">
              <b className="line-clamp-2" title={p.title} style={{ fontWeight: 600, color: color.text, lineHeight: 1.3 }}>
                {p.title}
              </b>
              <span className="flex items-center gap-[10px]">
                <Bar fraction={p.done / p.total} green width={72} />
                <span style={muted}>
                  {p.done} of {p.total}
                </span>
              </span>
            </span>
          </motion.button>
        ))}
      </Shelf>
    </section>
  )
}

/** A row's catalog lesson: "<plan>:<index>" (Up next), "<plan>#<index>" (the quiz's short lessons), else by title. */
function rowRef(id: string): { planId: string; index: number } | undefined {
  const r = planRefFromNextId(id)
  if (r?.kind === 'plan') return { planId: r.planId, index: r.index }
  const m = /^(.+)#(\d+)$/.exec(id)
  return m ? { planId: m[1], index: Number(m[2]) } : undefined
}
const planOfRow = (id: string): string | undefined => rowRef(id)?.planId
/** The row's own snapshot key, or null: a lesson card never shows its plan's screenshot. */
function rowLessonKey(id: string, title: string): string | null {
  const r = rowRef(id)
  return r ? lessonKey(r.planId, r.index) : (lessonKeyFor(title) ?? null)
}

/** Lesson cards: the picture, the title (two lines at most) and how long. */
function LessonCards({ rows, onOpen }: { rows: Array<{ id: string; title: string; meta: string; cover: CoverKind }>; onOpen: (id: string) => void }): ReactNode {
  return (
    <Shelf className="grid grid-cols-2 gap-x-[16px] gap-y-[20px] @min-[860px]/pane:grid-cols-3">
      {rows.map((r) => (
        <motion.button key={r.id} type="button" {...liftCard} aria-label={`${r.title}. ${r.meta}.`} onClick={() => onOpen(r.id)} data-lesson={r.id} className="group flex w-full min-w-0 cursor-pointer flex-col text-left" style={{ background: 'none', border: 0, padding: 0, color: color.text }}>
          <span className="block w-full">
            <Cover kind={r.cover} seed={planOfRow(r.id)} lesson={rowLessonKey(r.id, r.title)} width="100%" radius={12} />
          </span>
          <b className="line-clamp-2" title={r.title} style={{ marginTop: 10, fontWeight: 600, color: color.text, lineHeight: 1.3 }}>
            {r.title}
          </b>
          <span style={muted}>{r.meta.split(' · ').slice(-1)[0]}</span>
        </motion.button>
      ))}
    </Shelf>
  )
}

function UpNext({ m }: { m: HomeModel }): ReactNode {
  if (!m.next.length) return null
  return (
    <section aria-labelledby="home-next" data-home-ready>
      <Sec id="home-next" link="Library" onLink={() => setSection('library')}>
        Up next
      </Sec>
      <LessonCards
        rows={m.next}
        onOpen={(id) => {
          // The lesson card (features/lesson-card): a plan lesson ("<planId>:<index>") or a saved lesson.
          const r = m.next.find((n) => n.id === id)
          openLessonCard((r?.goal && planRefFromNextId(id)) || { kind: 'library', id })
        }}
      />
    </section>
  )
}

// ---- the rail ---------------------------------------------------------------------------------------------------

function Stat({ parts, label, first }: { parts: Array<[string, string]>; label: string; first?: boolean }): ReactNode {
  return (
    <div className="min-w-0 flex-none" style={{ padding: first ? '0 15px 0 0' : '0 15px', borderLeft: first ? 0 : `1px solid ${fill.chipBorder}` }}>
      <b className="block whitespace-nowrap" style={{ fontSize: 17, fontWeight: 650, letterSpacing: '-0.015em', color: color.text, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>
        {parts.map(([n, u], i) => (
          <span key={i}>
            {i > 0 && ' '}
            {n}
            {u && <small style={{ fontSize: 12.5, fontWeight: 550, color: color.label, marginLeft: 2 }}>{u}</small>}
          </span>
        ))}
      </b>
      <span className="block whitespace-nowrap" style={{ fontSize: 12, color: color.label }}>
        {label}
      </span>
    </div>
  )
}

function Week({ m }: { m: HomeModel }): ReactNode {
  // Only a week with a bar in it: never seven flat bars and a row of zeros (MIC-69).
  if (!railParts(m).week) return null
  const unit = m.stats.minutes !== undefined ? 'min' : 'steps'
  // A zero is left out, like practiced with no minutes: the rail never shows a row of zeros.
  const stats: Array<[string, Array<[string, string]>]> = []
  if (m.stats.minutes) stats.push(['practiced', hoursMinutes(m.stats.minutes)])
  if (m.stats.steps) stats.push(['steps passed', [[String(m.stats.steps), '']]])
  if (m.stats.mastered) stats.push(['skills mastered', [[String(m.stats.mastered), '']]])
  return (
    <section aria-labelledby="home-week" data-home-week>
      <Sec id="home-week" first link="Progress" onLink={() => setPage('progress')}>
        This week
      </Sec>
      <WeekChart bars={m.week} unit={unit} />
      {stats.length > 0 && (
        <div className="flex" style={{ marginTop: 10 }}>
          {stats.map(([label, parts], i) => (
            <Stat key={label} first={i === 0} parts={parts} label={label} />
          ))}
        </div>
      )}
    </section>
  )
}

function Goal({ m, first }: { m: HomeModel; first?: boolean }): ReactNode {
  const g = m.goal
  if (!g || !g.total) return null
  return (
    <section aria-labelledby="home-goal" data-home-goal>
      <Sec id="home-goal" first={first}>
        Goal
      </Sec>
      <div className="flex items-center gap-[8px]" style={{ fontSize: 14 }}>
        <Flag aria-hidden size={15} strokeWidth={1.8} style={{ color: color.label }} />
        <b className="line-clamp-2" title={g.title} style={{ fontWeight: 560, color: color.text, lineHeight: 1.3 }}>
          {g.title}
        </b>
      </div>
      <div style={{ margin: '11px 0 8px' }}>
        <Bar fraction={g.done / g.total} label={`${g.done} of ${g.total} ${g.unit ?? 'skills'}`} />
      </div>
      <div className="flex justify-between" style={muted}>
        <span>
          {g.done} of {g.total} {g.unit ?? 'skills'}
        </span>
        {g.minutesLeft !== undefined && <span>{leftLabel(g.minutesLeft)}</span>}
      </div>
    </section>
  )
}

function Skills({ m, first }: { m: HomeModel; first?: boolean }): ReactNode {
  if (!m.skills.length) return null
  return (
    <section aria-labelledby="home-skills" data-home-skills>
      <Sec id="home-skills" first={first} link={`${m.skillsDone} of ${m.skillsTotal} mastered`} onLink={() => setPage('skills')}>
        Skills
      </Sec>
      <div className="mg-h4-list">
        {m.skills.slice(0, 6).map((s) => (
          <RailRow key={s.label} right={
              <>
                <Bar fraction={s.done / s.total} green width={64} />
                <span style={{ ...muted, width: 42, textAlign: 'right' }}>
                  {s.done} of {s.total}
                </span>
              </>
            }>
            {s.label}
          </RailRow>
        ))}
      </div>
    </section>
  )
}

// ---- the pages --------------------------------------------------------------------------------------------------------

/** `apps`: Home's "Learn in" block (features/apps LearnIn, MIC-87), at the foot of the rail; given `first` when it leads. */
export function HomePage({ m, now, ask, cont, notice, apps }: { m: HomeModel; now: number; ask: ReactNode; cont: ReactNode; notice?: ReactNode; apps?: (first: boolean) => ReactNode }): ReactNode {
  const r = railParts(m)
  // Home keeps to a few big things (Dec 6): Keep fresh, Recently passed and Learn in live on Progress and the sidebar.
  void apps
  void now
  const rail = r.week || r.goal || r.skills ? (
    <>
      <Week m={m} />
      <Goal m={m} first={!r.week} />
      <Skills m={m} first={!r.week && !r.goal} />
    </>
  ) : undefined
  return (
    <Frame
      data="v4"
      main={
        <>
          {notice}
          {ask}
          {cont && <div style={{ marginTop: 14 }}>{cont}</div>}
          <UpNext m={m} />
          <Plans m={m} />
        </>
      }
      rail={rail}
    />
  )
}

/** The one thing left to set up, above the ask: where it stands, and one quiet button that opens setup. */
export function SetupNote({ label, line }: { label: string; line: string }): ReactNode {
  return (
    <div data-home-setup className="flex items-center gap-[10px]" style={{ paddingBottom: 14, fontSize: T.meta, color: color.label }}>
      <Hollow />
      <span className="min-w-0 flex-1 truncate" title={line}>
        {line}
      </span>
      <QuietButton label={label} onClick={() => void openOnboarding()} />
    </div>
  )
}

/** How a lesson works, as three tiles: miyagi shows one step, you do it in the real app, it checks your work. */
const HOW = [
  { icon: Eye, label: 'See one step', tone: brand.pastel.sky },
  { icon: MousePointerClick, label: 'Do it in the app', tone: brand.pastel.peachLight },
  { icon: CircleCheck, label: 'Get it checked', tone: brand.pastel.lilac },
  // Dec 6: talking to bon (click it, or hold the voice key) works anywhere, lesson or not.
  { icon: MessageCircle, label: 'Ask bon anytime', tone: brand.pastel.pink }
] as const

/**
 * A new learner's Home: one lesson to start (`featured`, the card with the page's one primary), a few short ones that
 * start on a click, and how a lesson works. One column, nothing empty.
 */
export function FirstRunPage({ ask, featured, lessons, onLesson, setup, notice }: { ask: ReactNode; featured: ReactNode; lessons: FirstRow[]; onLesson: (r: FirstRow) => void; setup?: ReactNode; notice?: ReactNode }): ReactNode {
  return (
    <Frame
      data="v4-first"
      main={
        <>
          {notice}
          {setup}
          {ask}
          <section aria-label="Start here" data-home-start style={{ marginTop: 14 }}>
            {featured}
          </section>
          {lessons.length > 0 && (
            <section aria-labelledby="home-short" data-home-short>
              <Sec id="home-short" link="Library" onLink={() => setSection('library')}>
                Or try a short one
              </Sec>
              <LessonCards
                rows={lessons}
                onOpen={(id) => {
                  const r = lessons.find((l) => l.id === id)
                  if (r) onLesson(r)
                }}
              />
            </section>
          )}
          <section aria-labelledby="home-how" data-home-how>
            <Sec id="home-how">How a lesson works</Sec>
            {/* Three colored tiles, a few words each (Dec 6: more color, less text for a first-time learner). */}
            <Shelf className="grid grid-cols-2 gap-[12px] @min-[640px]/pane:grid-cols-4">
              {HOW.map(({ icon: I, label, tone }, i) => (
                <div key={i} className="flex flex-col items-start gap-[10px]" style={{ padding: 14, borderRadius: 14, background: tone, color: color.onPastel }}>
                  <span aria-hidden className="grid place-items-center" style={{ width: 34, height: 34, borderRadius: 10, background: 'rgba(20,20,20,.08)' }}>
                    <I size={18} strokeWidth={2} />
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.25 }}>{label}</span>
                </div>
              ))}
            </Shelf>
          </section>
        </>
      }
    />
  )
}

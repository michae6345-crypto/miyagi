/**
 * Feature: apps. One app's page, on the Library page (the shell's top bar reads "Library / Browse plans / Blender").
 * Duolingo-style pass (the founder, Dec 6: "really hard to navigate... a lot of writing"): few words, big targets.
 *
 *   header    the start plan's picture, the app's name, one line (on this Mac · plans · lessons) and the one action:
 *               installed / unknown  Start <plan> (Continue <plan> when the learner has it going). It opens the app.
 *               not installed        Get <app> (where main's setup list allows its page) and I have it.
 *   path      the start plan's first five lessons as a path (plans/Path); a node opens the lesson card
 *   yours     the learner's own lessons and plans in this app
 *   more      the app's other plans, as picture cards
 *   make      make your own in this app: from a video, or from a goal (the two plan dialogs)
 *
 * A click never starts a lesson from here except the one Start button; nodes and rows open the lesson card or plan.
 */
import { ArrowUpRight, Check, Play, SquarePlay, Sprout, ChevronRight } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import type { LibraryItem, PlanState } from '../../../../../../shared/contracts/events'
import { color, radius2, surface, type2 } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { useLibrary } from '../library/store'
import { openLessonCard } from '../lesson-card/store'
import { PLANS, START_HERE, type CatalogPlan } from '../plans/catalog'
import { openDialog, showPlan, showPlans, startNext, startPlan, usePlans } from '../plans/store'
import { artFor, Thumb } from '../plans/Thumb'
import { CardGrid, meta, MoreLink, PlanCard, TableRow, useWidth } from '../plans/ui'
import { LessonPath } from '../plans/Path'
import { PageHeader } from '../shell/ui'
import { appContent, appMeta, type AppContent, type InstallState } from './model'
import { getApp, markHave, useAppStates } from './store'
import { StateLine } from './ui'

/** The start plan's lessons the page shows (the mock's five). */
const FIRST_LESSONS = 5
/** Other plans before "Browse plans" takes over. */
const MORE_MAX = 8

/** The app page's trail after "Library" (the shell's top bar draws it). */
export function appTrail(id: string): string[] {
  return ['Browse plans', appContent(id, PLANS, [], []).name]
}


export function AppPage({ id }: { id: string }): ReactNode {
  const items = useLibrary((s) => s.items)
  const mine = usePlans((s) => s.mine)
  const states = useAppStates(false)
  const c = useMemo(() => appContent(id, PLANS, items, mine, START_HERE), [id, items, mine])
  const [ref, w] = useWidth<HTMLDivElement>()
  const meta0 = appMeta(id)
  if (!meta0 || !c.plans.length) {
    return (
      <div className="flex flex-col" style={{ gap: 16 }} data-app-page={id}>
        <PageHeader title={c.name} />
        <p style={meta}>miyagi doesn’t teach in this app yet.</p>
      </div>
    )
  }
  const stack = w < 560
  const state = states[id]
  const start = c.start
  const startMine = start ? mine.find((m) => m.catalogId === start.id || m.id === start.id) : undefined
  const cols = w < 560 ? 1 : w < 820 ? 2 : 3

  return (
    <div ref={ref} data-app-page={id} data-app-state={state} className="flex flex-col" style={{ gap: 40 }}>
      <div className={stack ? 'flex flex-col' : 'flex items-center'} style={{ gap: stack ? 20 : 32 }}>
        {start && (
          <span className="shrink-0" style={{ width: stack ? '100%' : Math.min(300, Math.round(w * 0.42)) }}>
            <Thumb art={artFor(start)} seed={start.id} w="100%" radius={radius2.group} />
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 16 }}>
          <PageHeader title={meta0.fullName ?? c.name} wrap />
          <span className="flex flex-wrap items-center" style={{ ...meta, fontSize: type2.md, gap: '4px 14px' }}>
            <StateLine state={state} />
            <span>
              {c.plans.length} {c.plans.length === 1 ? 'plan' : 'plans'}
            </span>
            <span>{c.lessonCount} lessons</span>
          </span>
          {start && <Action c={c} state={state} start={start} mine={startMine} />}
        </div>
      </div>

      {start && <FirstLessons plan={start} mine={startMine} />}
      <Yours c={c} />
      <More c={c} cols={cols} />
      <MakeYourOwn name={c.name} />
    </div>
  )
}

/** The one action: Start (or Continue) the start plan; Get it and I have it while the app isn't on this Mac. */
function Action({ c, state, start, mine }: { c: AppContent; state: InstallState | undefined; start: CatalogPlan; mine?: PlanState }): ReactNode {
  if (state === 'missing') {
    const canGet = !!appMeta(c.id)?.getUrl
    return (
      <div className="flex flex-col" style={{ gap: 8 }} data-app-action="missing">
        <span className="flex flex-wrap items-center" style={{ gap: 8 }}>
          {canGet && <PrimaryButton label={`Get ${c.name}`} icon={ArrowUpRight} onClick={() => getApp(c.id)} size="lg" />}
          <QuietButton label="I have it" icon={Check} onClick={() => markHave(c.id)} />
        </span>
      </div>
    )
  }
  const going = !!mine && mine.nextIndex !== null && (mine.done > 0 || mine.lessons.some((l) => l.state === 'in_progress'))
  return (
    <span className="flex" data-app-action="start">
      <PrimaryButton label={actionLabel(going, start.title)} title={`${going ? 'Continue' : 'Start'} ${start.title}: it opens ${c.name}`} icon={Play} onClick={() => (mine ? startNext(mine) : startPlan(start))} size="lg" />
    </span>
  )
}

/** "Start Intro to Blender"; a plan name too long for the button says "Start plan" (the title is above it). */
const LABEL_MAX = 22
const actionLabel = (going: boolean, title: string): string => (title.length > LABEL_MAX ? `${going ? 'Continue' : 'Start'} plan` : `${going ? 'Continue' : 'Start'} ${title}`)

function FirstLessons({ plan, mine }: { plan: CatalogPlan; mine?: PlanState }): ReactNode {
  const lessons = plan.lessons.slice(0, FIRST_LESSONS).map((l, i) => ({ title: l.title, minutes: l.minutes, passed: mine?.lessons[i]?.state === 'done' }))
  const next = mine ? (mine.nextIndex ?? null) : 0
  const going = !!mine && (mine.done > 0 || mine.lessons.some((l) => l.state === 'in_progress'))
  return (
    <section data-app-lessons aria-label={plan.title} className="flex flex-col">
      <SectionHead title={`Start with ${plan.title}`} right={<MoreLink onClick={() => showPlan(plan.id)}>All {plan.lessons.length} lessons</MoreLink>} />
      <LessonPath
        label={`${plan.title} lessons`}
        lessons={lessons}
        current={next !== null && next < FIRST_LESSONS ? next : null}
        tag={going ? 'Continue' : 'Start'}
        onOpen={(i) => openLessonCard({ kind: 'plan', planId: plan.id, index: i })}
      />
    </section>
  )
}

/** A section's title: bigger than the old small gray labels, so the page reads in a few chunks. */
function SectionHead({ title, right }: { title: string; right?: ReactNode }): ReactNode {
  return (
    <div className="flex items-baseline justify-between" style={{ gap: 12, marginBottom: 16 }}>
      <h2 className="m-0" style={{ fontSize: type2.lg, lineHeight: '24px', fontWeight: 600, color: color.text }}>
        {title}
      </h2>
      {right}
    </div>
  )
}

/** "Step 3 of 5", "Passed", or "Ready". */
function lessonState(i: LibraryItem): string {
  const p = i.progress
  if (p && p.total > 0 && p.stepIndex >= p.total) return 'Passed'
  if (p) return `Step ${p.stepIndex + 1} of ${p.total}`
  return i.ready ? 'Ready' : 'Building'
}

/** The learner's own lessons here, and their plans that aren't in the catalog (from a video or a goal). */
function Yours({ c }: { c: AppContent }): ReactNode {
  const custom = c.mine.filter((m) => !m.catalogId)
  if (!c.lessons.length && !custom.length) return null
  const template = 'minmax(0,1fr) 140px 20px'
  return (
    <section data-app-yours aria-label="Your lessons">
      <SectionHead title={`Yours in ${c.name}`} />
      <div role="table" aria-label={`Yours in ${c.name}`}>
        {custom.map((m) => (
          <TableRow key={m.id} template={template} label={`Open ${m.title}`} onClick={() => showPlan(m.id)} data={{ 'data-app-myplan': m.id }}>
            <span className="truncate" style={{ fontWeight: 600 }}>
              {m.title}
            </span>
            <span style={{ ...meta, textAlign: 'right' }}>
              {m.done} of {m.total}
            </span>
            <ChevronRight aria-hidden size={14} strokeWidth={1.8} style={{ color: color.faint }} />
          </TableRow>
        ))}
        {c.lessons.map((i) => (
          <TableRow key={i.id} template={template} label={`Open ${i.title}`} onClick={() => openLessonCard({ kind: 'library', id: i.id })} data={{ 'data-app-mylesson': i.id, 'aria-haspopup': 'dialog' }}>
            <span className="truncate" style={{ fontWeight: 600 }}>
              {i.title}
            </span>
            <span style={{ ...meta, textAlign: 'right' }}>{lessonState(i)}</span>
            <ChevronRight aria-hidden size={14} strokeWidth={1.8} style={{ color: color.faint }} />
          </TableRow>
        ))}
      </div>
    </section>
  )
}

function More({ c, cols }: { c: AppContent; cols: number }): ReactNode {
  const rest = c.plans.slice(1)
  if (!rest.length) return null
  return (
    <section data-app-more aria-label={`More in ${c.name}`}>
      <SectionHead title={`More in ${c.name}`} right={rest.length > MORE_MAX ? <MoreLink onClick={showPlans}>Browse plans</MoreLink> : undefined} />
      <CardGrid cols={cols}>
        {rest.slice(0, MORE_MAX).map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
      </CardGrid>
    </section>
  )
}

function MakeYourOwn({ name }: { name: string }): ReactNode {
  const card = (icon: ReactNode, title: string, line: string, onClick: () => void, key: string): ReactNode => (
    <button
      key={key}
      type="button"
      data-app-make={key}
      onClick={onClick}
      className="mg-lift flex min-w-[240px] flex-1 cursor-pointer items-center gap-[12px] text-left"
      style={{ height: 60, padding: '0 16px', borderRadius: radius2.card, background: surface.row, border: 0, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text }}
    >
      <span className="shrink-0" style={{ color: color.label }}>
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" style={{ fontSize: type2.md, fontWeight: 600 }}>
          {title}
        </span>
        <span className="truncate" style={meta}>
          {line}
        </span>
      </span>
      <ChevronRight size={15} strokeWidth={1.8} style={{ color: color.faint }} />
    </button>
  )
  return (
    <section data-app-make-own aria-label={`Make your own in ${name}`}>
      <SectionHead title={`Make your own in ${name}`} />
      <div className="flex flex-wrap gap-[12px]">
        {card(<SquarePlay size={17} strokeWidth={1.7} />, 'From a video', `Paste any ${name} tutorial from YouTube`, () => openDialog('playlist'), 'video')}
        {card(<Sprout size={17} strokeWidth={1.7} />, 'From a goal', `Say what you want to make in ${name}`, () => openDialog('goal'), 'goal')}
      </div>
    </section>
  )
}

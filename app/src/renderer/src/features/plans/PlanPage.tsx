/**
 * Feature: plans. One plan, Duolingo-style (the founder, Dec 6: "emulate Duolingo... a lot of writing makes it hard to
 * navigate"): the picture, the title and one line, how long, the learner's progress and the one action; then the
 * lessons as a path (plans/Path) that ends in the project; then what to take next, as picture cards, and the videos.
 *
 * The Library page puts it in the shell's v4 frame (features/shell/ui.tsx PageFrame); its title is a PageHeader and
 * the shell's top bar carries the breadcrumb ("Library / Browse plans / Intro to Blender", planTrail).
 *
 * A plan the learner made (from a playlist or a goal) uses the same page with the lessons its PlanState carries. A
 * plan the learner has marks its passed lessons and starts any lesson with plan: {id, index} (store.ts startLesson).
 * Every node opens the lesson card (features/lesson-card): what passes it, the skills it grows, Start lesson.
 */
import { Play, SquarePlay, ChevronRight } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { PlanLessonState, PlanState } from '../../../../../../shared/contracts/events'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { color, fill, radius2, type2 } from '../../core/theme'
import { PageHeader } from '../shell/ui'
import { aboutHours, checkedBy, nextPlans, planById, playlistInfoFromCatalog, playlistsFor, skillLabel, type CatalogPlan } from './catalog'
import { addPlaylistPlan, myPlan, removePlan, showPlan, startLesson, startNext, startPlan, usePlans } from './store'
import { artFor, artForId, Thumb, type Art } from './Thumb'
import { CardGrid, hair, meta, PlanCard, useWidth } from './ui'
import { LessonPath } from './Path'
import { openLessonCard } from '../lesson-card/store'

/**
 * One row of the lessons table: a catalog lesson, or a lesson of the learner's plan (PlanState). `grows`: skill ids.
 * `startable`: it has something to start from (a saved lesson, a video, a goal to build it from).
 */
type Row = { title: string; passes?: string; grows: string[]; steps?: number; minutes?: number; passed: boolean; state?: PlanLessonState; startable: boolean }
type Page = { id: string; title: string; line?: string; tool?: string; lessons: Row[]; ends?: string; checked?: string; skills: Array<{ id: string; label: string }>; art: Art; plan?: CatalogPlan }

function fromPlan(p: CatalogPlan, mine: PlanState | undefined): Page {
  const lessons = p.lessons.map((l, i) => {
    const m = mine?.lessons[i]
    return { title: l.title, passes: l.passes, grows: l.grows, steps: l.steps, minutes: l.minutes, passed: m?.state === 'done', state: m?.state, startable: !!(l.goal || m?.libraryId || m?.videoId || m?.goal) }
  })
  return { id: p.id, title: p.title, line: p.line, tool: [p.tool.label, ...p.also].join(' · '), lessons, ends: p.project.title, checked: checkedBy(p), skills: p.skills.map((s) => ({ id: s.id, label: s.label })), art: artFor(p), plan: p }
}

/** A plan's picture when it has no catalog plan: from its tool (a Blender playlist draws the mug). */
export function artForState(m: PlanState): Art {
  const base = planById(m.catalogId)
  if (base) return artFor(base)
  const t = m.tool?.id
  if (t === 'blender' || t === 'unity' || t === 'godot') return 'mug'
  if (t === 'freecad' || t === 'fusion' || t === 'onshape') return 'plate'
  if (t === 'jupyter') return 'plot'
  if (t === 'excel' || t === 'sheets') return 'table'
  if (t === 'terminal' || t === 'docker') return 'terminal'
  return artForId(m.id)
}

function fromMine(m: PlanState): Page {
  const lessons = m.lessons.map((l) => ({ title: l.title, passes: l.passes, grows: l.skillIds ?? [], steps: l.stepCount, minutes: l.minutes ?? (l.seconds ? Math.round(l.seconds / 60) : undefined), passed: l.state === 'done', state: l.state, startable: !!(l.libraryId || l.videoId || l.goal) }))
  const ids = [...new Set(lessons.flatMap((l) => l.grows))]
  const skills = ids.map((id) => ({ id, label: skillLabel(id) ?? '' })).filter((s) => s.label)
  return { id: m.id, title: m.title, line: m.goal, tool: m.tool?.label, lessons, ends: m.project?.title, skills, art: artForState(m) }
}

/** The plan page's breadcrumb trail after "Library" (the shell's top bar draws it). */
export function planTrail(id: string): string[] {
  const p = planById(id)
  if (p) return ['Browse plans', p.title]
  return [myPlan(id)?.title ?? 'Plan']
}

/** The plan page's body (the Library page frames it). */
export function PlanPage({ id }: { id: string }): ReactNode {
  const mine = usePlans((s) => s.mine.find((m) => m.id === id || m.catalogId === id))
  const plan = planById(id)
  const page = plan ? fromPlan(plan, mine) : mine ? fromMine(mine) : undefined
  const [ref, w] = useWidth<HTMLDivElement>()
  if (!page) {
    return (
      <div className="flex flex-col" style={{ gap: 16 }}>
        <PageHeader title="Plan" />
        <p style={meta}>That plan isn’t here any more.</p>
      </div>
    )
  }
  // Below 560 the picture goes full width above the title.
  const stack = w < 560
  const done = mine?.done ?? page.lessons.filter((l) => l.passed).length
  const minutes = page.lessons.reduce((n, l) => n + (l.minutes ?? 0), 0)
  const start = (): void => {
    if (mine) startNext(mine)
    else if (plan) startPlan(plan)
  }
  const onStart = (i: number): void => {
    if (mine) startLesson(mine, i)
    else if (plan) startPlan(plan, i)
  }
  const finished = !!mine && mine.nextIndex === null
  const going = !!mine && !finished && (done > 0 || mine.lessons.some((l) => l.state === 'in_progress'))
  const next = finished ? null : (mine?.nextIndex ?? page.lessons.findIndex((l) => !l.passed))
  const current = next === null || next < 0 ? null : next
  const action = going && current !== null ? `Continue lesson ${current + 1}` : finished ? 'Start again' : 'Start plan'

  return (
    <div ref={ref} data-plan-page={page.id} className="flex flex-col" style={{ gap: 40 }}>
      <div className={stack ? 'flex flex-col' : 'flex items-center'} style={{ gap: stack ? 20 : 32 }}>
        <span className="shrink-0" style={{ width: stack ? '100%' : Math.min(300, Math.round(w * 0.42)) }}>
          <Thumb art={page.art} seed={page.id} w="100%" radius={radius2.group} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 16 }}>
          <PageHeader title={page.title} lede={page.line} wrap />
          <span className="flex flex-wrap items-center" style={{ ...meta, fontSize: type2.md, gap: '4px 14px' }}>
            {page.tool && <span>{page.tool}</span>}
            <span>{page.lessons.length} lessons</span>
            <span>{aboutHours(minutes)}</span>
          </span>
          {mine && <Progress done={done} total={page.lessons.length} />}
          <span className="flex flex-wrap items-center" style={{ gap: 8 }}>
            <PrimaryButton label={action} icon={Play} onClick={start} size="lg" />
            {mine && <RemoveButton id={mine.id} />}
          </span>
        </div>
      </div>

      <LessonPath
        key={page.id}
        label={`${page.title} lessons`}
        lessons={page.lessons.map((l) => ({ title: l.title, minutes: l.minutes, passed: l.passed }))}
        current={current}
        tag={going ? 'Continue' : 'Start'}
        finale={page.ends ? { title: page.ends, line: 'On your own, about 45 min' } : undefined}
        onOpen={(i) => openLessonCard({ kind: 'plan', planId: page.id, index: i }, { start: () => onStart(i), fallback: `[data-plan-lesson="${i + 1}"]` })}
      />

      {plan && <After plan={plan} cols={w < 560 ? 1 : w < 820 ? 2 : 3} />}
      {plan && <Videos plan={plan} />}
    </div>
  )
}

/** "3 of 10" with a bar: how far the learner is. */
function Progress({ done, total }: { done: number; total: number }): ReactNode {
  return (
    <span className="flex items-center" style={{ gap: 12, maxWidth: 360 }} data-plan-progress>
      <span className="relative flex-1 overflow-hidden" style={{ height: 10, borderRadius: radius2.round, background: fill.track }}>
        <span className="absolute inset-y-0 left-0" style={{ width: `${total ? (done / total) * 100 : 0}%`, borderRadius: radius2.round, background: done ? color.green : 'transparent' }} />
      </span>
      <span style={{ ...meta, fontSize: type2.md, color: color.text, fontWeight: 600 }}>
        {done} of {total}
      </span>
    </span>
  )
}

/** How long Remove plan stays armed for its second click. */
const REMOVE_ARM_MS = 4000

/** Remove plan asks for a second click, as End lesson does (QA R2-04): the first arms it, the next within 4 s removes. */
function RemoveButton({ id }: { id: string }): ReactNode {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), REMOVE_ARM_MS)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <span className="flex flex-col" data-plan-remove={armed ? 'armed' : 'idle'} aria-live="polite">
      <QuietButton label={armed ? 'Click again to remove' : 'Remove plan'} onClick={() => (armed ? removePlan(id) : setArmed(true))} />
    </span>
  )
}

function BlockHead({ children }: { children: ReactNode }): ReactNode {
  return (
    <h2 className="m-0" style={{ fontSize: type2.lg, lineHeight: '24px', fontWeight: 600, color: color.text, marginBottom: 14 }}>
      {children}
    </h2>
  )
}

function LinkRow({ icon, title, right, onClick }: { icon?: ReactNode; title: string; right: string; onClick: () => void }): ReactNode {
  return (
    <button type="button" onClick={onClick} className="mg-v4-row flex w-full cursor-pointer items-center gap-[10px] text-left" style={{ minHeight: 36, background: 'none', border: 0, borderBottom: hair, padding: 0, color: color.text }}>
      {icon && <span style={{ color: color.label, display: 'flex' }}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate" style={{ fontSize: type2.md, fontWeight: 600 }}>
        {title}
      </span>
      <span className="shrink-0 truncate" style={meta}>
        {right}
      </span>
      <ChevronRight size={14} strokeWidth={1.8} style={{ color: color.faint, flexShrink: 0 }} />
    </button>
  )
}

/** The plan's playlists: picking one makes a plan from it (plan.start {playlistId, url, proposal}); it isn't started. */
function Videos({ plan }: { plan: CatalogPlan }): ReactNode {
  const lists = playlistsFor(plan.id)
  if (!lists.length) return null
  return (
    <section className="flex flex-col">
      <BlockHead>Rather follow a video</BlockHead>
      {lists.map((l) => (
        <LinkRow
          key={l.playlistId}
          icon={<SquarePlay size={15} strokeWidth={1.6} />}
          title={l.title}
          right={`${l.channel} · ${l.videoCount} videos`}
          onClick={() => {
            const info = playlistInfoFromCatalog(l)
            if (!info.proposal) return
            addPlaylistPlan({ playlistId: l.playlistId, url: l.url }, info.proposal, false)
            // Land on the plan it made (its lessons, Start plan), not back on the Library list.
            showPlan(`pl-${l.playlistId}`)
          }}
        />
      ))}
    </section>
  )
}

function After({ plan, cols }: { plan: CatalogPlan; cols: number }): ReactNode {
  const next = nextPlans(plan)
  if (!next.length) return null
  return (
    <section className="flex flex-col" data-plan-after>
      <BlockHead>After this plan</BlockHead>
      <CardGrid cols={cols}>
        {next.slice(0, cols * 2).map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
      </CardGrid>
    </section>
  )
}

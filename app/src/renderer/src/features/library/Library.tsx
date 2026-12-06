/**
 * Feature: library. The Library page of the home window (features/shell), v4 (Adrian's docs/ui-next mock `library`,
 * Nov 23-24 trim pass; Michael's -22, first run -27). It uses the full width (1040), not the 720 column:
 *
 *   tabs        All · In progress · Ready · Finished · Plans, each with its count (the counts live here, no sentence)
 *   Your plans  the learner's plans: picture, next lesson, lessons left, a progress line ("3 of 8")
 *   cards       In progress / Ready to start / Finished as picture cards (Dec 6, Duolingo-style pass: the old
 *               seven-column tables read as a wall of text): the picture, the title and one status line ("Step 3 of
 *               7", "Ready · 15 min", or a green Passed). A card opens the lesson card; its menu sits on the picture.
 *   Start a plan four catalog plans the learner hasn't added, with All 40 plans
 *
 * First run (no lessons, no plans): eight plans to start, a few short lessons, then the two ways to make your own.
 * Never rows of zeros.
 *
 * The same page also hosts Browse plans, a plan's page and an app's page (features/apps AppPage) (features/plans: store.ts `view`), so the shell's Library
 * entry keeps its place; the two "new plan" dialogs sit over it. All three views render in the shell's v4 frame
 * (PageFrame + PageHeader, features/shell/ui.tsx): one title on the content's left edge, the actions flush right
 * (Library: New plan, and New lesson as the one primary). The shell's top bar carries the breadcrumb
 * (setCrumbs: Library / Browse plans / <plan>); its earlier parts go back a level.
 *
 * Data: LibraryItem from the engine (library:list), and the learner's plans (ui-v4 `plans`, features/plans/store.ts).
 * A lesson's plan, passed state and dates are read as the contract types them: the PlanLesson whose libraryId (or
 * lessonId) is the item's id gives its PlanState, `state: "done"` + doneAt, and openedAt. A lesson no plan claims
 * matches its title against the catalog for the Plan column and uses updatedAt for Opened.
 */
import { CloudOff, ListPlus, Search, SquarePen, X, Check } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { LibraryItem, PlanLesson, PlanState } from '../../../../../../shared/contracts/events'
import { cmd } from '../../../../common/wire'
import { bridge, engineMode } from '../../bridge'
import { canSend, useLesson } from '../../core/lesson'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { alpha, brand, color, copy, fill, radius2, surface, type2 } from '../../core/theme'
import { Empty, PageFrame, PageHeader, setCrumbs } from '../shell/ui'
import { useShell } from '../shell/store'
import { Skeleton } from './parts'
import { setQuery, useLibrary } from './store'
import { openLessonCard } from '../lesson-card/store'
import { LessonMenu } from './LessonMenu'
import { aboutHours, FIRST_RUN, NEXT_UP, planById, planForLesson, PLANS, planShort, START_HERE, type CatalogPlan } from '../plans/catalog'
import { PlanDialogs } from '../plans/Dialogs'
import { primeSkills, useSkills } from '../skills/store'
import { artForState, PlanPage, planTrail } from '../plans/PlanPage'
import { PlansPage } from '../plans/PlansPage'
import { AppPage, appTrail } from '../apps/AppPage'
import { loadPlans, openDialog, showLibrary, showPlan, showPlans, usePlans, type MyPlan } from '../plans/store'
import { artFor, lessonKey, lessonKeyFor, Thumb, type Art } from '../plans/Thumb'
import { motion } from 'motion/react'
import { press, spring } from '../../core/ui/motion'
import { liftCard, Page as MotionPage } from '../plans/Motion'
import { SourceTile } from '../anylink/Card'
import { pageSource } from '../anylink/link'
import { useRecommendation } from '../onboarding-quiz/store'
import { CardGrid, EntryCards, meta, MoreLink, PlanCard, RowStyle, Tabs, useWidth, type Tab } from '../plans/ui'

/** New lesson: the launcher takes a goal or a pasted YouTube link (it builds; the library never does). */
export const openLauncher = (): void => bridge.emit('launcher:toggle')

/** The Library header's actions: New plan, and New lesson as the page's one primary. */
function LibraryActions(): ReactNode {
  return (
    <div data-no-drag data-library-actions className="flex items-center gap-[10px]">
      <QuietButton label="New plan" icon={ListPlus} onClick={showPlans} />
      <PrimaryButton label="New lesson" icon={SquarePen} keyName="launcher" onClick={openLauncher} />
    </div>
  )
}

/**
 * The shell's legacy page header still asks for this (Shell.tsx). The Library now draws its own v4 header
 * (PageHeader, with LibraryActions), and the shell hides its legacy title on a page with a PageFrame, so: nothing.
 */
export function LessonSearch(): ReactNode {
  return null
}

type LibTab = 'all' | 'progress' | 'ready' | 'finished' | 'plans'

/** A library item with what the learner's plans say about it (contract: PlanLesson.libraryId / lessonId). */
type Item = LibraryItem & { plan?: PlanState; lesson?: PlanLesson }

const finished = (i: Item): boolean => i.lesson?.state === 'done' || (!!i.progress && i.progress.total > 0 && i.progress.stepIndex >= i.progress.total)
const inProgress = (i: Item): boolean => !finished(i) && (!!i.progress || i.lesson?.state === 'in_progress')

function planOf(i: Item): CatalogPlan | undefined {
  return planById(i.plan?.catalogId) ?? planForLesson(i.title)
}
/** The Plan column: the learner's plan's name, else the catalog plan the title belongs to. */
function planName(i: Item): string {
  const c = planOf(i)
  if (c) return planShort(c)
  return i.plan?.title ?? ''
}
function artOf(i: Item): Art {
  if (i.plan && !planOf(i)) return artForState(i.plan)
  const p = planOf(i)
  if (p) return artFor(p)
  const t = i.tools[0]
  return t === 'terminal' ? 'terminal' : t === 'jupyter' ? (/plot|chart/i.test(i.title) ? 'plot' : /csv|pandas|table|sales/i.test(i.title) ? 'table' : /neural|network|layer/i.test(i.title) ? 'network' : 'code') : t === 'excel' ? 'table' : 'code'
}
/** A short progress line: ink on the track (never green), a fixed width so every row's line lines up. */
function ProgressLine({ done, total, width = 86, height = 3 }: { done: number; total: number; width?: number; height?: number }): ReactNode {
  const f = total ? Math.max(0, Math.min(1, done / total)) : 0
  return (
    <span role="img" aria-label={`${done} of ${total}`} className="relative block shrink-0 overflow-hidden" style={{ width, height, borderRadius: radius2.round, background: fill.track }}>
      <span className="absolute inset-y-0 left-0 block" style={{ width: `${f * 100}%`, background: color.text, borderRadius: radius2.round }} />
    </span>
  )
}

function Passed(): ReactNode {
  return (
    <span className="flex items-center gap-[8px]" style={{ ...meta, color: color.text }}>
      <span aria-hidden className="flex items-center justify-center" style={{ width: 18, height: 18, borderRadius: radius2.round, background: color.green, color: color.onGreen }}>
        <Check size={12} strokeWidth={3} />
      </span>
      Passed
    </span>
  )
}

// ---- lesson cards ---------------------------------------------------------------------------------------------------

/** A saved lesson's snapshot key: the catalog lesson it is (by its plan lesson, else its title), or null for none. */
function lessonOf(i: Item): string | null {
  const cat = i.plan?.catalogId
  if (cat && i.lesson) {
    const at = i.plan!.lessons.indexOf(i.lesson)
    if (at >= 0) return lessonKey(cat, at)
  }
  return lessonKeyFor(i.title, planOf(i)?.id) ?? null
}

/** The card's one status line: "Step 3 of 7" with a bar, "Ready · 15 min", or a green Passed. */
function CardStatus({ item }: { item: Item }): ReactNode {
  if (finished(item)) return <Passed />
  const p = item.progress
  if (inProgress(item) && p && p.total > 0)
    return (
      <span className="flex items-center gap-[10px]">
        <ProgressLine done={p.stepIndex} total={p.total} width={72} height={6} />
        <span style={meta}>
          Step {Math.min(p.stepIndex + 1, p.total)} of {p.total}
        </span>
      </span>
    )
  return <span style={meta}>{['Ready', item.estMinutes ? `${item.estMinutes} min` : ''].filter(Boolean).join(' · ')}</span>
}

/**
 * A saved lesson as a picture card (Dec 6: the seven-column tables read as a wall of text). The picture, the title and
 * one status line; the card opens the lesson card (what it passes, its skills, Start); the menu sits on the picture.
 */
function LessonCard({ item }: { item: Item }): ReactNode {
  const page = pageSource(item.source)
  const seed = planOf(item)?.id ?? item.plan?.catalogId ?? item.plan?.id ?? item.tools[0] ?? item.id
  return (
    <motion.div className="group relative flex min-w-0 flex-col" data-lesson={item.id} data-lesson-menu-card="" whileHover={{ y: -4 }} transition={spring}>
      <motion.button
        type="button"
        whileTap={{ scale: press.scaleLarge }}
        transition={spring}
        aria-haspopup="dialog"
        aria-label={`${item.title}. Lesson details.`}
        onClick={() => openLessonCard({ kind: 'library', id: item.id })}
        className="flex min-w-0 cursor-pointer flex-col text-left outline-offset-4 focus-visible:outline-2"
        style={{ background: 'none', border: 0, padding: 0, color: color.text, outlineColor: color.text }}
      >
        <span className="relative block w-full">
          <Thumb art={artOf(item)} seed={seed} lesson={lessonOf(item)} w="100%" radius={radius2.card} />
          {page && (
            <span className="absolute" style={{ left: 8, bottom: 8 }}>
              <SourceTile kind={page.kind} w={28} h={28} radius={radius2.control} glyph={15} />
            </span>
          )}
        </span>
        <span style={{ marginTop: 10, fontSize: type2.md, lineHeight: '20px', fontWeight: 600, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{item.title}</span>
        <span style={{ marginTop: 4 }}>
          <CardStatus item={item} />
        </span>
      </motion.button>
      <span className="absolute flex items-center" style={{ top: 6, right: 6, borderRadius: radius2.control, background: alpha(brand.ink, 0.55), color: brand.paper }}>
        <LessonMenu target={{ libraryId: item.id, title: item.title, where: 'library', started: inProgress(item), done: finished(item) }} />
      </span>
    </motion.div>
  )
}

function LessonCards({ label, items, cols }: { label: string; items: Item[]; cols: number }): ReactNode {
  return (
    <section data-lesson-table={label} aria-label={label}>
      <ShelfHead>{label}</ShelfHead>
      <CardGrid cols={cols}>
        {items.map((i) => (
          <LessonCard key={i.id} item={i} />
        ))}
      </CardGrid>
    </section>
  )
}

/** A shelf's title: big enough that the page reads as a few shelves of pictures, not a form. */
function ShelfHead({ children, right }: { children: ReactNode; right?: ReactNode }): ReactNode {
  return (
    <div className="flex items-baseline justify-between" style={{ gap: 12, marginBottom: 16 }}>
      <h2 className="m-0" style={{ fontSize: type2.lg, lineHeight: '24px', fontWeight: 600, color: color.text }}>
        {children}
      </h2>
      {right}
    </div>
  )
}

// ---- plans on the Library -------------------------------------------------------------------------------------------

function MyPlanCard({ p }: { p: MyPlan }): ReactNode {
  const left = Math.max(0, p.total - p.done)
  const next = p.nextIndex != null ? p.lessons[p.nextIndex] : undefined
  const minutesLeft = p.minutesLeft ?? p.lessons.filter((l) => l.state !== 'done').reduce((n, l) => n + (l.minutes ?? Math.round((l.seconds ?? 0) / 60)), 0)
  return (
    <button type="button" data-my-plan={p.id} onClick={() => showPlan(p.catalogId && planById(p.catalogId) ? p.catalogId : p.id)} className="mg-v4-row flex min-w-0 cursor-pointer items-center gap-[18px] text-left" style={{ background: 'none', border: 0, padding: 0, borderRadius: radius2.card, color: color.text }}>
      <Thumb art={artForState(p)} seed={p.catalogId ?? p.id} w={132} h={74} radius={radius2.card} />
      <span className="flex min-w-0 flex-1 flex-col" style={{ gap: 2 }}>
        <span className="truncate" style={{ fontSize: type2.md, lineHeight: '20px', fontWeight: 600 }}>
          {p.title}
        </span>
        {next && (
          <span style={{ ...meta, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            Next · {next.title}
          </span>
        )}
        <span className="truncate" style={meta}>
          {left === 0 ? 'Every lesson passed' : `${left} ${left === 1 ? 'lesson' : 'lessons'} left · ${aboutHours(minutesLeft)}`}
        </span>
        <span className="flex items-center gap-[12px]" style={{ marginTop: 10 }}>
          <ProgressLine done={p.done} total={p.total} />
          <span style={meta}>
            {p.done} of {p.total}
          </span>
        </span>
      </span>
    </button>
  )
}

function YourPlans({ mine, cols }: { mine: MyPlan[]; cols: number }): ReactNode {
  return (
    <section data-your-plans>
      <ShelfHead right={<MoreLink onClick={showPlans}>Browse plans</MoreLink>}>Your plans</ShelfHead>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, columnGap: 32, rowGap: 20 }}>
        {mine.map((p) => (
          <MyPlanCard key={p.id} p={p} />
        ))}
      </div>
    </section>
  )
}

function StartAPlan({ ids, cols }: { ids: string[]; cols: number }): ReactNode {
  const plans = ids.map((id) => planById(id)).filter((p): p is CatalogPlan => !!p)
  return (
    <section data-start-plan>
      <ShelfHead right={<MoreLink onClick={showPlans}>All {PLANS.length} plans</MoreLink>}>Start a plan</ShelfHead>
      <CardGrid cols={cols}>
        {plans.map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
      </CardGrid>
    </section>
  )
}

/** First run: five short lessons from the catalog, each one step away from starting. */
const SHORT = [
  ['intro-python', 0],
  ['intro-sheets', 0],
  ['plotting', 0],
  ['intro-blender', 0],
  ['intro-terminal', 0]
] as const

function ShortLessons({ cols }: { cols: number }): ReactNode {
  const rows = SHORT.map(([id, n]) => ({ plan: planById(id), n })).filter((r): r is { plan: CatalogPlan; n: 0 } => !!r.plan)
  return (
    <section data-short-lessons>
      <ShelfHead>Or one short lesson</ShelfHead>
      <CardGrid cols={cols}>
        {rows.slice(0, cols * 2 > 4 ? 6 : 4).map(({ plan, n }) => {
          const l = plan.lessons[n]
          return (
            <motion.button key={plan.id} type="button" data-short={plan.id} aria-label={`Start ${l.title}`} onClick={() => bridge.send(cmd('learn', { query: l.goal, mode: 'lesson' }))} {...liftCard} className="group flex w-full min-w-0 cursor-pointer flex-col text-left" style={{ background: 'none', border: 0, padding: 0, color: color.text }}>
              <span className="block w-full">
                <Thumb art={artFor(plan)} seed={plan.id} lesson={lessonKey(plan.id, n)} w="100%" radius={radius2.card} />
              </span>
              <span className="truncate" style={{ marginTop: 10, fontSize: type2.md, lineHeight: '20px', fontWeight: 600 }}>
                {l.title}
              </span>
              <span style={meta}>{l.minutes} min</span>
            </motion.button>
          )
        })}
      </CardGrid>
    </section>
  )
}

function FirstRun({ cols }: { cols: number }): ReactNode {
  // The quick questions' plans lead (features/onboarding-quiz), then the catalog's first-run eight.
  const rec = useRecommendation()
  const ids = [...(rec?.plans ?? []), ...FIRST_RUN].filter((id, n, list) => list.indexOf(id) === n).slice(0, FIRST_RUN.length)
  return (
    <>
      <StartAPlan ids={ids} cols={cols} />
      <ShortLessons cols={cols} />
      <section>
        <ShelfHead>Or make your own</ShelfHead>
        <EntryCards />
      </section>
    </>
  )
}

// ---- the page -------------------------------------------------------------------------------------------------------

function SearchToggle(): ReactNode {
  const query = useLibrary((s) => s.query)
  const [open, setOpen] = useState(query !== '')
  if (!open)
    return (
      <button type="button" aria-label="Search lessons" onClick={() => setOpen(true)} className="flex cursor-pointer items-center justify-center" style={{ width: 28, height: 28, background: 'none', border: 0, borderRadius: radius2.control, color: color.label }}>
        <Search size={16} strokeWidth={1.8} />
      </button>
    )
  return (
    <span className="relative flex items-center">
      <Search aria-hidden size={14} strokeWidth={1.8} className="pointer-events-none absolute" style={{ left: 8, color: color.label }} />
      <input
        autoFocus
        type="search"
        aria-label="Search lessons"
        className="[&::-webkit-search-cancel-button]:hidden"
        placeholder="Search lessons"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setQuery('')
            setOpen(false)
          }
        }}
        style={{ width: 200, height: 28, padding: '0 30px 0 28px', borderRadius: radius2.control, background: surface.well, border: 0, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text, fontSize: type2.sm, outline: 'none' }}
      />
      <button type="button" aria-label="Close search" onClick={() => (setQuery(''), setOpen(false))} className="absolute flex cursor-pointer items-center justify-center" style={{ right: 2, width: 24, height: 24, background: 'none', border: 0, padding: 0, color: color.label }}>
        <X size={14} />
      </button>
    </span>
  )
}

/** Each library item with the plan lesson that built it (PlanLesson.libraryId, else lessonId). */
function withPlans(items: LibraryItem[], mine: PlanState[]): Item[] {
  const by = new Map<string, { plan: PlanState; lesson: PlanLesson }>()
  for (const plan of mine)
    for (const lesson of plan.lessons) {
      if (lesson.libraryId) by.set(lesson.libraryId, { plan, lesson })
      if (lesson.lessonId && !by.has(lesson.lessonId)) by.set(lesson.lessonId, { plan, lesson })
    }
  return items.map((i) => ({ ...i, ...by.get(i.id) }))
}

function LibraryList(): ReactNode {
  const s = useLibrary()
  const rec = useRecommendation()
  const mine = usePlans((p) => p.mine)
  const connected = useLesson((st) => st.connected)
  const [tab, setTab] = useState<LibTab>('all')
  const [ref, w] = useWidth<HTMLDivElement>()
  const q = s.query.trim().toLowerCase()
  const all = useMemo(() => withPlans(s.items, mine), [s.items, mine])
  const items = all.filter((i) => !q || i.title.toLowerCase().includes(q) || planName(i).toLowerCase().includes(q))
  const going = items.filter(inProgress)
  const done = items.filter(finished)
  const ready = items.filter((i) => !inProgress(i) && !finished(i))
  // Grows names an engine skill id through the progress snapshot: paint main's last one, ask once if there is none.
  useEffect(() => {
    void primeSkills().then(() => {
      if (!useSkills.getState().raw && (canSend('progress.get') || engineMode() === 'inline')) bridge.send(cmd('progress.get', {}))
    })
  }, [])
  const cardCols = w < 560 ? 1 : w < 820 ? 2 : 3
  const planCols = w < 760 ? 1 : 2
  const fresh = s.loaded && s.items.length === 0 && mine.length === 0
  // Four the learner hasn't added: the mock's order (data tools first once a plan is going), then the rest of Start here.
  const has = (id: string): boolean => mine.some((m) => m.id === id || m.catalogId === id)
  const toStart = (mine.length ? NEXT_UP : [...(rec?.plans ?? []), ...START_HERE]).concat(FIRST_RUN).filter((id, n, list) => list.indexOf(id) === n && !has(id)).slice(0, 4)

  // A tab with nothing in it is hidden (All always shows). Counted before the search, so tabs never jump while typing.
  const total: Record<LibTab, number> = { all: all.length, progress: all.filter(inProgress).length, finished: all.filter(finished).length, ready: 0, plans: mine.length }
  total.ready = all.length - total.progress - total.finished
  const tabs = ([
    { id: 'all', label: 'All', count: items.length },
    { id: 'progress', label: 'In progress', count: going.length },
    { id: 'ready', label: 'Ready', count: ready.length },
    { id: 'finished', label: 'Finished', count: done.length },
    { id: 'plans', label: 'Plans', count: mine.length }
  ] as Tab<LibTab>[]).filter((t) => t.id === 'all' || t.id === tab || total[t.id] > 0)
  const show = (t: LibTab): boolean => tab === 'all' || tab === t

  return (
    <MotionPage ref={ref} data-library-v4 className="flex flex-col" style={{ gap: 36 }}>
      {!s.loaded ? (
        <>
          {/* The plans can land before the lessons do: show them as soon as they arrive. */}
          {mine.length > 0 && <YourPlans mine={mine} cols={planCols} />}
          <div className="flex flex-col gap-[8px]" aria-busy aria-label="Loading your lessons">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} h={48} />
            ))}
          </div>
        </>
      ) : fresh ? (
        <FirstRun cols={cardCols} />
      ) : (
        <>
          <Tabs label="Library" tabs={tabs} value={tab} onChange={setTab} right={<SearchToggle />} />
          {s.items.length === 0 && !connected && tab !== 'plans' && (
            <Empty mark={<CloudOff aria-hidden size={28} strokeWidth={1.6} style={{ color: color.label }} />} title={`${copy.name} is offline.`} line="Your saved lessons show here when it connects." />
          )}
          {show('plans') && mine.length > 0 && !q && <YourPlans mine={mine} cols={planCols} />}
          {show('progress') && going.length > 0 && <LessonCards label="In progress" items={going} cols={cardCols} />}
          {show('ready') && ready.length > 0 && <LessonCards label="Ready to start" items={ready} cols={cardCols} />}
          {show('finished') && done.length > 0 && <LessonCards label="Finished" items={done} cols={cardCols} />}
          {q && !going.length && !ready.length && !done.length && (
            <span className="flex items-center gap-[12px]" style={meta}>
              No lessons match.
              <QuietButton label="Show all" onClick={() => setQuery('')} />
            </span>
          )}
          {tab === 'plans' && mine.length === 0 && (
            <div className="flex flex-col" style={{ gap: 16 }}>
              <span style={meta}>No plans yet.</span>
              <EntryCards />
            </div>
          )}
          {(tab === 'all' || tab === 'plans') && !q && <StartAPlan ids={toStart} cols={cardCols} />}
          {s.startError && (
            <span role="status" style={meta}>
              {s.startError.text}
            </span>
          )}
        </>
      )}
    </MotionPage>
  )
}

/** The trail the shell's top bar draws after "Library" for each view (null: the Library itself). */
function trailFor(view: ReturnType<typeof usePlans.getState>['view'], mineTitle: string | undefined): string[] | null {
  if (view.kind === 'plans') return ['Browse plans']
  if (view.kind === 'plan') return planTrail(view.id)
  if (view.kind === 'custom') return [mineTitle ?? 'Plan']
  if (view.kind === 'app') return appTrail(view.id)
  return null
}

/**
 * The top bar's crumbs are the shell's (plain text). On a deeper view, its earlier parts go back: "Library" to the
 * list, "Browse plans" to the catalog. Delegated from the page, so the shell's bar needs no Library code.
 */
function useCrumbBack(depth: number): void {
  const here = useShell((s) => s.page === 'lessons')
  useEffect(() => {
    if (depth === 0 || !here) return
    // .mg-crumb-back (plans/ui.tsx RowStyle): the earlier crumbs read as links.
    document.documentElement.classList.add('mg-crumb-back')
    const onClick = (e: MouseEvent): void => {
      const nav = document.querySelector('[data-v4-top] nav')
      const part = (e.target as Element | null)?.closest?.('[data-v4-top] nav > span')
      if (!nav || !part || part.getAttribute('aria-current') === 'page') return
      const i = [...nav.children].indexOf(part)
      if (i === 0) showLibrary()
      else if (i === 1 && depth === 2) showPlans()
    }
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      document.documentElement.classList.remove('mg-crumb-back')
    }
  }, [depth, here])
}

/** The Library page (the shell's Library entry): the list, Browse plans, or one plan, in the shell's v4 frame. */
export function Lessons(): ReactNode {
  const view = usePlans((s) => s.view)
  const customTitle = usePlans((s) => (s.view.kind === 'custom' ? s.mine.find((m) => m.id === (s.view as { id: string }).id)?.title : undefined))
  const trail = trailFor(view, customTitle)
  const key = trail?.join('/') ?? ''
  useEffect(() => {
    setCrumbs('lessons', trail)
    return () => setCrumbs('lessons', null)
    // key is the trail's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // The learner's plans: asked once per visit (the engine pushes `plans` again when one changes).
  useEffect(() => loadPlans(), [])
  useCrumbBack(trail ? trail.length : 0)
  return (
    <PageFrame data={{ 'data-lessons': '', 'data-view': view.kind }} style={{ color: color.text }}>
      {view.kind === 'plans' ? (
        <PlansPage />
      ) : view.kind === 'plan' || view.kind === 'custom' ? (
        <PlanPage id={view.id} />
      ) : view.kind === 'app' ? (
        <AppPage id={view.id} />
      ) : (
        <div className="flex flex-col" style={{ gap: 28 }}>
          <PageHeader title="Library" right={<LibraryActions />} />
          <LibraryList />
        </div>
      )}
      <PlanDialogs />
      <RowStyle />
    </PageFrame>
  )
}

/** For tests and other surfaces: open the plan dialogs from anywhere in the window. */
export { openDialog as openPlanDialog }

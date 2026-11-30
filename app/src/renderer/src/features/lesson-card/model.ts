/**
 * Feature: lesson-card. What the lesson card says about one lesson, as a plain view model (pure: no React, no bridge),
 * so every row of it is unit-tested (test/lessonCard.test.ts). The card (Card.tsx) only draws this.
 *
 * A lesson is named by a ref: a plan lesson (a catalog plan or one of the learner's plans, and its index) or a saved
 * library lesson (its library id). Everything comes from data the renderer already has: the plans catalog, the
 * learner's PlanState, the LibraryItem and its library.item preview, the dashboard's finished lessons and the skill
 * graph. A row with no data is left out (undefined), never guessed. Nothing here names a lesson.
 */
import type { CatalogLesson, LibraryItem, PlanLesson, PlanLessonState, PlanState } from '../../../../../../shared/contracts/events'
import type { DashDone } from '../dashboard/types'
import { appForTool, appName, lessonApp, toolIndex } from '../apps/model'
import { pageSource } from '../anylink/link'
import { TOOL_NAME } from '../library/parts'
import { resetPayload, type MenuTarget } from '../library/menuOptions'
import { isLibraryId, youtubeId, youtubeWatchUrl, type LibraryDetail } from '../library/sanitize'
import { planById, planForLesson, playlistById, PLANS, skillLabel } from '../plans/catalog'
import { lessonGate } from '../plans/lessonRow'

/** Which lesson the card is about. `planId`: a catalog id or the learner's plan id (myPlan matches either). */
export type LessonRef = { kind: 'plan'; planId: string; index: number } | { kind: 'library'; id: string }

export type CardSkill = { id: string; label: string }
export type CardNeed = CardSkill & { done: boolean }
export type CardSource =
  | { kind: 'video'; title: string; channel?: string; url: string }
  | { kind: 'miyagi' }
  | { kind: 'page'; site: string; author?: string; url: string }
  | { kind: 'by'; name: string }
export type CardProgress =
  | { state: 'not_started' }
  | { state: 'in_progress'; step?: number; total?: number }
  | { state: 'finished'; at?: string }
  | { state: 'skipped' }
export type CardAction =
  | { kind: 'plan'; planId: string; index: number; label: string; can: boolean; why?: string }
  | { kind: 'library'; id: string; cont: boolean; label: string; can: boolean; why?: string }

export type LessonCardView = {
  /** Stable per lesson (the dialog's ids, React keys). */
  key: string
  title: string
  /** "Intro to C · lesson 6 of 10" (planId: the plan it links to), or where a saved lesson came from. */
  kicker?: { text: string; planId?: string }
  /** One line: what you'll build. */
  build?: string
  /** The lesson's check, the same sentence as the plan table's "Passes when". */
  passes?: string
  grows: CardSkill[]
  needs: CardNeed[]
  /** Step names, when the lesson is built (a catalog lesson not built yet has only a count). */
  steps?: string[]
  stepCount?: number
  minutes?: number
  /**
   * The app it runs in, named by the app itself ("VS Code", or "VS Code · Jupyter" for a tool inside it). icon: the
   * apps feature's id for AppIcon, only for an app miyagi supports (a glyph never names another app than the words).
   */
  app?: { icon?: string; label: string }
  source?: CardSource
  progress: CardProgress
  /** What comes after it in its plan: the next lesson (a ref to open its card) or the plan's project. */
  next?: { title: string; ref?: LessonRef; project?: boolean }
  action: CardAction
  /** Restart (the lesson menu's reset): only for a lesson that was started and that the engine can find. */
  reset?: MenuTarget
  /** The library id whose preview (steps, overview) the card asks for. */
  libraryId?: string
}

export type CardSources = {
  mine: readonly PlanState[]
  items: readonly LibraryItem[]
  details: Readonly<Record<string, LibraryDetail | null | undefined>>
  /** The dashboard's finished lessons (finishedAt: ms). */
  completed?: readonly DashDone[]
  /** Skill labels the engine's progress snapshot knows (ids the catalog doesn't). */
  labels?: ReadonlyMap<string, string>
  /** The skill graph says this skill is mastered. */
  mastered?: (s: CardSkill) => boolean
  connected: boolean
  /** The engine can start saved lessons (library caps), and whether caps have answered yet. */
  canStart: boolean
  capsKnown: boolean
  /** The product's name for the offline line (copy.name). */
  name: string
}

/** Lines a card would rather drop than wrap: the brand's at most 12 words. */
const MAX_WORDS = 12
const words = (t: string): number => t.trim().split(/\s+/).filter(Boolean).length

export const refKey = (r: LessonRef): string => (r.kind === 'plan' ? `plan:${r.planId}:${r.index}` : `lib:${r.id}`)
export const sameRef = (a: LessonRef | undefined, b: LessonRef | undefined): boolean => !!a && !!b && refKey(a) === refKey(b)

/** Home's Up next names a plan lesson `${planId}:${index}` (home/data.ts planNext). Undefined for anything else. */
export function planRefFromNextId(id: string): LessonRef | undefined {
  const at = id.lastIndexOf(':')
  if (at <= 0) return undefined
  const index = Number(id.slice(at + 1))
  return Number.isInteger(index) && index >= 0 ? { kind: 'plan', planId: id.slice(0, at), index } : undefined
}

/**
 * "You'll write a palindrome checker." from a catalog goal that ends "... by writing a palindrome checker." Only a
 * goal whose last clause builds one thing ("a"/"an" + at most 10 words, no comma) gives a line; any other goal none.
 */
const BUILD_VERB: Record<string, string> = { building: 'build', writing: 'write', making: 'make', creating: 'create', coding: 'code' }
export function buildLine(goal: string | undefined): string | undefined {
  const m = goal ? /\bby (building|writing|making|creating|coding) (an? [^,;:]+?)\.?\s*$/i.exec(goal.trim()) : null
  if (!m || words(m[2]) > MAX_WORDS - 2) return undefined
  return `You’ll ${BUILD_VERB[m[1].toLowerCase()]} ${m[2]}.`
}

/** An engine overview, only when it is one short sentence (a paragraph is not "one line"). */
export function oneLine(text: string | undefined): string | undefined {
  const t = text?.trim()
  if (!t || words(t) > MAX_WORDS || /[.!?]\s+\S/.test(t)) return undefined
  return t
}

/** Every catalog skill by id (skill ids are global), for what a skill needs. */
const SKILLS = new Map(PLANS.flatMap((p) => p.skills.map((s) => [s.id, s] as const)))

function labelOf(id: string, src: Pick<CardSources, 'labels'>): string | undefined {
  return skillLabel(id) ?? src.labels?.get(id)
}

function skillsOf(ids: readonly string[], src: Pick<CardSources, 'labels'>): CardSkill[] {
  return [...new Set(ids)].map((id) => ({ id, label: labelOf(id, src) ?? '' })).filter((s) => !!s.label)
}

/** What the lesson's skills need first (catalog `needs`), each done or not yet. Done: a plan lesson growing it passed, or the graph has it mastered. */
export function needsOf(grows: readonly string[], src: Pick<CardSources, 'mine' | 'labels' | 'mastered'>, max = 4): CardNeed[] {
  const own = new Set(grows)
  const ids = [...new Set(grows.flatMap((g) => SKILLS.get(g)?.needs ?? []))].filter((id) => !own.has(id))
  const passed = new Set(src.mine.flatMap((p) => p.lessons.filter((l) => l.state === 'done').flatMap((l) => l.skillIds ?? [])))
  return skillsOf(ids, src)
    .slice(0, max)
    .map((s) => ({ ...s, done: passed.has(s.id) || !!src.mastered?.(s) }))
}

/** "Step 3 of 6": step is 1-based and never past the total. */
const stepOf = (done: number, total: number): { step: number; total: number } => ({ step: Math.min(total, Math.max(1, done + 1)), total })

function planProgress(pl: PlanLesson | undefined, item: LibraryItem | undefined): CardProgress {
  if (!pl) return { state: 'not_started' }
  if (pl.state === 'done') return { state: 'finished', at: pl.doneAt }
  if (pl.state === 'skipped') return { state: 'skipped' }
  if (pl.state === 'in_progress') {
    if (item?.progress) return { state: 'in_progress', ...stepOf(item.progress.stepIndex, item.progress.total) }
    if (pl.steps && pl.steps.total > 0) return { state: 'in_progress', ...stepOf(pl.steps.done, pl.steps.total) }
    return { state: 'in_progress' }
  }
  return { state: 'not_started' }
}

/** The plan lesson after `index` that isn't left out, or the plan's project at the end. */
function nextAfter(planId: string, index: number, lessons: ReadonlyArray<{ title: string }>, states: ReadonlyArray<PlanLessonState | undefined>, project: string | undefined): LessonCardView['next'] {
  for (let j = index + 1; j < lessons.length; j++) if (states[j] !== 'skipped') return { title: lessons[j].title, ref: { kind: 'plan', planId, index: j } }
  return project ? { title: project, project: true } : undefined
}

function itemSource(item: LibraryItem | undefined): CardSource | undefined {
  const s = item?.source
  if (s?.kind === 'youtube') {
    const vid = youtubeId(s.url)
    return vid ? { kind: 'video', title: s.title, channel: s.channel, url: youtubeWatchUrl(vid) } : undefined
  }
  if (s?.kind === 'goal' || s?.kind === 'library') return { kind: 'miyagi' }
  const page = pageSource(s)
  if (page) return { kind: 'page', site: page.site ?? page.title, author: page.author, url: page.url }
  return item?.by ? { kind: 'by', name: item.by } : undefined
}

/** "Lesson from a YouTube video": the kicker of a saved lesson no plan claims. */
const FROM: Record<string, string> = { youtube: 'From a YouTube video', goal: 'Built for a goal', library: 'From your library', web: 'From a web page', github: 'From a GitHub repo' }

function cardForPlan(ref: Extract<LessonRef, { kind: 'plan' }>, src: CardSources): LessonCardView | undefined {
  const mine = src.mine.find((m) => m.id === ref.planId || m.catalogId === ref.planId)
  const catalog = planById(ref.planId) ?? planById(mine?.catalogId)
  const cl: CatalogLesson | undefined = catalog?.lessons[ref.index]
  const pl: PlanLesson | undefined = mine?.lessons[ref.index]
  if (!cl && !pl) return undefined
  const lessons = catalog ? catalog.lessons : (mine?.lessons ?? [])
  const title = cl?.title ?? pl!.title
  const planId = catalog?.id ?? mine!.id
  const libraryId = pl?.libraryId
  const item = libraryId ? src.items.find((i) => i.id === libraryId) : undefined
  const detail = libraryId ? (src.details[libraryId] ?? undefined) : undefined
  const growIds = cl?.grows ?? pl?.skillIds ?? item?.teaches ?? []
  const steps = detail?.steps.length ? detail.steps.map((s) => s.title) : undefined
  const startable = !!(cl?.goal || pl?.libraryId || pl?.videoId || pl?.goal)
  const gate = lessonGate({ state: pl?.state, passed: pl?.state === 'done', startable }, { connected: src.connected, name: src.name })
  const tool = catalog?.tool ?? mine?.tool
  const vid = pl?.videoId && /^[A-Za-z0-9_-]{11}$/.test(pl.videoId) ? pl.videoId : undefined
  const source: CardSource | undefined = vid
    ? { kind: 'video', title: pl!.title, channel: playlistById(mine?.playlistId)?.channel, url: youtubeWatchUrl(vid) }
    : (itemSource(item) ?? (cl?.goal || pl?.goal ? { kind: 'miyagi' } : undefined))
  const progress = planProgress(pl, item)
  const target: MenuTarget = { libraryId, lessonId: pl?.lessonId, title, where: 'detail' }
  return {
    key: refKey(ref),
    title,
    kicker: { text: `${catalog?.title ?? mine!.title} · lesson ${ref.index + 1} of ${lessons.length}`, planId },
    build: buildLine(cl?.goal ?? pl?.goal) ?? oneLine(detail?.overview),
    passes: cl?.passes ?? pl?.passes,
    grows: skillsOf(growIds, src),
    needs: needsOf(growIds, src),
    steps,
    stepCount: steps?.length || pl?.stepCount || cl?.steps || item?.steps || undefined,
    minutes: cl?.minutes ?? pl?.minutes ?? (pl?.seconds ? Math.max(1, Math.round(pl.seconds / 60)) : undefined) ?? item?.estMinutes,
    app: tool ? worksIn(appForTool(tool.id)?.id, tool) : undefined,
    source,
    progress,
    next: nextAfter(planId, ref.index, lessons, lessons.map((_, j) => mine?.lessons[j]?.state), (catalog?.project ?? mine?.project ?? undefined)?.title),
    action: { kind: 'plan', planId: ref.planId, index: ref.index, label: gate.label, can: gate.can, why: gate.why },
    reset: progress.state === 'in_progress' || progress.state === 'finished' ? (resetPayload(target) ? target : undefined) : undefined,
    libraryId
  }
}

/** The plan lesson that built a saved lesson (PlanLesson.libraryId, else lessonId: the Library's own join). */
function planLessonOf(id: string, mine: readonly PlanState[]): { plan: PlanState; lesson: PlanLesson; index: number } | undefined {
  let byLesson: { plan: PlanState; lesson: PlanLesson; index: number } | undefined
  for (const plan of mine)
    for (const [index, lesson] of plan.lessons.entries()) {
      if (lesson.libraryId === id) return { plan, lesson, index }
      if (!byLesson && lesson.lessonId === id) byLesson = { plan, lesson, index }
    }
  return byLesson
}

/** The Library's rules (Library.tsx finished / inProgress), for one item and the plan lesson that built it. */
const isFinished = (i: LibraryItem, l?: PlanLesson): boolean => l?.state === 'done' || (!!i.progress && i.progress.total > 0 && i.progress.stepIndex >= i.progress.total)
const isGoing = (i: LibraryItem, l?: PlanLesson): boolean => !isFinished(i, l) && (!!i.progress || l?.state === 'in_progress')

function finishedAt(id: string, lesson: PlanLesson | undefined, completed: readonly DashDone[] | undefined): string | undefined {
  if (lesson?.doneAt) return lesson.doneAt
  const d = completed?.find((c) => !c.manual && (c.libraryId === id || c.lessonId === id || (!!lesson?.lessonId && c.lessonId === lesson.lessonId)))
  return d?.finishedAt ? new Date(d.finishedAt).toISOString() : undefined
}

function cardForLibrary(ref: Extract<LessonRef, { kind: 'library' }>, src: CardSources): LessonCardView | undefined {
  const detail = src.details[ref.id] ?? undefined
  const item = src.items.find((i) => i.id === ref.id) ?? detail?.item
  if (!item) return undefined
  const joined = planLessonOf(item.id, src.mine)
  const lesson = joined?.lesson
  const catalog = planById(joined?.plan.catalogId) ?? (joined ? undefined : planForLesson(item.title))
  const index = joined ? joined.index : catalog ? catalog.lessons.findIndex((l) => l.title.toLowerCase() === item.title.toLowerCase()) : -1
  const cl = catalog && index >= 0 ? catalog.lessons[index] : undefined
  const growIds = item.teaches?.length ? item.teaches : (lesson?.skillIds ?? cl?.grows ?? [])
  const steps = detail?.steps.length ? detail.steps.map((s) => s.title) : undefined
  const done = isFinished(item, lesson)
  const going = isGoing(item, lesson)
  const gate = lessonGate({ state: going ? 'in_progress' : done ? 'done' : undefined, passed: done, startable: true }, { connected: true, name: src.name })
  const why = src.capsKnown && !src.canStart ? 'This engine can’t start saved lessons yet.' : !item.ready ? 'Not ready yet.' : undefined
  const planTool = joined?.plan.tool ?? catalog?.tool
  const appId = lessonApp(item, TOOLS, planTool?.id) ?? appForTool(item.tools[0])?.id
  const tool = item.tools[0] ? { id: item.tools[0], label: TOOL_NAME[item.tools[0]] } : planTool
  const progress: CardProgress = done
    ? { state: 'finished', at: finishedAt(item.id, lesson, src.completed) }
    : going
      ? item.progress
        ? { state: 'in_progress', ...stepOf(item.progress.stepIndex, item.progress.total) }
        : lesson?.steps && lesson.steps.total > 0
          ? { state: 'in_progress', ...stepOf(lesson.steps.done, lesson.steps.total) }
          : { state: 'in_progress' }
      : { state: 'not_started' }
  const target: MenuTarget = { libraryId: item.id, lessonId: lesson?.lessonId, title: item.title, where: 'detail' }
  const plan = joined?.plan
  const planTitle = plan ? (planById(plan.catalogId)?.title ?? plan.title) : catalog?.title
  const total = plan ? plan.lessons.length : (catalog?.lessons.length ?? 0)
  const kicker = planTitle && index >= 0 ? { text: `${planTitle} · lesson ${index + 1} of ${total}`, planId: plan ? (plan.catalogId && planById(plan.catalogId) ? plan.catalogId : plan.id) : catalog?.id } : { text: FROM[item.source?.kind ?? ''] ?? 'Saved lesson' }
  return {
    key: refKey(ref),
    title: item.title,
    kicker,
    build: oneLine(detail?.overview) ?? buildLine(cl?.goal ?? lesson?.goal),
    passes: cl?.passes ?? lesson?.passes,
    grows: skillsOf(growIds, src),
    needs: needsOf(growIds, src),
    steps,
    stepCount: steps?.length || item.steps || undefined,
    minutes: item.estMinutes ?? lesson?.minutes ?? cl?.minutes,
    app: tool?.label ? worksIn(appId, tool) : undefined,
    source: itemSource(item),
    progress,
    // Only a lesson that sits in one of the learner's plans has a lesson after it.
    next: plan ? nextAfter(plan.id, index, plan.lessons, plan.lessons.map((l) => l.state), plan.project?.title) : undefined,
    action: { kind: 'library', id: item.id, cont: going, label: gate.label, can: item.ready && src.canStart, why },
    reset: going || done ? (resetPayload(target) ? target : undefined) : undefined,
    libraryId: item.id
  }
}

const TOOLS = toolIndex(PLANS)

/**
 * "Works in": the app's own name and glyph, so the words and the icon name one app. A tool that lives inside the app
 * follows its name ("VS Code · Jupyter"); a tool miyagi has no app for keeps its own name and no glyph.
 */
function worksIn(appId: string | undefined, tool: { id: string; label: string }): { icon?: string; label: string } {
  if (!appId) return { label: tool.label }
  const name = appName(appId, PLANS)
  const inside = tool.id !== appId && appForTool(tool.id)?.id === appId && tool.label !== name
  return { icon: appId, label: inside ? `${name} · ${tool.label}` : name }
}

/** The card for a ref, or undefined when the lesson isn't there (a plan removed, a lesson deleted). */
export function cardFor(ref: LessonRef, src: CardSources): LessonCardView | undefined {
  return ref.kind === 'plan' ? cardForPlan(ref, src) : cardForLibrary(ref, src)
}

/**
 * What the card layer shows: the card; a skeleton while a saved lesson the list doesn't have is on its way (its
 * library:get unanswered, or the list not back yet); the gone line only once that answer failed or was empty. `ask`:
 * the library id whose preview to ask for (the ref's own, else the plan lesson's built one).
 */
export function cardPhase(ref: LessonRef, view: LessonCardView | undefined, lib: { details: CardSources['details']; failed: Readonly<Record<string, boolean>>; listLoaded: boolean }): { show: 'card' | 'loading' | 'gone'; ask?: string } {
  const own = ref.kind === 'library' && isLibraryId(ref.id) ? ref.id : undefined
  const ask = own ?? view?.libraryId
  if (view) return { show: 'card', ask }
  if (!own) return { show: 'gone' }
  const answered = lib.details[own] !== undefined || !!lib.failed[own]
  return { show: answered && lib.listLoaded ? 'gone' : 'loading', ask }
}

/** "Not started", "Step 3 of 6", "Finished on Nov 21". `day`: the date in words (the card passes "Today", "Nov 21"). */
export function progressLine(p: CardProgress, day: (iso: string) => string): string {
  if (p.state === 'finished') {
    const d = p.at ? day(p.at) : ''
    return !d ? 'Finished' : d === 'Today' || d === 'Yesterday' ? `Finished ${d.toLowerCase()}` : `Finished on ${d}`
  }
  if (p.state === 'in_progress') return p.step && p.total ? `Step ${p.step} of ${p.total}` : 'In progress'
  if (p.state === 'skipped') return 'Left out of this plan'
  return 'Not started'
}

/** "6 steps · 20 min" (a part with no data is left out). */
export function sizeLine(v: Pick<LessonCardView, 'stepCount' | 'minutes'>): string {
  return [v.stepCount ? `${v.stepCount} ${v.stepCount === 1 ? 'step' : 'steps'}` : '', v.minutes ? `${v.minutes} min` : ''].filter(Boolean).join(' · ')
}

/** "Today", "Yesterday", "Nov 21" (the Library's Opened column). */
export function dayLabel(at: string, now = Date.now()): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  const days = Math.round((new Date(new Date(now).toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** The steps the card shows: the first FOLD, or all of them once "All steps" is on. */
export const STEPS_FOLD = 3
export function foldSteps(steps: readonly string[], all: boolean): { rows: string[]; hidden: number } {
  if (all || steps.length <= STEPS_FOLD) return { rows: [...steps], hidden: 0 }
  return { rows: steps.slice(0, STEPS_FOLD), hidden: steps.length - STEPS_FOLD }
}


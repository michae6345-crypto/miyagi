/**
 * Feature: onboarding-quiz. The first run's few quick questions (the founder, Dec 6: "what do you want to learn, what
 * are you familiar with ... so then it can set up a better thing for you"), as plain data and pure functions, so the
 * screens, Home, the sidebar, setup and the tests read one model.
 *
 *   (answers.ts)       QUESTIONS, QUIZ_APPS (the app tiles: add an integration there), cleanAnswers, toggle
 *   recommend(a)       what the answers change: the plans to start with (ranked), the "Start here" lesson, the short
 *                      lessons, the apps to pin, whether setup needs VS Code, the one line for You're ready.
 *                      undefined when nothing was answered: Home keeps its defaults.
 *   needsVsCode(a)     whether guided setup keeps its VS Code step (nothing answered: yes, as before)
 *   summary(a)         the Settings row's caption ("3D and CAD · Brand new")
 *
 * Levels: a brand-new learner only gets the catalog's `start` plans (a `next` plan they picked by topic leads to the
 * start plan it needs, so AI for a beginner starts with Python, never a neural net). Dabbled allows one step past a
 * start plan (numpy, pandas, Blender animation); "I know the basics" allows any plan.
 * The questions, the app registry and the answers' shape live in answers.ts (re-exported here).
 */
import type { CatalogPlan } from '../../../../../../shared/contracts/events'
import { APPS, appForTool } from '../apps/model'
import { coverForTool, type CoverKind } from '../library/home/data'
import { QUIZ_APPS, TOPICS, LEVELS, type QuizAnswers, type QuizOption, type TopicId, type LevelId } from './answers'

export * from './answers'

// ---- what the answers change ---------------------------------------------------------------------------------------

/** Which catalog plans each topic means (most by the catalog's own topic; 3D, spreadsheets and games by tool). */
const TOPIC_MATCH: Record<TopicId, (p: CatalogPlan) => boolean> = {
  code: (p) => p.topic === 'code',
  data: (p) => p.topic === 'data',
  ai: (p) => p.topic === 'ai',
  '3d': (p) => p.tool.id === 'blender',
  cad: (p) => p.topic === 'cad',
  sheets: (p) => p.tool.id === 'excel' || p.tool.id === 'sheets',
  design: (p) => p.topic === 'design',
  games: (p) => p.tool.id === 'godot' || p.tool.id === 'unity' || p.tool.id === 'unreal'
}

/** The catalog tool ids an app answer covers (answers.ts QUIZ_APPS). */
const toolsOf = (id: string): readonly string[] => QUIZ_APPS.find((a) => a.id === id)?.tools ?? []

/**
 * The friendliest first plan per area, ahead of catalog order on a tie (so Coding starts with Python, not C).
 * Plans not listed keep the catalog's order after these.
 */
const FRIENDLY = [
  'intro-python', 'intro-blender', 'intro-cad', 'intro-excel', 'intro-sheets', 'intro-figma', 'intro-jupyter', 'intro-godot',
  'intro-html-css', 'intro-javascript', 'plotting', 'pandas', 'numpy', 'llm-basics', 'intro-fusion', 'intro-vscode'
]

/** How far past a start plan a level may go: brand new 0 (start plans only), dabbled 1, the basics any. */
const REACH: Record<LevelId, number> = { new: 0, dabbled: 1, basics: 9 }

/** 0 for a start plan; else one more than the deepest plan it needs. */
export function depthOf(p: CatalogPlan, byId: ReadonlyMap<string, CatalogPlan>, seen: ReadonlySet<string> = new Set()): number {
  if (p.level === 'start' || seen.has(p.id)) return 0
  const next = new Set(seen).add(p.id)
  const needs = p.needs.map((id) => byId.get(id)).filter((x): x is CatalogPlan => !!x)
  return needs.length ? 1 + Math.max(...needs.map((n) => depthOf(n, byId, next))) : 1
}

/** The plan to start from at this reach: the plan itself, or the first plan it needs, until one is close enough. */
export function within(p: CatalogPlan, reach: number, byId: ReadonlyMap<string, CatalogPlan>): CatalogPlan {
  let at = p
  for (let i = 0; i < 8 && depthOf(at, byId) > reach; i++) {
    const up = byId.get(at.needs[0] ?? '')
    if (!up) break
    at = up
  }
  return at
}

export type QuizLesson = { id: string; planId: string; title: string; tool: string; steps: number; minutes: number; cover: CoverKind; goal: string; meta: string }

export type Recommendation = {
  /** Ranked plan ids, best first (at most 4). */
  plans: string[]
  /** Home's "Start here": the first lesson of the top plan. */
  featured: QuizLesson
  /** Home's "Or try a short one": the first lessons of the next plans (then the top plan's second lesson). */
  short: QuizLesson[]
  /** Supported apps (apps/model APPS ids) to pin in the sidebar, in APPS order. */
  pins: string[]
  /** Setup keeps its VS Code step. */
  vscode: boolean
  /** You're ready's one line ("First up: Intro to Blender."). */
  line: string
}

const lessonOf = (p: CatalogPlan, i: number): QuizLesson | undefined => {
  const l = p.lessons[i]
  if (!l) return undefined
  return {
    id: `${p.id}#${i}`,
    planId: p.id,
    title: l.title,
    tool: p.tool.label,
    steps: l.steps,
    minutes: l.minutes,
    cover: coverForTool(p.tool.id),
    goal: l.goal,
    meta: `${p.tool.label} · ${l.steps} steps · ${l.minutes} min`
  }
}

/** Ranked plans for these answers (pure; `plans` is the catalog). Empty when no topic or app points anywhere. */
export function rankPlans(a: QuizAnswers, plans: readonly CatalogPlan[]): CatalogPlan[] {
  const byId = new Map(plans.map((p) => [p.id, p]))
  // Nothing said about level: treat it as brand new, the gentle default (never a neural net first).
  const reach = REACH[a.level ?? 'new']
  const tools = new Set(a.apps.flatMap((id) => toolsOf(id)))
  const score = new Map<string, number>()
  const order = (id: string): number => {
    const f = FRIENDLY.indexOf(id)
    return f >= 0 ? f : FRIENDLY.length + plans.findIndex((p) => p.id === id)
  }
  for (const p of plans) {
    const topic = a.topics.some((t) => TOPIC_MATCH[t](p))
    const app = tools.has(p.tool.id)
    if (!topic && !app) continue
    let s = (topic ? 4 : 0) + (app ? 3 : 0)
    // Level fit: beginners lean to start plans, "the basics" to the next ones.
    if (a.level === 'basics') s += p.level === 'next' ? 2 : 0
    else s += p.level === 'start' ? 2 : 0
    // Too far for this level: count it toward the plan it starts from, a little lower than a direct match.
    const at = within(p, reach, byId)
    const k = at.id
    const v = at === p ? s : s - 1
    score.set(k, Math.max(score.get(k) ?? -Infinity, v))
  }
  return [...score.entries()]
    .sort((x, y) => y[1] - x[1] || order(x[0]) - order(y[0]))
    .map(([id]) => byId.get(id))
    .filter((p): p is CatalogPlan => !!p)
}

/** Whether these answers need the VS Code companion (code, data, AI, or VS Code or Jupyter picked). */
export function needsVsCode(a: QuizAnswers, plans?: readonly CatalogPlan[]): boolean {
  if (!a.topics.length && !a.apps.length) return true
  if (a.apps.some((id) => QUIZ_APPS.find((x) => x.id === id)?.code)) return true
  if (a.topics.some((t) => t === 'code' || t === 'data' || t === 'ai')) return true
  if (!plans) return false
  // A plan the answers lead to works in VS Code (Jupyter and the terminal count as VS Code: apps/model).
  return rankPlans(a, plans)
    .slice(0, 3)
    .some((p) => appForTool(p.tool.id)?.id === 'vscode')
}

/** The supported apps these answers mean, in the sidebar's order (only apps/model.ts APPS: an app with no page isn't pinned). */
export function pinsFor(a: QuizAnswers, ranked: readonly CatalogPlan[]): string[] {
  const want = new Set<string>()
  for (const id of a.apps) for (const t of toolsOf(id)) {
    const app = appForTool(t)
    if (app) want.add(app.id)
  }
  for (const p of ranked.slice(0, 2)) {
    const app = appForTool(p.tool.id)
    if (app) want.add(app.id)
  }
  return APPS.map((x) => x.id).filter((id) => want.has(id))
}

/** Everything the answers change, or undefined when nothing points anywhere (Home keeps its defaults). */
export function recommend(a: QuizAnswers, plans: readonly CatalogPlan[]): Recommendation | undefined {
  let ranked = rankPlans(a, plans)
  // Only a level was given: a gentle general start.
  if (!ranked.length && a.level) ranked = ['intro-python', 'intro-blender', 'intro-sheets'].map((id) => plans.find((p) => p.id === id)).filter((p): p is CatalogPlan => !!p)
  const top = ranked[0]
  const featured = top && lessonOf(top, 0)
  if (!top || !featured) return undefined
  const short = [...ranked.slice(1, 4).map((p) => lessonOf(p, 0)), lessonOf(top, 1), lessonOf(top, 2)].filter((l): l is QuizLesson => !!l).slice(0, 3)
  return {
    plans: ranked.slice(0, 4).map((p) => p.id),
    featured,
    short,
    pins: pinsFor(a, ranked),
    vscode: needsVsCode(a, plans),
    line: `First up: ${top.title}.`
  }
}

/**
 * What Home uses: recommend(), or, when the learner saw the questions and skipped them all, a gentle beginner start
 * (Intro to Python; never the neural net) with nothing pinned. Never asked (an existing learner): undefined, so Home
 * keeps its defaults.
 */
export function recommendOrStart(a: QuizAnswers, seen: boolean, plans: readonly CatalogPlan[]): Recommendation | undefined {
  const rec = recommend(a, plans)
  if (rec || !seen) return rec
  const start = recommend({ ...a, level: 'new' }, plans)
  return start && { ...start, pins: [] }
}

/** The pinned list after the quiz: the sidebar's own picks when the learner never pinned, else theirs plus these. */
export function mergePins(current: readonly string[] | null | undefined, pins: readonly string[]): string[] | undefined {
  if (!pins.length) return undefined
  const want = new Set([...(current ?? []), ...pins])
  return APPS.map((x) => x.id).filter((id) => want.has(id))
}

const label = (list: ReadonlyArray<QuizOption>, id: string | undefined): string | undefined => list.find((o) => o.id === id)?.label

/** "3D, CAD and 3D printing · Brand new" (two topics at most, then "+ 2 more"): the Settings row's caption. */
export function summary(a: QuizAnswers): string {
  const names = a.topics.map((t) => label(TOPICS, t)).filter((x): x is string => !!x)
  const what = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} + ${names.length - 2} more`
  const parts = [what, label(LEVELS, a.level)].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Not answered yet.'
}

/** The loading step's lines after the last answer: what the answers just did (one line when nothing was answered). */
export function loadingLines(rec: Recommendation | undefined, plans: readonly CatalogPlan[]): string[] {
  if (!rec) return ['Saving your answers']
  const plan = plans.find((p) => p.id === rec.plans[0])
  const names = rec.pins.map((id) => plans.find((p) => p.tool.id === id)?.tool.label ?? QUIZ_APPS.find((a) => a.id === id)?.label ?? id)
  return [`Starting you on ${plan?.title ?? rec.featured.title}`, names.length ? `Pinning ${names.slice(0, 2).join(' and ')}` : '', rec.vscode ? '' : 'Skipping VS Code setup'].filter(Boolean)
}

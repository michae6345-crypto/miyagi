/**
 * Feature: onboarding-quiz. The first run's few quick questions (the founder, Dec 6: "what do you want to learn, what
 * are you familiar with ... so then it can set up a better thing for you"), as plain data and pure functions, so the
 * screens, Home, the sidebar, setup and the tests read one model.
 *
 *   QUESTIONS          the four screens, in order: what to learn, which apps, how new, why. Every one can be skipped.
 *   cleanAnswers(raw)  answers read back from storage (untrusted): known ids only, deduped
 *   recommend(a)       what the answers change: the plans to start with (ranked), the "Start here" lesson, the short
 *                      lessons, the apps to pin, whether setup needs VS Code, the one line for You're ready.
 *                      undefined when nothing was answered: Home keeps its defaults.
 *   needsVsCode(a)     whether guided setup keeps its VS Code step (nothing answered: yes, as before)
 *   summary(a)         the Settings row's caption ("3D and CAD · Brand new")
 *
 * Levels: a brand-new learner only gets the catalog's `start` plans (a `next` plan they picked by topic leads to the
 * start plan it needs, so AI for a beginner starts with Python, never a neural net). Dabbled allows one step past a
 * start plan (numpy, pandas, Blender animation); "I know the basics" allows any plan.
 * Names come from the catalog; no app logos, names only.
 */
import type { CatalogPlan } from '../../../../../../shared/contracts/events'
import { APPS, appForTool } from '../apps/model'
import { coverForTool, type CoverKind } from '../library/home/data'

// ---- the questions -------------------------------------------------------------------------------------------------

export type TopicId = 'code' | 'data' | 'ai' | '3d' | 'cad' | 'sheets' | 'design' | 'games'
export type AppId = 'vscode' | 'jupyter' | 'blender' | 'freecad' | 'fusion' | 'excel' | 'sheets' | 'figma'
export type LevelId = 'new' | 'dabbled' | 'basics'
export type WhyId = 'school' | 'work' | 'project' | 'fun'

/** A tile's pastel (BRAND.md: pastels are for options; these answers are options). Ink text on every one. */
export type TileTone = 'sky' | 'lilac' | 'pink' | 'seafoam' | 'peach' | 'sand'

export type QuizOption<Id extends string = string> = { id: Id; label: string; tone: TileTone }
export type QuestionId = 'topics' | 'apps' | 'level' | 'why'
export type Question = { id: QuestionId; title: string; lede: string; multi: boolean; options: ReadonlyArray<QuizOption> }

export const TOPICS: ReadonlyArray<QuizOption<TopicId>> = [
  { id: 'code', label: 'Coding', tone: 'sky' },
  { id: 'data', label: 'Data and charts', tone: 'seafoam' },
  { id: 'ai', label: 'AI', tone: 'lilac' },
  { id: '3d', label: '3D', tone: 'peach' },
  { id: 'cad', label: 'CAD and 3D printing', tone: 'sand' },
  { id: 'sheets', label: 'Spreadsheets', tone: 'seafoam' },
  { id: 'design', label: 'Design', tone: 'pink' },
  { id: 'games', label: 'Games', tone: 'sky' }
]

export const APP_OPTIONS: ReadonlyArray<QuizOption<AppId>> = [
  { id: 'vscode', label: 'VS Code', tone: 'sky' },
  { id: 'jupyter', label: 'Jupyter', tone: 'lilac' },
  { id: 'blender', label: 'Blender', tone: 'peach' },
  { id: 'freecad', label: 'FreeCAD', tone: 'sand' },
  { id: 'fusion', label: 'Fusion', tone: 'pink' },
  { id: 'excel', label: 'Excel', tone: 'seafoam' },
  { id: 'sheets', label: 'Google Sheets', tone: 'seafoam' },
  { id: 'figma', label: 'Figma', tone: 'lilac' }
]

export const LEVELS: ReadonlyArray<QuizOption<LevelId>> = [
  { id: 'new', label: 'Brand new', tone: 'seafoam' },
  { id: 'dabbled', label: 'I’ve dabbled', tone: 'sky' },
  { id: 'basics', label: 'I know the basics', tone: 'lilac' }
]

export const WHYS: ReadonlyArray<QuizOption<WhyId>> = [
  { id: 'school', label: 'School', tone: 'sky' },
  { id: 'work', label: 'Work', tone: 'sand' },
  { id: 'project', label: 'A project', tone: 'peach' },
  { id: 'fun', label: 'For fun', tone: 'pink' }
]

export const QUESTIONS: readonly Question[] = [
  { id: 'topics', title: 'What do you want to learn?', lede: 'Pick as many as you like.', multi: true, options: TOPICS },
  { id: 'apps', title: 'Which apps do you use?', lede: 'Or want to. Pick any.', multi: true, options: APP_OPTIONS },
  { id: 'level', title: 'How new are you to this?', lede: 'There’s no wrong answer.', multi: false, options: LEVELS },
  { id: 'why', title: 'What’s it for?', lede: 'So miyagi knows what matters.', multi: false, options: WHYS }
]

// ---- the answers ---------------------------------------------------------------------------------------------------

export type QuizAnswers = { topics: TopicId[]; apps: AppId[]; level?: LevelId; why?: WhyId }
export const NO_ANSWERS: QuizAnswers = { topics: [], apps: [] }

const ids = <T extends string>(list: ReadonlyArray<QuizOption<T>>): readonly T[] => list.map((o) => o.id)
function cleanList<T extends string>(raw: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(raw)) return []
  return allowed.filter((id) => raw.includes(id))
}
const cleanOne = <T extends string>(raw: unknown, allowed: readonly T[]): T | undefined => allowed.find((id) => id === raw)

/** Answers from storage or the `storage` event (untrusted): known ids only, in the questions' order. */
export function cleanAnswers(raw: unknown): QuizAnswers {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: QuizAnswers = { topics: cleanList(o.topics, ids(TOPICS)), apps: cleanList(o.apps, ids(APP_OPTIONS)) }
  const level = cleanOne(o.level, ids(LEVELS))
  const why = cleanOne(o.why, ids(WHYS))
  if (level) out.level = level
  if (why) out.why = why
  return out
}

export const isEmpty = (a: QuizAnswers): boolean => !a.topics.length && !a.apps.length && !a.level && !a.why

/** What one question's answer is now (its ids, a single answer as a list of one). */
export function picked(a: QuizAnswers, q: QuestionId): string[] {
  if (q === 'topics') return [...a.topics]
  if (q === 'apps') return [...a.apps]
  const v = a[q]
  return v ? [v] : []
}

/** Tap a tile: a multi question toggles it, a single one picks it (tapping the picked one clears it). */
export function toggle(a: QuizAnswers, q: QuestionId, id: string): QuizAnswers {
  if (q === 'topics') {
    const next = a.topics.includes(id as TopicId) ? a.topics.filter((x) => x !== id) : [...a.topics, id as TopicId]
    return { ...a, topics: cleanList(next, ids(TOPICS)) }
  }
  if (q === 'apps') {
    const next = a.apps.includes(id as AppId) ? a.apps.filter((x) => x !== id) : [...a.apps, id as AppId]
    return { ...a, apps: cleanList(next, ids(APP_OPTIONS)) }
  }
  const out = { ...a }
  if (q === 'level') {
    const v = cleanOne(id, ids(LEVELS))
    if (!v || a.level === v) delete out.level
    else out.level = v
  } else {
    const v = cleanOne(id, ids(WHYS))
    if (!v || a.why === v) delete out.why
    else out.why = v
  }
  return out
}

/** Skip: this question unanswered. */
export function clearQuestion(a: QuizAnswers, q: QuestionId): QuizAnswers {
  if (q === 'topics' || q === 'apps') return { ...a, [q]: [] }
  const out = { ...a }
  delete out[q]
  return out
}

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
  games: (p) => p.tool.id === 'godot' || p.tool.id === 'unity'
}

/** The catalog tool ids an app answer covers. */
const APP_TOOLS: Record<AppId, readonly string[]> = {
  vscode: ['vscode'],
  jupyter: ['jupyter'],
  blender: ['blender'],
  freecad: ['freecad'],
  fusion: ['fusion'],
  excel: ['excel'],
  sheets: ['sheets'],
  figma: ['figma']
}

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
  const tools = new Set(a.apps.flatMap((id) => APP_TOOLS[id]))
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
  if (a.apps.includes('vscode') || a.apps.includes('jupyter')) return true
  if (a.topics.some((t) => t === 'code' || t === 'data' || t === 'ai')) return true
  if (!plans) return false
  // A plan the answers lead to works in VS Code (Jupyter and the terminal count as VS Code: apps/model).
  return rankPlans(a, plans)
    .slice(0, 3)
    .some((p) => appForTool(p.tool.id)?.id === 'vscode')
}

/** The supported apps these answers mean, in the sidebar's order (Figma, Sheets: no app page yet, so not pinned). */
export function pinsFor(a: QuizAnswers, ranked: readonly CatalogPlan[]): string[] {
  const want = new Set<string>()
  for (const id of a.apps) for (const t of APP_TOOLS[id]) {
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

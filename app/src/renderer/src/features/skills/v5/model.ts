/**
 * Feature: skills. The Skills page, v5 (the founder, Dec 6: "the skills section is super hard to navigate... actually
 * have people continue from their skills and lessons"). Pure: the engine's skill graph (../model.ts) plus the saved
 * lessons and the catalog, turned into what the page answers at a glance:
 *
 *   keepGoing   What do I do next? The skill you were last working on and the lesson that grows it (Continue).
 *   groups      What am I good at / working on? One tile per topic (a graph track): mastered of total, a ring, a picture.
 *   practice    Skills going stale: a review is due, the engine lists it on Keep fresh, or untouched for STALE_DAYS.
 *   lessonsFor  A skill's lessons, as a small path with the next one marked.
 *   actionFor   Every skill's one button, never a dead end: Continue / Start its lesson, Practice it, or (locked) Start
 *               the skill it needs first.
 *
 * Nothing here is invented as progress: states, counts and steps come from the graph and the saved lessons.
 */
import type { LibraryItem } from '../../../../../../../shared/contracts/events'
import type { DashNext } from '../../dashboard/types'
import { PLANS, planForLesson, type CatalogPlan } from '../../plans/catalog'
import type { Art } from '../../plans/Thumb'
import type { SkillGraph, SkillGraphNode } from '../model'

/** A mastered skill not practiced for this long is going stale (the engine's first review comes after 3 days). */
export const STALE_DAYS = 21
const DAY = 86_400_000

// ---- a skill's lessons ----------------------------------------------------------------------------------------------

/** Where a lesson lives: a saved lesson (library id), a catalog plan's lesson, or none yet (built from a goal). */
export type LessonPlace = { kind: 'library'; id: string } | { kind: 'plan'; planId: string; index: number } | { kind: 'goal'; goal: string }

export type SkillLesson = {
  title: string
  place: LessonPlace
  /** The saved lesson's own progress, when there is some. */
  step?: { index: number; total: number; title?: string }
  minutes?: number
  passed: boolean
  /** The one to press: started and not finished, else the first not passed. */
  current?: boolean
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** The catalog plan a track stands for: the same name ("numpy", "pandas"), else the plan sharing the most skill names. */
export function planForTrack(label: string, skillLabels: readonly string[]): CatalogPlan | undefined {
  const want = norm(label)
  const named = PLANS.find((p) => norm(p.title) === want || p.id === want.replace(/\s+/g, '-') || norm(p.track ?? '') === want)
  if (named) return named
  const words = want.split(' ').filter((w) => w.length > 2 && w !== 'basics' && w !== 'intro')
  const byWord = PLANS.find((p) => words.length > 0 && words.every((w) => norm(p.title).includes(w)))
  if (byWord) return byWord
  const mine = new Set(skillLabels.map(norm))
  let best: CatalogPlan | undefined
  let hits = 0
  for (const p of PLANS) {
    const n = p.skills.filter((s) => mine.has(norm(s.label))).length
    if (n > hits) [best, hits] = [p, n]
  }
  return hits >= 2 ? best : undefined
}

/** Catalog lessons that grow a skill with this name: the track's own plan first, then a plan that is the only one to have it. */
function catalogLessons(label: string, plan: CatalogPlan | undefined): Array<{ planId: string; index: number; title: string; minutes: number }> {
  const want = norm(label)
  const from = (p: CatalogPlan): Array<{ planId: string; index: number; title: string; minutes: number }> => {
    const skill = p.skills.find((s) => norm(s.label) === want)
    if (!skill) return []
    return p.lessons.flatMap((l, index) => (l.grows.includes(skill.id) ? [{ planId: p.id, index, title: l.title, minutes: l.minutes }] : []))
  }
  if (plan) {
    const own = from(plan)
    if (own.length) return own
  }
  const owners = PLANS.filter((p) => p.skills.some((s) => norm(s.label) === want))
  return owners.length === 1 ? from(owners[0]) : []
}

/**
 * The lessons that grow a skill, in order, with the one to press marked:
 *   1. the graph's own lessons (saved ones by library id; their step from the saved lesson)
 *   2. the engine's suggestions (progress.next) that unlock it
 *   3. the catalog's lessons that grow a skill of the same name
 *   4. none of those: one lesson built for it ("Teach me <skill>")
 */
export function lessonsFor(n: SkillGraphNode, g: SkillGraph, items: readonly LibraryItem[], next: readonly DashNext[] = []): SkillLesson[] {
  const mastered = n.state === 'mastered'
  const out: SkillLesson[] = []
  const seen = new Set<string>()
  const add = (l: SkillLesson): void => {
    const key = norm(l.title)
    if (seen.has(key)) return
    seen.add(key)
    out.push(l)
  }
  // A lesson that isn't saved: the catalog lesson with that title, else one built from the skill.
  const placeOf = (title: string, lib: string | undefined): LessonPlace => {
    if (lib) return { kind: 'library', id: lib }
    const plan = planForLesson(title)
    const index = plan ? plan.lessons.findIndex((x) => norm(x.title) === norm(title)) : -1
    return plan && index >= 0 ? { kind: 'plan', planId: plan.id, index } : { kind: 'goal', goal: `Teach me ${n.label}` }
  }
  // The engine's own pick for this skill first: it knows the step to continue at.
  const pick = g.next?.skillId === n.id ? g.next : undefined
  if (pick?.lessonTitle) {
    const lib = pick.libraryId
    const item = lib ? items.find((i) => i.id === lib) : undefined
    const total = item?.progress?.total ?? pick.stepCount
    const index = item?.progress?.stepIndex ?? pick.stepIndex
    add({
      title: item?.title ?? pick.lessonTitle,
      place: pick.goal && !lib && !planForLesson(pick.lessonTitle) ? { kind: 'goal', goal: pick.goal } : placeOf(pick.lessonTitle, lib),
      step: total && index !== undefined ? { index: Math.min(index, total - 1), total, title: item?.progress?.stepTitle } : undefined,
      minutes: pick.estMinutes ?? item?.estMinutes,
      passed: false
    })
  }
  for (const l of n.lessons) {
    if (l.role === 'uses') continue
    const lib = l.libraryId ?? (items.some((i) => i.id === l.lessonId) ? l.lessonId : undefined)
    const item = lib ? items.find((i) => i.id === lib) : undefined
    const title = item?.title ?? l.title
    if (!title) continue
    const p = item?.progress
    const step = p && p.total > 0 ? { index: Math.min(p.stepIndex, p.total - 1), total: p.total, title: p.stepTitle } : undefined
    add({
      title,
      place: placeOf(title, lib),
      step,
      minutes: item?.estMinutes,
      // A lesson behind a mastered skill is done; one in progress is not, whatever the skill says.
      passed: mastered && !l.inProgress && !step
    })
  }
  for (const s of next) {
    if (!s.unlocks.includes(n.id)) continue
    add({ title: s.title, place: s.id ? { kind: 'library', id: s.id } : { kind: 'goal', goal: s.goal }, minutes: s.estMinutes, passed: false })
  }
  if (!out.length) {
    const track = g.tracks.find((t) => t.id === n.track)
    const plan = track ? planForTrack(track.label, track.nodeIds.map((id) => g.byId[id]?.label ?? '')) : undefined
    for (const c of catalogLessons(n.label, plan)) add({ title: c.title, place: { kind: 'plan', planId: c.planId, index: c.index }, minutes: c.minutes, passed: mastered })
  }
  if (!out.length) add({ title: `Learn ${n.label}`, place: { kind: 'goal', goal: `Teach me ${n.label}` }, passed: mastered })
  const cur = out.findIndex((l) => !!l.step && !l.passed)
  const first = cur >= 0 ? cur : out.findIndex((l) => !l.passed)
  if (first >= 0) out[first] = { ...out[first], current: true }
  return out
}

// ---- the one button -------------------------------------------------------------------------------------------------

export type SkillAction =
  | { kind: 'continue' | 'start'; skill: SkillGraphNode; lesson: SkillLesson }
  | { kind: 'practice'; skill: SkillGraphNode; lesson: SkillLesson }
  /** Locked: start what it needs first (`skill` is the needed one, `for` the locked one). */
  | { kind: 'needs'; skill: SkillGraphNode; for: SkillGraphNode; lesson: SkillLesson }

/** The first skill to do before a locked one: a needed skill that can start now, walking back through what it needs. */
export function firstNeeded(n: SkillGraphNode, g: SkillGraph, seen = new Set<string>()): SkillGraphNode | undefined {
  for (const id of n.needs) {
    const m = g.byId[id]
    if (!m || seen.has(id)) continue
    seen.add(id)
    if (m.state === 'ready' || m.state === 'practicing') return m
    const deeper = firstNeeded(m, g, seen)
    if (deeper) return deeper
  }
  return undefined
}

export function actionFor(n: SkillGraphNode, g: SkillGraph, items: readonly LibraryItem[], next: readonly DashNext[] = []): SkillAction {
  if (n.state === 'locked') {
    const need = firstNeeded(n, g)
    if (need) return { kind: 'needs', skill: need, for: n, lesson: pickLesson(lessonsFor(need, g, items, next)) }
  }
  const lessons = lessonsFor(n, g, items, next)
  if (n.state === 'mastered') return { kind: 'practice', skill: n, lesson: lessons[0] }
  const lesson = pickLesson(lessons)
  return { kind: n.state === 'practicing' || !!lesson.step ? 'continue' : 'start', skill: n, lesson }
}

const pickLesson = (ls: SkillLesson[]): SkillLesson => ls.find((l) => l.current) ?? ls[0]

/** The button's words: "Continue", "Start", "Practice", "Start Arrays first" (locked). */
export function actionLabel(a: SkillAction): string {
  if (a.kind === 'continue') return 'Continue'
  if (a.kind === 'start') return 'Start'
  if (a.kind === 'practice') return 'Practice'
  return `${a.skill.state === 'practicing' ? 'Continue' : 'Start'} ${a.skill.label} first`
}

// ---- What do I do next? ---------------------------------------------------------------------------------------------

export type KeepGoing = { skill: SkillGraphNode; group?: SkillGroup; action: SkillAction; first: boolean }

/**
 * The hero: the skill you were last working on (practicing, most recently practiced; a lesson in progress breaks a
 * tie), else the engine's next pick, else the first skill that can start. `first`: nothing started yet.
 */
export function keepGoing(g: SkillGraph, items: readonly LibraryItem[], next: readonly DashNext[] = []): KeepGoing | undefined {
  const skills = g.nodes.filter((n) => n.kind === 'skill')
  const going = skills
    .filter((n) => n.state === 'practicing')
    .sort((a, b) => (b.lastPracticedAt ?? 0) - (a.lastPracticedAt ?? 0) || Number(b.lessons.some((l) => l.inProgress)) - Number(a.lessons.some((l) => l.inProgress)))
  const pick = going[0] ?? (g.next ? g.byId[g.next.skillId] : undefined) ?? skills.find((n) => n.state === 'ready')
  if (!pick) return undefined
  const first = !skills.some((n) => n.state === 'mastered' || n.state === 'practicing')
  return { skill: pick, group: groupsOf(g).find((x) => x.id === pick.track), action: actionFor(pick, g, items, next), first }
}

// ---- What am I good at / working on? ---------------------------------------------------------------------------------

export type SkillGroup = {
  id: string
  label: string
  /** Its picture with no plan of its own (plans/Thumb); with `seed` the view draws the plan's own (artForId). */
  art: Art
  seed?: string
  /** Skills only (a capstone is the group's last stop, not counted). */
  skills: SkillGraphNode[]
  /** The capstone(s) at the end, if any. */
  projects: SkillGraphNode[]
  mastered: number
  practicing: number
  total: number
  /** The skill to do next in this group. */
  next?: SkillGraphNode
  /** ms: the last time any of its skills was practiced. */
  lastAt?: number
}

/** The skill to do next in a list: practicing first, then one that can start, then the locked one closest to opening. */
export function nextIn(ns: readonly SkillGraphNode[]): SkillGraphNode | undefined {
  return ns.find((n) => n.state === 'practicing') ?? ns.find((n) => n.state === 'ready') ?? [...ns].filter((n) => n.state === 'locked').sort((a, b) => a.needs.length - b.needs.length)[0]
}

/** One group per track, the ones you're working on first (most recent first), then the rest in the engine's order, all mastered last. */
export function groupsOf(g: SkillGraph): SkillGroup[] {
  const out = g.tracks.map((t, order) => {
    const ns = t.nodeIds.map((id) => g.byId[id]).filter((n): n is SkillGraphNode => !!n)
    const skills = ns.filter((n) => n.kind === 'skill')
    const plan = planForTrack(t.label, skills.map((n) => n.label))
    const lastAt = Math.max(0, ...skills.map((n) => n.lastPracticedAt ?? 0)) || undefined
    return {
      order,
      group: {
        id: t.id,
        label: t.label,
        art: artGuess(t.label),
        seed: plan?.id,
        skills,
        projects: ns.filter((n) => n.kind === 'capstone'),
        mastered: skills.filter((n) => n.state === 'mastered').length,
        practicing: skills.filter((n) => n.state === 'practicing').length,
        total: skills.length,
        next: nextIn(skills) ?? nextIn(ns),
        lastAt
      } satisfies SkillGroup
    }
  })
  const rank = (x: SkillGroup): number => (x.total > 0 && x.mastered === x.total ? 2 : x.practicing > 0 ? 0 : 1)
  return out
    .filter((x) => x.group.skills.length + x.group.projects.length > 0)
    .sort((a, b) => rank(a.group) - rank(b.group) || (rank(a.group) === 0 ? (b.group.lastAt ?? 0) - (a.group.lastAt ?? 0) : 0) || a.order - b.order)
    .map((x) => x.group)
}

/** A picture for a topic with no catalog plan, from its name. */
function artGuess(label: string): Art {
  const l = label.toLowerCase()
  if (/neural|network|model|learn|ai\b|torch|tensor/.test(l)) return 'network'
  if (/plot|chart|graph/.test(l)) return 'plot'
  if (/data|pandas|numpy|table|sheet|excel|sql/.test(l)) return 'table'
  if (/blender|3d|render/.test(l)) return 'mug'
  if (/cad|print/.test(l)) return 'plate'
  if (/web|html|css|react|javascript/.test(l)) return 'web'
  if (/git/.test(l)) return 'git'
  if (/terminal|shell|bash/.test(l)) return 'terminal'
  return 'code'
}

// ---- Practice -------------------------------------------------------------------------------------------------------

export type PracticeItem = { skill: SkillGraphNode; why: 'due' | 'stale'; days?: number }

/** Up to `max` mastered skills going stale: due for a review (or on Keep fresh) first, then the longest untouched. */
export function practiceList(g: SkillGraph, now: number, max = 3): PracticeItem[] {
  const due = g.nodes.filter((n) => n.kind === 'skill' && n.state === 'mastered' && (n.review || g.keepFresh.includes(n.id)))
  const dueIds = new Set(due.map((n) => n.id))
  const stale = g.nodes
    .filter((n) => n.kind === 'skill' && n.state === 'mastered' && !dueIds.has(n.id) && n.lastPracticedAt !== undefined && now - n.lastPracticedAt > STALE_DAYS * DAY)
    .sort((a, b) => (a.lastPracticedAt ?? 0) - (b.lastPracticedAt ?? 0))
  const days = (n: SkillGraphNode): number | undefined => (n.lastPracticedAt ? Math.max(1, Math.round((now - n.lastPracticedAt) / DAY)) : undefined)
  return [...due.map((n) => ({ skill: n, why: 'due' as const, days: days(n) })), ...stale.map((n) => ({ skill: n, why: 'stale' as const, days: days(n) }))].slice(0, max)
}

/** The three numbers under the title: mastered, working on, to practice. */
export function counts(g: SkillGraph, now: number): { mastered: number; working: number; practice: number } {
  const skills = g.nodes.filter((n) => n.kind === 'skill')
  return {
    mastered: skills.filter((n) => n.state === 'mastered').length,
    working: skills.filter((n) => n.state === 'practicing').length,
    practice: practiceList(g, now, Infinity).length
  }
}

/** The state of a skill in one or two words, for its stop on a path and its page. */
export function stateWord(n: SkillGraphNode): string {
  if (n.state === 'mastered') return 'Mastered'
  if (n.state === 'practicing') return n.evidence ? `${n.evidence.done} of ${n.evidence.total} steps` : 'Working on it'
  if (n.state === 'ready') return 'Ready to start'
  return 'Locked'
}

// ---- Every skill a topic needs ----------------------------------------------------------------------------------------

/** A label's words, stemmed loosely: "Indexing, slicing" ~ "Indexing and slicing", "Reading a CSV" ~ "Reading CSVs". */
const LOOSE_DROP = new Set(['and', 'a', 'an', 'the', 'of', 'with', 'to', 'by', 'in', 'as'])
const looseWords = (label: string): string[] =>
  norm(label)
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !LOOSE_DROP.has(w))
    .map((w) => w.replace(/(ing|ies|es|s|e)$/, ''))
export const looseKey = (label: string): string => looseWords(label).join('')

/**
 * The same skill under two names: the same words, or one name's words all inside the other's ("Variables" and
 * "Variables and types", "Group by" and "Group and summarize"), or the same letters run together ("groupby").
 */
export function sameSkill(a: string, b: string): boolean {
  const x = looseWords(a)
  const y = looseWords(b)
  if (!x.length || !y.length) return false
  if (x.join('') === y.join('') || norm(a).replace(/[^a-z0-9]/g, '') === norm(b).replace(/[^a-z0-9]/g, '')) return true
  const [small, big] = x.length <= y.length ? [x, y] : [y, x]
  return small[0] === big[0] && small.every((w) => big.includes(w))
}

/**
 * The graph with each topic filled out to every skill its catalog plan teaches (the founder, Dec 6: "make sure all of
 * the skills breaking up ... for a topic you need to know is included"). The engine only sends skills the learner has
 * met; the plan names the whole topic. A plan skill the graph already has (by name, loosely) is that node; the rest
 * are added as skills not started: ready when what they need (by the plan) is mastered, else locked on the first
 * thing they need. Nothing added is ever shown as progress, and each one's lesson is the plan's own.
 */
export function withCatalog(g: SkillGraph): SkillGraph {
  const learner = g.nodes.filter((n) => n.kind === 'skill')
  const taken = new Set<string>()
  // The learner's node for a plan skill: the same name first, then a looser match; each node stands for one plan skill.
  const match = (label: string, claim: boolean): SkillGraphNode | undefined => {
    const n = learner.find((x) => !taken.has(x.id) && looseKey(x.label) === looseKey(label)) ?? learner.find((x) => !taken.has(x.id) && sameSkill(x.label, label))
    if (n && claim) taken.add(n.id)
    return n
  }
  const byLabel = (label: string): SkillGraphNode | undefined => learner.find((x) => looseKey(x.label) === looseKey(label)) ?? learner.find((x) => sameSkill(x.label, label))
  const added: SkillGraphNode[] = []
  const tracks = g.tracks.map((t) => {
    const own = t.nodeIds.map((id) => g.byId[id]).filter((n): n is SkillGraphNode => !!n)
    const plan = planForTrack(t.label, own.filter((n) => n.kind === 'skill').map((n) => n.label))
    if (!plan) return t
    // Catalog id -> the node that stands for it (the learner's own, or one added here).
    const idFor = new Map<string, string>()
    const forCat = (catId: string): SkillGraphNode | undefined => {
      const id = idFor.get(catId)
      if (id) return g.byId[id] ?? added.find((a) => a.id === id)
      // A need from another plan ("Lists" for numpy's Arrays): the learner's node with that name, if any.
      for (const p of PLANS) {
        const s = p.skills.find((k) => k.id === catId)
        if (s) return byLabel(s.label)
      }
      return undefined
    }
    const mine: Array<{ index: number; node: SkillGraphNode }> = []
    plan.skills.forEach((s, index) => {
      const have = match(s.label, true)
      if (have) {
        idFor.set(s.id, have.id)
        return
      }
      const id = `cat:${s.id}`
      idFor.set(s.id, id)
      const node: SkillGraphNode = {
        id,
        label: s.label,
        track: t.id,
        kind: 'skill',
        state: 'ready',
        review: false,
        lessons: [],
        proofIds: [],
        requires: [],
        needs: [],
        depth: 0,
        onGoalPath: false,
        isGoal: false,
        isNext: false
      }
      added.push(node)
      mine.push({ index, node })
    })
    // What each added skill needs, now every plan skill has a node.
    for (const { index, node } of mine) {
      const reqs = plan.skills[index].needs.map(forCat).filter((n): n is SkillGraphNode => !!n)
      node.requires = reqs.map((n) => n.id)
      node.depth = 1 + Math.max(0, ...reqs.map((n) => n.depth))
    }
    // States in plan order, so an added skill that needs another added one sees its state.
    for (const { node } of mine) {
      node.needs = node.requires.filter((id) => (g.byId[id] ?? added.find((a) => a.id === id))?.state !== 'mastered')
      node.state = node.needs.length ? 'locked' : 'ready'
    }
    // Order: the learner's skills as the engine sent them, each added skill just before the first one that comes later
    // in the plan, the rest at the end, the projects last.
    const planIndex = (n: SkillGraphNode): number => plan.skills.findIndex((s) => idFor.get(s.id) === n.id)
    const ids: string[] = []
    const left = [...mine]
    for (const n of own.filter((x) => x.kind === 'skill')) {
      const at = planIndex(n)
      if (at >= 0) while (left.length && left[0].index < at) ids.push(left.shift()!.node.id)
      ids.push(n.id)
    }
    ids.push(...left.map((x) => x.node.id), ...own.filter((x) => x.kind !== 'skill').map((x) => x.id))
    return { ...t, nodeIds: ids, total: t.total + mine.length }
  })
  if (!added.length) return g
  const nodes = [...g.nodes, ...added]
  return { ...g, nodes, tracks, byId: Object.fromEntries(nodes.map((n) => [n.id, n])) }
}

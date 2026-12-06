/**
 * The Skills page, v5 (features/skills/v5/model.ts): what it answers at a glance, from the mock learners.
 *   - Keep going is the skill you were last working on, with its saved lesson and step (Home's Continue agrees).
 *   - One group per topic, the ones you're working on first, all-mastered last; counts are the graph's.
 *   - No dead ends: every skill in every mock learner has a button that starts a real lesson.
 *   - A locked skill's button starts what it needs first; a mastered one's is Practice.
 *   - Practice lists due reviews first, then skills untouched for STALE_DAYS.
 *   - Each topic lists every skill its catalog plan teaches, the learner's own skills standing for theirs.
 * Run: node --import tsx --import ./test/setup.mjs --test test/skillsV5.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import type { LibraryItem } from '../../shared/contracts/events'
import type { DashNext } from '../src/renderer/src/features/dashboard/types'
import { buildSkillGraph, type SkillGraph } from '../src/renderer/src/features/skills/model'
import { actionFor, actionLabel, counts, groupsOf, keepGoing, lessonsFor, planForTrack, practiceList, sameSkill, STALE_DAYS, withCatalog } from '../src/renderer/src/features/skills/v5/model'
import { planById } from '../src/renderer/src/features/plans/catalog'

type Seg = { type: string; payload: Record<string, unknown> }
const scenario = (name: string): Record<string, Seg[]> => (JSON.parse(readFileSync(join(import.meta.dirname, '..', 'mock', 'scenarios', `${name}.json`), 'utf8')) as { segments: Record<string, Seg[]> }).segments
const progressOf = (name: string, seg: string): Record<string, unknown> => scenario(name)[seg].find((x) => x.type === 'progress')!.payload

const NOW = Date.parse('2026-11-20T12:00:00')
const HD = scenario('home-dashboard')
const HD_PROGRESS = progressOf('home-dashboard', 'hd_progress')
const HD_ITEMS = HD.hd_library[0].payload.items as LibraryItem[]
const HD_NEXT = (HD_PROGRESS.next as Array<DashNext & { unlocks?: string[] }>).map((n) => ({ ...n, unlocks: n.unlocks ?? [] }))
const hd = (): SkillGraph => buildSkillGraph(HD_PROGRESS, NOW)!

describe('Keep going: what do I do next?', () => {
  it('is the skill last worked on, with its saved lesson and step (the same lesson Home continues)', () => {
    const k = keepGoing(hd(), HD_ITEMS, HD_NEXT)!
    assert.equal(k.skill.label, 'Training with fit')
    assert.equal(k.action.kind, 'continue')
    assert.equal(actionLabel(k.action), 'Continue')
    assert.deepEqual(k.action.lesson.place, { kind: 'library', id: 'hd_mnist' })
    assert.deepEqual(k.action.lesson.step, { index: 3, total: 7, title: 'Train it' })
    assert.equal(k.group?.label, 'Neural networks')
    assert.equal(k.first, false)
  })
  it('a learner who has started nothing gets "Start here" on a skill that can start', () => {
    const g = hd()
    const fresh: SkillGraph = { ...g, next: null, nodes: g.nodes.map((n) => ({ ...n, state: n.needs.length || n.requires.length ? 'locked' : 'ready', review: false })) }
    fresh.byId = Object.fromEntries(fresh.nodes.map((n) => [n.id, n]))
    const k = keepGoing(fresh, [], [])!
    assert.equal(k.first, true)
    assert.equal(k.skill.state, 'ready')
    assert.equal(k.action.kind, 'start')
  })
})

describe('Your skills: one tile per topic', () => {
  it('working-on topics first (most recent first), then the rest, all mastered last; counts from the graph', () => {
    const gs = groupsOf(hd())
    assert.deepEqual(
      gs.map((x) => [x.label, x.mastered, x.total]),
      [
        ['Neural networks', 2, 5],
        ['pandas', 2, 6],
        ['numpy', 2, 4],
        ['Python basics', 4, 4]
      ]
    )
    assert.equal(gs[0].next?.label, 'Training with fit')
    assert.equal(gs[3].next, undefined)
    const c = counts(hd(), NOW)
    assert.equal(c.mastered, 10)
    assert.equal(c.working, 3)
  })
  it('a topic gets its catalog plan picture by name, else by shared skills, else none', () => {
    assert.equal(planForTrack('numpy', [])?.id, 'numpy')
    assert.equal(planForTrack('Neural networks', [])?.id, 'neural-networks')
    assert.equal(planForTrack('Python basics', [])?.id, 'intro-python')
    assert.equal(planForTrack('Underwater basket weaving', ['Reeds']), undefined)
  })
})

describe('No dead ends: every skill leads to a lesson in one click', () => {
  const learners: Array<[string, string]> = [
    ['home-dashboard', 'hd_progress'],
    ['skills', 'skills_progress'],
    ['ui-v4', 'uiv4_progress'],
    ['progress', 'prog_data']
  ]
  for (const [name, seg] of learners) {
    it(`${name}: each skill's button names a lesson that exists or can be built`, () => {
      const g = buildSkillGraph(progressOf(name, seg), NOW)!
      assert.ok(g.nodes.length > 0)
      for (const n of g.nodes) {
        const a = actionFor(n, g, name === 'home-dashboard' ? HD_ITEMS : [], name === 'home-dashboard' ? HD_NEXT : [])
        assert.ok(a.lesson, `${n.label} has a lesson`)
        const p = a.lesson.place
        if (p.kind === 'plan') assert.ok(planById(p.planId)?.lessons[p.index], `${n.label}: catalog lesson ${p.planId}#${p.index}`)
        if (p.kind === 'library') assert.match(p.id, /^[A-Za-z0-9_-]+$/)
        if (p.kind === 'goal') assert.ok(p.goal.length > 3)
        assert.ok(lessonsFor(n, g, [], []).length > 0, `${n.label} has a lessons path`)
        if (n.state === 'mastered') assert.equal(a.kind, 'practice')
      }
    })
  }
  it('a locked skill starts what it needs first; a skill with no lesson of its own uses the engine suggestion', () => {
    const g = hd()
    const vec = actionFor(g.byId.np_vec, g, HD_ITEMS, HD_NEXT)
    assert.equal(vec.kind, 'needs')
    assert.equal(actionLabel(vec), 'Continue Broadcasting first')
    const pivot = actionFor(g.byId.pd_pivot, g, HD_ITEMS, HD_NEXT)
    assert.equal(actionLabel(pivot), 'Start groupby first')
    const conv = actionFor(g.byId.nn_conv, g, HD_ITEMS, HD_NEXT)
    assert.equal(conv.kind, 'start')
    assert.deepEqual(conv.lesson.place, { kind: 'library', id: 'hd_cnn' })
  })
  it('the lesson to press on a skill is the one in progress', () => {
    const g = hd()
    const ls = lessonsFor(g.byId.pd_csv, g, HD_ITEMS, HD_NEXT)
    assert.deepEqual(
      ls.map((l) => [l.title, l.passed, !!l.current]),
      [
        ['Group and summarize sales with pandas', true, false],
        ['Clean a CSV with pandas', false, true]
      ]
    )
  })
})

describe('Practice: skills going stale', () => {
  it('due reviews and Keep fresh first, then the longest untouched, never a skill not mastered', () => {
    const g = hd()
    const p = practiceList(g, NOW, 10)
    assert.ok(p.length >= 2)
    const firstStale = p.findIndex((x) => x.why === 'stale')
    assert.ok(firstStale === -1 || p.slice(firstStale).every((x) => x.why === 'stale'))
    for (const x of p) {
      assert.equal(x.skill.state, 'mastered')
      if (x.why === 'stale') assert.ok((x.days ?? 0) > STALE_DAYS)
    }
    assert.deepEqual(
      p.filter((x) => x.why === 'due').map((x) => x.skill.id),
      g.nodes.filter((n) => n.state === 'mastered' && (n.review || g.keepFresh.includes(n.id))).map((n) => n.id)
    )
    assert.equal(counts(g, NOW).practice, p.length)
  })
})

describe('Every skill a topic needs (withCatalog)', () => {
  it('fills each topic with its plan\'s skills, never twice under another name, never as progress', () => {
    const g0 = hd()
    const g = withCatalog(g0)
    const numpy = groupsOf(g).find((x) => x.id === 'numpy')!
    assert.deepEqual(
      numpy.skills.map((n) => n.label),
      ['Arrays', 'Shape and dtype', 'Indexing and slicing', 'Math along an axis', 'Broadcasting', 'Boolean masks', 'Random numbers', 'Vectorising loops', 'Dot and matrices']
    )
    // Mastered and working-on counts are the engine's alone.
    assert.deepEqual(counts(g, NOW), counts(g0, NOW))
    for (const n of g.nodes.filter((x) => x.id.startsWith('cat:'))) {
      assert.ok(n.state === 'ready' || n.state === 'locked', `${n.label} is ${n.state}`)
      assert.equal(n.needs.length > 0, n.state === 'locked')
    }
    // "Variables and types" stands for the plan's "Variables": Python basics has no second Variables.
    const py = groupsOf(g).find((x) => x.label === 'Python basics')!
    assert.equal(py.skills.filter((n) => /^variables/i.test(n.label)).length, 1)
    assert.equal(py.total, planById('intro-python')!.skills.length)
  })
  it('an added skill opens on its plan lesson, and waits on what the plan says it needs', () => {
    const g = withCatalog(hd())
    const shape = g.byId['cat:np.shape']
    assert.equal(shape.state, 'ready') // needs Arrays, mastered
    const a = actionFor(shape, g, HD_ITEMS, HD_NEXT)
    assert.equal(a.kind, 'start')
    assert.deepEqual(a.lesson.place, { kind: 'plan', planId: 'numpy', index: planById('numpy')!.lessons.findIndex((l) => l.grows.includes('np.shape')) })
    const axis = g.byId['cat:np.axis']
    assert.equal(axis.state, 'locked')
    assert.deepEqual(axis.needs, ['cat:np.shape'])
    assert.equal(actionLabel(actionFor(axis, g, HD_ITEMS, HD_NEXT)), 'Start Shape and dtype first')
  })
  it('names match loosely, but not across different ideas', () => {
    assert.ok(sameSkill('Indexing, slicing', 'Indexing and slicing'))
    assert.ok(sameSkill('Reading a CSV', 'Reading CSVs'))
    assert.ok(sameSkill('Group by', 'groupby'))
    assert.ok(sameSkill('Variables', 'Variables and types'))
    assert.ok(!sameSkill('Gradient descent', 'Gradients by hand'))
    assert.ok(!sameSkill('Loops', 'Vectorising loops'))
  })
  it('every added skill in every mock learner still leads to a lesson', () => {
    for (const [name, seg] of [['home-dashboard', 'hd_progress'], ['skills', 'skills_progress'], ['ui-v4', 'uiv4_progress']] as const) {
      const g = withCatalog(buildSkillGraph(progressOf(name, seg), NOW)!)
      for (const n of g.nodes) {
        const a = actionFor(n, g, [], [])
        if (a.lesson.place.kind === 'plan') assert.ok(planById(a.lesson.place.planId)?.lessons[a.lesson.place.index], `${name}: ${n.label}`)
      }
    }
  })
})

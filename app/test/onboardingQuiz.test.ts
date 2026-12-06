/**
 * onboarding-quiz lane (agents/onboarding-quiz.md): the first run's quick questions and what their answers change.
 * Pure functions only: features/onboarding-quiz/model.ts (answers → plans, Start here, pins, VS Code), the flow's
 * order (shell/flow/phases.ts) and the setup rows the answers trim (onboarding/steps.ts, rowsDerive.ts).
 */
import './fakes/windowTut'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { PLANS, planById } from '../src/renderer/src/features/plans/catalog'
import {
  APP_OPTIONS,
  cleanAnswers,
  clearQuestion,
  isEmpty,
  LEVELS,
  mergePins,
  NO_ANSWERS,
  needsVsCode,
  QUESTIONS,
  rankPlans,
  recommend,
  summary,
  toggle,
  TOPICS,
  WHYS,
  type QuizAnswers
} from '../src/renderer/src/features/onboarding-quiz/model'
import { phaseAfter } from '../src/renderer/src/features/shell/flow/phases'
import { guidedRows } from '../src/renderer/src/features/onboarding/steps'
import { forAnswers, type Row } from '../src/renderer/src/features/onboarding/rowsDerive'

const a = (x: Partial<QuizAnswers>): QuizAnswers => ({ ...NO_ANSWERS, ...x })
const top = (x: Partial<QuizAnswers>): string | undefined => recommend(a(x), PLANS)?.plans[0]

describe('the questions', () => {
  test('two to four screens, each with big tiles of a few words', () => {
    assert.ok(QUESTIONS.length >= 2 && QUESTIONS.length <= 4)
    for (const q of QUESTIONS) {
      assert.ok(q.options.length >= 3 && q.options.length <= 8, q.id)
      for (const o of q.options) assert.ok(o.label.split(' ').length <= 4, o.label)
      assert.equal(new Set(q.options.map((o) => o.id)).size, q.options.length, `${q.id}: ids are unique`)
    }
  })

  test('copy is calm: no exclamation marks, the brand lowercase', () => {
    for (const q of QUESTIONS) for (const t of [q.title, q.lede]) {
      assert.ok(!t.includes('!'), t)
      assert.ok(!t.includes('Miyagi'), t)
    }
  })

  test('every app answer names a tool the catalog has (names only, no logos)', () => {
    const tools = new Set(PLANS.map((p) => p.tool.id))
    for (const o of APP_OPTIONS) assert.ok(tools.has(o.id), o.id)
  })
})

describe('answers', () => {
  test('cleanAnswers keeps known ids only, in the questions’ order', () => {
    assert.deepEqual(cleanAnswers({ topics: ['3d', 'nope', 'code', 'code'], apps: ['blender', 42], level: 'basics', why: 'x' }), { topics: ['code', '3d'], apps: ['blender'], level: 'basics' })
    assert.deepEqual(cleanAnswers(null), NO_ANSWERS)
    assert.deepEqual(cleanAnswers('junk'), NO_ANSWERS)
  })

  test('toggle: multi questions toggle, single ones pick (tapping the pick clears it)', () => {
    let x = toggle(NO_ANSWERS, 'topics', '3d')
    x = toggle(x, 'topics', 'code')
    assert.deepEqual(x.topics, ['code', '3d'])
    x = toggle(x, 'topics', '3d')
    assert.deepEqual(x.topics, ['code'])
    x = toggle(x, 'level', 'new')
    x = toggle(x, 'level', 'basics')
    assert.equal(x.level, 'basics')
    x = toggle(x, 'level', 'basics')
    assert.equal(x.level, undefined)
    assert.equal(toggle(x, 'why', 'nope').why, undefined)
  })

  test('Skip leaves the question unanswered', () => {
    const x = a({ topics: ['code'], level: 'new', why: 'fun' })
    assert.deepEqual(clearQuestion(x, 'topics').topics, [])
    assert.equal(clearQuestion(x, 'level').level, undefined)
    assert.equal(clearQuestion(x, 'why').why, undefined)
    assert.ok(isEmpty(clearQuestion(clearQuestion(clearQuestion(x, 'topics'), 'level'), 'why')))
  })

  test('the Settings caption', () => {
    assert.equal(summary(NO_ANSWERS), 'Not answered yet.')
    assert.equal(summary(a({ topics: ['3d', 'cad'], level: 'new' })), '3D, CAD and 3D printing · Brand new')
    assert.equal(summary(a({ topics: ['code', 'data', 'ai', '3d'] })), 'Coding, Data and charts + 2 more')
    assert.equal(summary(a({ level: 'basics' })), 'I know the basics')
    assert.ok(LEVELS.length === 3 && WHYS.length === 4 && TOPICS.length === 8)
  })
})

describe('what the answers recommend', () => {
  test('nothing answered: no recommendation (Home keeps its defaults)', () => {
    assert.equal(recommend(NO_ANSWERS, PLANS), undefined)
    assert.equal(recommend(a({ why: 'fun' }), PLANS), undefined)
  })

  test('a beginner never gets a neural net first: AI starts with Python', () => {
    for (const level of [undefined, 'new'] as const) {
      const rec = recommend(a({ topics: ['ai'], level }), PLANS)
      assert.ok(rec)
      assert.equal(rec.plans[0], 'intro-python')
      assert.ok(!/neural/i.test(rec.featured.title), rec.featured.title)
      for (const id of rec.plans) assert.equal(planById(id)?.level, 'start', `${id} is a start plan`)
    }
  })

  test('brand new: only start plans, whatever was picked', () => {
    for (const t of TOPICS) {
      const rec = recommend(a({ topics: [t.id], level: 'new' }), PLANS)
      assert.ok(rec, t.id)
      for (const id of rec.plans) assert.equal(planById(id)?.level, 'start', `${t.id} → ${id}`)
    }
  })

  test('dabbled reaches one step past a start plan; the basics reach further', () => {
    const dabbled = rankPlans(a({ topics: ['ai'], level: 'dabbled' }), PLANS).map((p) => p.id)
    assert.ok(!dabbled.includes('neural-networks'), 'needs numpy first')
    assert.ok(dabbled.includes('numpy') || dabbled.includes('llm-basics'))
    const basics = recommend(a({ topics: ['ai'], level: 'basics' }), PLANS)
    assert.ok(basics)
    assert.equal(planById(basics.plans[0])?.topic, 'ai')
  })

  test('the topic picks the area: 3D is Blender, CAD is FreeCAD, spreadsheets, games, design', () => {
    assert.equal(top({ topics: ['3d'], level: 'new' }), 'intro-blender')
    assert.equal(top({ topics: ['cad'], level: 'new' }), 'intro-cad')
    assert.equal(top({ topics: ['sheets'], level: 'new' }), 'intro-excel')
    assert.equal(top({ topics: ['design'] }), 'intro-figma')
    assert.equal(top({ topics: ['code'] }), 'intro-python')
    assert.ok(['intro-godot', 'intro-unity'].includes(top({ topics: ['games'] }) ?? ''))
  })

  test('an app picked with a topic wins the tie (CAD + Fusion → Intro to Fusion)', () => {
    assert.equal(top({ topics: ['cad'], apps: ['fusion'], level: 'new' }), 'intro-fusion')
    assert.equal(top({ apps: ['sheets'] }), 'intro-sheets')
  })

  test('Start here is the top plan’s first lesson; short lessons are different lessons', () => {
    const rec = recommend(a({ topics: ['3d', 'cad'], level: 'new' }), PLANS)
    assert.ok(rec)
    const plan = planById(rec.plans[0])
    assert.ok(plan)
    assert.equal(rec.featured.title, plan.lessons[0].title)
    assert.equal(rec.featured.goal, plan.lessons[0].goal)
    assert.match(rec.featured.goal, /\S/)
    assert.ok(rec.short.length > 0 && rec.short.length <= 3)
    assert.equal(new Set([rec.featured.id, ...rec.short.map((l) => l.id)]).size, rec.short.length + 1)
    assert.equal(rec.line, `First up: ${plan.title}.`)
    assert.ok(rec.line.split(' ').length <= 12)
  })

  test('only a level: a gentle general start', () => {
    assert.equal(top({ level: 'new' }), 'intro-python')
  })
})

describe('pins and setup', () => {
  test('pins the supported apps the answers mean, in sidebar order', () => {
    assert.deepEqual(recommend(a({ topics: ['3d', 'cad'], level: 'new' }), PLANS)?.pins, ['blender', 'freecad'])
    // Jupyter lessons run in VS Code; Figma and Sheets have no app page yet.
    assert.deepEqual(recommend(a({ apps: ['jupyter', 'figma'] }), PLANS)?.pins, ['vscode'])
  })

  test('mergePins: the answers’ apps on top of the learner’s own pins', () => {
    assert.deepEqual(mergePins(null, ['blender']), ['blender'])
    assert.deepEqual(mergePins(['excel'], ['blender', 'vscode']), ['vscode', 'blender', 'excel'])
    assert.equal(mergePins(['excel'], []), undefined)
  })

  test('VS Code setup only when the answers need code', () => {
    assert.equal(needsVsCode(NO_ANSWERS), true)
    assert.equal(needsVsCode(a({ level: 'new' })), true)
    assert.equal(needsVsCode(a({ topics: ['3d'], apps: ['blender'] }), PLANS), false)
    assert.equal(needsVsCode(a({ topics: ['cad', 'sheets'] }), PLANS), false)
    assert.equal(needsVsCode(a({ topics: ['3d'], apps: ['jupyter'] }), PLANS), true)
    assert.equal(needsVsCode(a({ topics: ['ai'] }), PLANS), true)
    assert.equal(recommend(a({ apps: ['blender'] }), PLANS)?.vscode, false)
  })

  const row = (id: Row['id'], state: Row['state']): Row => ({ id, label: id, why: '', state, word: '', detail: '' }) as Row
  test('guided setup drops the VS Code step for those answers (unless it is already connected)', () => {
    const rows = [row('screen', 'notyet'), row('accessibility', 'notyet'), row('engine', 'watching')]
    assert.deepEqual(guidedRows(rows, true, 'mac', false).map((r) => r.id), ['screen', 'accessibility', 'engine'])
    assert.deepEqual(guidedRows(rows, true, 'mac', true).map((r) => r.id), ['screen', 'accessibility', 'companion', 'engine'])
    const withComp = [...rows.slice(0, 2), row('companion', 'notyet'), rows[2]]
    assert.deepEqual(forAnswers(withComp, false).map((r) => r.id), ['screen', 'accessibility', 'engine'])
    assert.deepEqual(forAnswers([row('companion', 'passed')], false).map((r) => r.id), ['companion'])
  })

  test('the flow asks after consent and before setup, once', () => {
    assert.equal(phaseAfter('consent', { login: false, consent: false, quiz: true }), 'quiz')
    assert.equal(phaseAfter('intro', { login: false, consent: false, quiz: true }), 'quiz')
    assert.equal(phaseAfter('intro', { login: false, consent: true, quiz: true }), 'consent')
    assert.equal(phaseAfter('login', { login: false, consent: false, quiz: false }), 'setup')
    assert.equal(phaseAfter('consent', { login: false, consent: false }), 'setup')
  })
})

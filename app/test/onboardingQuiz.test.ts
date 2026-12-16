/**
 * onboarding-quiz lane (agents/onboarding-quiz.md): the first run's quick questions and what their answers change.
 * Pure functions only: features/onboarding-quiz/model.ts (answers → plans, Start here, pins, VS Code), the flow's
 * order (shell/flow/phases.ts) and the setup rows the answers trim (onboarding/steps.ts, rowsDerive.ts).
 */
import './fakes/windowTut'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import quizMain, { cleanQuizFile } from '../src/main/features/onboarding-quiz'
import { APPS } from '../src/renderer/src/features/apps/model'

/** Apps whose logo file isn't in logos/ yet (their tile shows a neutral glyph). Keep this list short. */
const NO_LOGO_YET = ['terminal']
const hasLogo = (dir: string, id: string): boolean => existsSync(join(dir, `${id}.svg`)) || existsSync(join(dir, `${id}.png`))
import { PLANS, planById } from '../src/renderer/src/features/plans/catalog'
import {
  APP_OPTIONS,
  cleanAnswers,
  clearQuestion,
  cleanSaved,
  isEmpty,
  loadingLines,
  newer,
  QUIZ_APPS,
  UPCOMING_APPS,
  LEVELS,
  mergePins,
  NO_ANSWERS,
  needsVsCode,
  QUESTIONS,
  rankPlans,
  recommend,
  recommendOrStart,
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
  test('four screens (five at most), each with big tiles of a few words', () => {
    assert.ok(QUESTIONS.length >= 2 && QUESTIONS.length <= 5)
    assert.equal(QUESTIONS.length, 4)
    // "What's it for?" rides on the level screen as a row of chips, so every answer is still asked.
    const asked = QUESTIONS.flatMap((q) => [q.id, ...(q.also ? [q.also.id] : [])])
    assert.deepEqual(asked.sort(), ['apps', 'level', 'topics', 'why', 'wish'])
    for (const q of QUESTIONS) {
      // The apps screen is a 4-column grid of every app miyagi teaches (17 with Unreal, Dec 7): five rows at most.
      assert.ok(q.options.length >= 3 && q.options.length <= (q.id === 'apps' ? 20 : 16), q.id)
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

  test('every app in the registry has its logo file and catalog tools (adding one is an entry + a logo)', () => {
    const tools = new Set(PLANS.map((p) => p.tool.id))
    const dir = join(__dirname, '../src/renderer/src/features/onboarding-quiz/logos')
    assert.equal(APP_OPTIONS, QUIZ_APPS)
    assert.equal(new Set(QUIZ_APPS.map((a) => a.id)).size, QUIZ_APPS.length)
    for (const a of QUIZ_APPS) {
      for (const t of a.tools) assert.ok(tools.has(t), `${a.id}: catalog has tool ${t}`)
      // Fusion's logo is still to come (the source was rate-limited): its tile falls back to a glyph.
      if (!NO_LOGO_YET.includes(a.id)) assert.ok(hasLogo(dir, a.id), `logos/${a.id}.svg`)
    }
  })

  test('every app miyagi teaches is in the questionnaire (add a QUIZ_APPS entry when you add an app)', () => {
    const asked = new Set(QUIZ_APPS.flatMap((a) => a.tools))
    // Every tool a catalog plan works in…
    for (const p of PLANS) assert.ok(asked.has(p.tool.id), `plans/catalog.json teaches ${p.tool.label} (${p.tool.id}) in "${p.title}": add it to QUIZ_APPS in onboarding-quiz/answers.ts, with logos/<id>.svg`)
    // …and every app in the sidebar.
    for (const app of APPS) assert.ok(asked.has(app.id), `apps/model.ts lists ${app.id}: add it to QUIZ_APPS in onboarding-quiz/answers.ts, with logos/<id>.svg`)
  })

  test('an upcoming app that ships moves up to the apps question', () => {
    const teaches = new Set(PLANS.map((p) => p.tool.id))
    const asked = new Set(QUIZ_APPS.map((a) => a.id))
    for (const u of UPCOMING_APPS) {
      assert.ok(!asked.has(u.id), `${u.id} is in both QUIZ_APPS and UPCOMING_APPS`)
      for (const t of [u.id, ...(u.tools ?? [])]) assert.ok(!teaches.has(t), `${u.label} has catalog plans now (${t}): move it from UPCOMING_APPS to QUIZ_APPS`)
      if (!NO_LOGO_YET.includes(u.id)) assert.ok(hasLogo(join(__dirname, '../src/renderer/src/features/onboarding-quiz/logos'), u.id), `logos/${u.id}.svg`)
    }
  })

  test('the "teach next" votes are kept, cleaned and skippable', () => {
    let x = toggle(NO_ANSWERS, 'wish', 'photoshop')
    x = toggle(x, 'wish', 'canva')
    assert.deepEqual(x.wish, ['photoshop', 'canva'])
    assert.deepEqual(toggle(x, 'wish', 'nope').wish, ['photoshop', 'canva'])
    assert.equal(toggle(toggle(NO_ANSWERS, 'wish', 'canva'), 'wish', 'canva').wish, undefined)
    assert.equal(clearQuestion(x, 'wish').wish, undefined)
    assert.deepEqual(cleanAnswers({ wish: ['canva', 'blender', 'x'] }).wish, ['canva'])
    assert.ok(!isEmpty(a({ wish: ['notion'] })))
    // A vote alone changes nothing on Home: those apps have no lessons yet.
    assert.equal(recommend(a({ wish: ['photoshop'] }), PLANS), undefined)
  })

  test('a logo file holds no script (they render as <img>, but keep them clean)', () => {
    const dir = join(__dirname, '../src/renderer/src/features/onboarding-quiz/logos')
    for (const a of [...QUIZ_APPS, ...UPCOMING_APPS]) {
      const f = join(dir, `${a.id}.svg`)
      if (!existsSync(f)) continue
      const svg = readFileSync(f, 'utf8')
      assert.ok(/<svg[\s>]/.test(svg), a.id)
      assert.ok(!/<script|javascript:|onload=/i.test(svg), a.id)
    }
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
    assert.ok(LEVELS.length === 3 && WHYS.length === 4 && TOPICS.length === 8 && QUIZ_APPS.length >= 8)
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

  test('skipped every question: a beginner start, nothing pinned; never asked: Home unchanged', () => {
    const skipped = recommendOrStart(NO_ANSWERS, true, PLANS)
    assert.ok(skipped)
    assert.equal(skipped.plans[0], 'intro-python')
    assert.ok(!/neural/i.test(skipped.featured.title))
    assert.deepEqual(skipped.pins, [])
    assert.equal(recommendOrStart(NO_ANSWERS, false, PLANS), undefined)
    // Answers win over the fallback.
    assert.equal(recommendOrStart(a({ topics: ['3d'] }), true, PLANS)?.plans[0], 'intro-blender')
  })

  test('only a level: a gentle general start', () => {
    assert.equal(top({ level: 'new' }), 'intro-python')
  })
})

describe('saving', () => {
  test('cleanSaved: untrusted copies keep known ids and a sane timestamp', () => {
    assert.deepEqual(cleanSaved({ answers: { topics: ['3d', 'x'] }, seen: true, at: 5 }), { answers: { topics: ['3d'], apps: [] }, seen: true, at: 5 })
    assert.deepEqual(cleanSaved({ at: -1, seen: 'yes' }), { answers: NO_ANSWERS, seen: false, at: 0 })
    assert.deepEqual(cleanSaved(null), { answers: NO_ANSWERS, seen: false, at: 0 })
  })

  test('newer: the later copy wins, disk on a tie, never an empty disk copy', () => {
    const local = { answers: a({ topics: ['code'] }), seen: true, at: 10 }
    const disk = { answers: a({ topics: ['3d'] }), seen: true, at: 20 }
    assert.equal(newer(local, disk), disk)
    assert.equal(newer({ ...local, at: 30 }, disk).at, 30)
    assert.equal(newer({ ...local, at: 20 }, disk), disk)
    assert.equal(newer(local, { ...disk, at: 0 }), local)
  })

  test('main keeps userData/quiz.json: cleaned, never rolled back, broadcast to every window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'quiz-'))
    const handlers = new Map<string, (...a: unknown[]) => unknown>()
    const sent: Array<[string, unknown]> = []
    const ctx = { app: { getPath: () => dir }, handle: (c: string, fn: (...a: unknown[]) => unknown) => handlers.set(c, fn), broadcast: (c: string, p: unknown) => sent.push([c, p]) }
    ;(quizMain as unknown as { setup: (c: unknown) => void }).setup(ctx)
    const get = handlers.get('quiz:get')!
    const set = handlers.get('quiz:set')!
    assert.equal(await get(), null)
    assert.equal(await set({ answers: { topics: ['3d', 'evil'], apps: ['blender'], level: 'new' }, seen: true, at: 100 }), true)
    const onDisk = JSON.parse(readFileSync(join(dir, 'quiz.json'), 'utf8'))
    assert.deepEqual(onDisk, { v: 1, answers: { topics: ['3d'], apps: ['blender'], level: 'new' }, seen: true, at: 100 })
    assert.deepEqual(await get(), onDisk)
    assert.equal(sent.length, 1)
    assert.equal(sent[0][0], 'quiz:changed')
    // An older copy (another window) doesn't roll it back.
    assert.equal(await set({ answers: { topics: ['code'] }, seen: true, at: 50 }), true)
    assert.deepEqual((await get() as { answers: QuizAnswers }).answers.topics, ['3d'])
    // Junk is refused; a broken file reads as nothing.
    assert.equal(await set('junk'), false)
    writeFileSync(join(dir, 'quiz.json'), '{nope')
    assert.equal(await get(), null)
    assert.equal(cleanQuizFile({ answers: {}, at: 0 }), null)
  })
})

describe('the loading step', () => {
  test('says what the answers did, in a few short lines', () => {
    const rec = recommend(a({ topics: ['3d', 'cad'], apps: ['blender'], level: 'new' }), PLANS)
    const lines = loadingLines(rec, PLANS)
    assert.deepEqual(lines, ['Starting you on Intro to Blender', 'Pinning Blender and FreeCAD', 'Skipping VS Code setup'])
    for (const l of lines) assert.ok(l.split(' ').length <= 6, l)
    assert.deepEqual(loadingLines(undefined, PLANS), ['Saving your answers'])
    assert.ok(!loadingLines(recommend(a({ topics: ['code'] }), PLANS), PLANS).includes('Skipping VS Code setup'))
  })
})

describe('pins and setup', () => {
  test('pins the supported apps the answers mean, in sidebar order', () => {
    assert.deepEqual(recommend(a({ topics: ['3d', 'cad'], level: 'new' }), PLANS)?.pins, ['blender', 'freecad'])
    // Jupyter lessons run in VS Code. Figma is pinned only once it is a sidebar app (apps/model.ts APPS).
    const figma = APPS.some((x) => x.id === 'figma')
    assert.deepEqual(recommend(a({ apps: ['jupyter', 'figma'] }), PLANS)?.pins, figma ? ['vscode', 'figma'] : ['vscode'])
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

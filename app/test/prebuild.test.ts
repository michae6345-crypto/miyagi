/**
 * MIC-197: Start here's lesson is built while the learner finishes setup (features/prebuild). Pure model: when the
 * one learn {prepare: true} goes out (once per goal, after the questions, only to an engine that lists
 * "learn.prepare", connected and online), how the engine's library.prepared updates the record, and what Home's Start
 * here shows. The last tests read the sources: the send is gated and Home's Start lesson is unchanged.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { PLANS } from '../src/renderer/src/features/plans/catalog'
import { NO_ANSWERS, recommend, type QuizAnswers } from '../src/renderer/src/features/onboarding-quiz/model'
import { applyPrepared, cleanPrebuilt, featuredCopy, homeState, MAX_TRIES, prepareGoal, sent, shouldPrepare, type Prebuilt } from '../src/renderer/src/features/prebuild/model'

const blender: QuizAnswers = { ...NO_ANSWERS, topics: ['3d'], apps: ['blender'], level: 'new' }
const python: QuizAnswers = { ...NO_ANSWERS, topics: ['code'], level: 'new' }
const goalOf = (a: QuizAnswers): string => recommend(a, PLANS)!.featured.goal
const ok = { connected: true, canPrepare: true, online: true, sentThisRun: new Set<string>() }

describe('which goal is prepared', () => {
  test("Start here's goal, once the questions were left", () => {
    assert.equal(prepareGoal(blender, true, PLANS), goalOf(blender))
    assert.ok(goalOf(blender).length > 0)
  })
  test('nothing while the questions are still up, or when nothing was answered', () => {
    assert.equal(prepareGoal(blender, false, PLANS), undefined)
    assert.equal(prepareGoal(NO_ANSWERS, true, PLANS), undefined)
  })
})

describe('when learn {prepare: true} goes out', () => {
  const goal = 'Make a donut in Blender'
  test('once: a goal sent this run is not sent again', () => {
    assert.equal(shouldPrepare({ ...ok, goal }), true)
    assert.equal(shouldPrepare({ ...ok, goal, sentThisRun: new Set(['make a donut  in blender']) }), false)
  })
  test('only to an engine that lists learn.prepare, connected and online', () => {
    assert.equal(shouldPrepare({ ...ok, goal, canPrepare: false }), false)
    assert.equal(shouldPrepare({ ...ok, goal, connected: false }), false)
    assert.equal(shouldPrepare({ ...ok, goal, online: false }), false)
    assert.equal(shouldPrepare({ ...ok, goal: undefined }), false)
  })
  test('a relaunch never repeats a saved or failed goal; a build the app quit during gets one more try', () => {
    const at = (state: Prebuilt['state'], tries = 1): Prebuilt => ({ goal, state, tries, at: 1 })
    assert.equal(shouldPrepare({ ...ok, goal, saved: at('ready') }), false)
    assert.equal(shouldPrepare({ ...ok, goal, saved: at('failed') }), false)
    assert.equal(shouldPrepare({ ...ok, goal, saved: at('building', 1) }), true)
    assert.equal(shouldPrepare({ ...ok, goal, saved: at('building', MAX_TRIES) }), false)
  })
  test('a changed answer prepares the new goal', () => {
    const saved: Prebuilt = { goal: goalOf(blender), state: 'ready', tries: 1, at: 1 }
    assert.equal(shouldPrepare({ ...ok, goal: goalOf(python), saved }), true)
    assert.deepEqual(sent(saved, goalOf(python), 5), { goal: goalOf(python), state: 'building', tries: 1, at: 5 })
    assert.equal(sent({ ...saved, state: 'building' }, goalOf(blender), 5).tries, 2)
  })
})

describe("the engine's library.prepared", () => {
  const saved: Prebuilt = { goal: 'Make a donut in Blender', state: 'building', tries: 1, at: 1 }
  test('ready with its id; another goal or no prepared changes nothing', () => {
    assert.deepEqual(applyPrepared(saved, { query: 'make a donut in blender', state: 'ready', id: 'text-1' }, 9), { ...saved, state: 'ready', id: 'text-1', at: 9 })
    assert.equal(applyPrepared(saved, { query: 'Intro to Python', state: 'ready', id: 'x' }, 9), saved)
    assert.equal(applyPrepared(saved, undefined, 9), saved)
    assert.equal(applyPrepared(undefined, { query: 'a', state: 'ready' }, 9), undefined)
  })
  test('failed', () => {
    assert.equal(applyPrepared(saved, { query: saved.goal, state: 'failed' }, 9)?.state, 'failed')
  })
  test('a saved record survives a bad localStorage value', () => {
    assert.deepEqual(cleanPrebuilt({ goal: 'g', state: 'ready', tries: 1, at: 2, id: 'x' }), { goal: 'g', state: 'ready', tries: 1, at: 2, id: 'x' })
    assert.equal(cleanPrebuilt({ goal: 'g', state: 'weird' }), undefined)
    assert.equal(cleanPrebuilt('nope'), undefined)
    assert.equal(cleanPrebuilt({ goal: 'g', state: 'building' })?.tries, MAX_TRIES) // unknown tries: never resent
  })
})

describe("Home's Start here", () => {
  const saved = (state: Prebuilt['state']): Prebuilt => ({ goal: 'Make a donut in Blender', state, tries: 1, at: 1 })
  test('Ready once saved, a spinner line while building, today\'s card when it failed or is another goal', () => {
    assert.equal(homeState(saved('ready'), 'make a donut in blender'), 'ready')
    assert.equal(homeState(saved('building'), 'Make a donut in Blender'), 'building')
    assert.equal(homeState(saved('failed'), 'Make a donut in Blender'), undefined)
    assert.equal(homeState(saved('ready'), 'Intro to Python'), undefined)
    assert.deepEqual(featuredCopy('ready', 'Blender · 6 steps · 20 min'), { kicker: 'Ready for you', sub: 'Blender · 6 steps · 20 min' })
    assert.deepEqual(featuredCopy('building', 'x'), { kicker: 'Start here', sub: 'Getting your lesson ready', building: true })
    assert.deepEqual(featuredCopy(undefined, 'x'), { kicker: 'Start here', sub: 'x' })
  })
  test('copy is short and calm', () => {
    for (const s of ['ready', 'building'] as const) assert.ok(featuredCopy(s, '').sub.split(' ').length <= 12)
  })
})

const src = (p: string): string => readFileSync(new URL(`../src/renderer/src/features/${p}`, import.meta.url), 'utf8')

test('the send is gated on canSend("learn.prepare") and carries only the goal', () => {
  const store = src('prebuild/store.ts')
  assert.match(store, /canPrepare: canSend\(CAPABILITY\)/)
  assert.match(store, /cmd\('learn', \{ query: goal!, mode: 'lesson', prepare: true \}\)/)
  assert.doesNotMatch(store, /prepare: true[^)]*answers/) // never the answers themselves
  assert.match(src('prebuild/model.ts'), /export const CAPABILITY = 'learn\.prepare'/)
})

test("Home's Start lesson still sends today's learn: the engine picks up the prepared lesson", () => {
  const home = src('library/Home.tsx')
  assert.match(home, /featuredFor\(rec, prebuilt\)/)
  assert.match(home, /onClick=\{\(\) => void teach\(goal, connected\)\}/)
})

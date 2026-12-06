/**
 * The lesson card (Michael, Nov 28: click a lesson, a small centered card tells you everything about it). Offline,
 * with a fake bridge and no DOM:
 *   - the view model maps real data per lesson (plan lesson, saved lesson; not started, in progress, finished) and
 *     leaves out every row it has no data for;
 *   - the card is a labelled modal dialog with ONE primary action, green only for passed, no playlist button yet;
 *   - Esc / Tab / Shift+Tab / click-outside rules, and focus back to the opener (or its stand-in) on close;
 *   - Start uses the row's own start (plan: {id, index}) or library.start with continue only for an in-progress lesson;
 *   - each entry point (plan table, App page, Library row, Home Up next, Skills) opens the card on the right lesson;
 *   - a saved lesson the Library list doesn't have is asked for by id: a skeleton, then its card (or the gone line);
 *   - the NN demo path (Home's Continue / Start here, the launcher, the notch home) never goes through the card.
 * Components with hooks are walked with a tiny stand-in dispatcher (`walk`): it expands function components, calls no
 * effects (unless a test turns `runEffects` on), and lets a test fire the onClick a row really has.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LibraryItem, PlanState } from '../../shared/contracts/events'

const dir = mkdtempSync(join(tmpdir(), 'lesson-card-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
// The Library page pulls in launcher/keys (Vite-only import.meta.env) through the any-link card; the stand-in has no Demo.
const KEYS = stub('launcher-keys.mjs', "export const isFlipKey = () => false\nexport const navKey = (name) => name\nexport const demoEnabled = false")
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    const r = next(specifier, context)
    return r.url.endsWith('/src/renderer/src/features/launcher/keys.ts') ? { url: KEYS, shortCircuit: true } : r
  }
})

const sends: { type: string; payload: Record<string, unknown> }[] = []
const invokes: unknown[][] = []
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: (m: { type: string; payload: Record<string, unknown> }) => void sends.push(m),
  invoke: (...a: unknown[]) => (invokes.push(a), Promise.resolve(a[0] === 'library:start' ? true : null))
}
g.window = { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document = { documentElement: { dataset: { route: 'library' }, classList: { add: () => {}, remove: () => {} } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, querySelector: () => null, hidden: false, activeElement: null }
g.location = { search: '', hash: '' }
g.requestAnimationFrame = (f: (t: number) => void): number => (f(0), 0)
;(globalThis as { React?: unknown }).React = React
const h = React.createElement

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const plans = require('../src/renderer/src/features/plans/store') as typeof import('../src/renderer/src/features/plans/store')
const { planById, planStateFromCatalog, START_HERE } = require('../src/renderer/src/features/plans/catalog') as typeof import('../src/renderer/src/features/plans/catalog')
const ui = require('../src/renderer/src/features/plans/ui') as typeof import('../src/renderer/src/features/plans/ui')
const { PlanPage } = require('../src/renderer/src/features/plans/PlanPage') as typeof import('../src/renderer/src/features/plans/PlanPage')
const { AppPage } = require('../src/renderer/src/features/apps/AppPage') as typeof import('../src/renderer/src/features/apps/AppPage')
const { Lessons } = require('../src/renderer/src/features/library/Library') as typeof import('../src/renderer/src/features/library/Library')
const { HomePage } = require('../src/renderer/src/features/library/home/Page') as typeof import('../src/renderer/src/features/library/home/Page')
const { useLibrary } = require('../src/renderer/src/features/library/store') as typeof import('../src/renderer/src/features/library/store')
const { useDash } = require('../src/renderer/src/features/dashboard/store') as typeof import('../src/renderer/src/features/dashboard/store')
const { SkillPage, GroupPage } = require('../src/renderer/src/features/skills/v5/views') as typeof import('../src/renderer/src/features/skills/v5/views')
const { groupsOf } = require('../src/renderer/src/features/skills/v5/model') as typeof import('../src/renderer/src/features/skills/v5/model')
const { PrimaryButton } = require('../src/renderer/src/core/ui/buttons') as typeof import('../src/renderer/src/core/ui/buttons')
const { buildSkillGraph } = require('../src/renderer/src/features/skills/model') as typeof import('../src/renderer/src/features/skills/model')
const { useShell } = require('../src/renderer/src/features/shell/store') as typeof import('../src/renderer/src/features/shell/store')
const model = require('../src/renderer/src/features/lesson-card/model') as typeof import('../src/renderer/src/features/lesson-card/model')
const card = require('../src/renderer/src/features/lesson-card/Card') as typeof import('../src/renderer/src/features/lesson-card/Card')
const focus = require('../src/renderer/src/features/lesson-card/focus') as typeof import('../src/renderer/src/features/lesson-card/focus')
const store = require('../src/renderer/src/features/lesson-card/store') as typeof import('../src/renderer/src/features/lesson-card/store')
const link = require('../src/renderer/src/features/lesson-card/Link') as typeof import('../src/renderer/src/features/lesson-card/Link')
const host = require('../src/renderer/src/features/lesson-card/Host') as typeof import('../src/renderer/src/features/lesson-card/Host')
const { bridge } = require('../src/renderer/src/bridge') as typeof import('../src/renderer/src/bridge')
const { theme } = { theme: require('../src/renderer/src/core/theme') as typeof import('../src/renderer/src/core/theme') }

type Seg = { type: string; payload: Record<string, unknown> }
const MOCK = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'mock', 'scenarios', 'ui-v4.json'), 'utf8')) as { segments: Record<string, Seg[]> }
const PROGRESS = MOCK.segments.uiv4_progress.find((x) => x.type === 'progress')!.payload
const CARD = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'mock', 'scenarios', 'lesson-card.json'), 'utf8')) as { segments: Record<string, Seg[]> }
const LC_PLAN = (CARD.segments.lc_plans[0].payload.items as PlanState[])[0]
const LC_ITEMS = CARD.segments.lc_library[0].payload.items as LibraryItem[]
const LC_DETAIL = CARD.segments.lc_detail[0].payload as { item: LibraryItem; steps: { index: number; title: string }[]; overview: string }

const introC = planById('intro-c')!
const STRINGS = { kind: 'plan', planId: 'intro-c', index: 5 } as const

const src = (over: Partial<import('../src/renderer/src/features/lesson-card/model').CardSources> = {}): import('../src/renderer/src/features/lesson-card/model').CardSources => ({
  mine: [],
  items: [],
  details: {},
  connected: true,
  canStart: true,
  capsKnown: true,
  name: 'miyagi',
  ...over
})

// ---- a shallow walk with a stand-in hooks dispatcher -------------------------------------------------------------------
type El = React.ReactElement<Record<string, unknown> & { children?: React.ReactNode }>
/** On: the stand-in useEffect runs each effect once, right away (cleanups are dropped). */
let runEffects = false
const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
const hooks = {
  useState: (i: unknown) => [typeof i === 'function' ? (i as () => unknown)() : i, () => {}],
  useReducer: (_r: unknown, i: unknown, init?: (x: unknown) => unknown) => [init ? init(i) : i, () => {}],
  useRef: (v: unknown) => ({ current: v }),
  useEffect: (f: () => unknown) => void (runEffects && f()),
  useLayoutEffect: () => {},
  useInsertionEffect: () => {},
  useMemo: (f: () => unknown) => f(),
  useCallback: (f: unknown) => f,
  useContext: (c: { _currentValue: unknown }) => c._currentValue,
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  useId: () => 'id',
  useDebugValue: () => {},
  useTransition: () => [false, (f: () => void) => f()],
  useDeferredValue: (v: unknown) => v,
  useImperativeHandle: () => {},
  use: (c: { _currentValue: unknown }) => c._currentValue
}
function render(fn: () => React.ReactNode): React.ReactNode {
  const prev = internals.H
  internals.H = hooks
  try {
    return fn()
  } finally {
    internals.H = prev
  }
}
/** Every element in the tree, function components expanded (effects never run). */
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (node == null || typeof node === 'boolean' || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out)
    return out
  }
  if (!React.isValidElement(node)) return out
  const el = node as El
  out.push(el)
  const t = el.type as unknown
  if (typeof t === 'function' && !(t as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) walk(render(() => (t as (p: unknown) => React.ReactNode)(el.props)), out)
  else walk(el.props.children, out)
  return out
}
const dataOf = (el: El): Record<string, string> => (el.props.data as Record<string, string> | undefined) ?? {}
const click = (el: El | undefined): void => {
  assert.ok(el, 'the element to click is there')
  ;(el!.props.onClick as (e: unknown) => void)({ stopPropagation: () => {}, preventDefault: () => {}, currentTarget: null, target: null })
}

/** A lesson stop on a skill page's path (plans/Path LessonPath), by its lesson's title. */
const stopOf = (els: El[], title: string): El | undefined => els.find((e) => e.type === 'button' && e.props['data-plan-lesson'] !== undefined && String(e.props['aria-label']).includes(`: ${title}`))
const ctxOf = (g: import('../src/renderer/src/features/skills/model').SkillGraph) => ({ g, items: [], next: [], now: Date.now() })
type GraphLesson = import('../src/renderer/src/features/skills/model').SkillGraphLesson
/** The ui-v4 skill graph, with these skills' lessons replaced. */
const graph = (lessons: Record<string, GraphLesson[]> = {}): import('../src/renderer/src/features/skills/model').SkillGraph => {
  const g0 = buildSkillGraph(PROGRESS, Date.now())!
  const nodes = g0.nodes.map((n) => (lessons[n.id] ? { ...n, lessons: lessons[n.id] } : n))
  return { ...g0, nodes, byId: Object.fromEntries(nodes.map((n) => [n.id, n])) }
}

const reset = (): void => {
  sends.length = 0
  invokes.length = 0
  store.closeLessonCard(false)
  plans.usePlans.setState({ view: { kind: 'plan', id: 'intro-c' }, dialog: null, mine: [], fromEngine: false })
  useLibrary.setState({ items: [], loaded: true, details: {}, detailFailed: {}, starting: undefined, startError: undefined, openId: undefined, caps: { list: true, get: true, start: true, reset: true, remove: true }, capsKnown: true })
  useShell.setState({ page: 'lessons', visited: ['home', 'lessons'] })
  useLesson.setState({ connected: true })
  useDash.setState({ starting: undefined })
}

// ---- the view model ---------------------------------------------------------------------------------------------------

describe('the card maps real data, and leaves out what it has none for', () => {
  test('a catalog lesson not started (Intro to C, lesson 6, Strings)', () => {
    const v = model.cardFor(STRINGS, src())!
    assert.equal(v.title, 'Strings')
    assert.deepEqual(v.kicker, { text: 'Intro to C · lesson 6 of 10', planId: 'intro-c' })
    assert.equal(v.build, 'You’ll write a palindrome checker.')
    assert.equal(v.passes, introC.lessons[5].passes) // the plan table's "Passes when", word for word
    assert.deepEqual(v.grows, [{ id: 'c.strings', label: 'Strings' }])
    assert.deepEqual(v.needs, [{ id: 'c.arrays', label: 'Arrays', done: false }])
    assert.equal(model.sizeLine(v), '6 steps · 20 min')
    assert.deepEqual(v.app, { icon: 'vscode', label: 'VS Code' })
    assert.deepEqual(v.source, { kind: 'miyagi' })
    assert.deepEqual(v.progress, { state: 'not_started' })
    assert.deepEqual(v.next, { title: 'Pointers', ref: { kind: 'plan', planId: 'intro-c', index: 6 } })
    assert.deepEqual(v.action, { kind: 'plan', planId: 'intro-c', index: 5, label: 'Start lesson', can: true, why: undefined })
    // Not built: no step names (only the count), nothing to restart, no library preview to ask for.
    assert.equal(v.steps, undefined)
    assert.equal(v.reset, undefined)
    assert.equal(v.libraryId, undefined)
  })
  test('the learner has the plan: Arrays passed, Strings in progress at step 3 of 6, with its built steps', () => {
    const v = model.cardFor(STRINGS, src({ mine: [LC_PLAN], items: LC_ITEMS, details: { lc_c_strings: { item: LC_DETAIL.item, steps: LC_DETAIL.steps, overview: LC_DETAIL.overview } } }))!
    assert.deepEqual(v.needs, [{ id: 'c.arrays', label: 'Arrays', done: true }])
    assert.deepEqual(v.progress, { state: 'in_progress', step: 3, total: 6 })
    assert.equal(model.progressLine(v.progress, () => ''), 'Step 3 of 6')
    assert.equal(v.action.label, 'Continue lesson')
    assert.equal(v.steps?.length, 6)
    assert.equal(v.libraryId, 'lc_c_strings')
    assert.deepEqual(v.reset, { libraryId: 'lc_c_strings', lessonId: 'lc-c-strings', title: 'Strings', where: 'detail' })
  })
  test('a finished plan lesson: finished on its date, Start again', () => {
    const v = model.cardFor({ kind: 'plan', planId: 'intro-c', index: 4 }, src({ mine: [LC_PLAN] }))!
    assert.equal(v.progress.state, 'finished')
    assert.equal(model.progressLine(v.progress, () => 'Nov 26'), 'Finished on Nov 26')
    assert.equal(model.progressLine(v.progress, () => 'Today'), 'Finished today')
    assert.equal(model.progressLine({ state: 'finished' }, () => ''), 'Finished')
    assert.equal(v.action.label, 'Start again')
  })
  test('offline: the start waits and says why in one calm line', () => {
    const v = model.cardFor(STRINGS, src({ connected: false }))!
    assert.equal(v.action.can, false)
    assert.equal(v.action.why, 'Starts once miyagi connects.')
  })
  test('the last lesson: what comes next is the plan project', () => {
    const v = model.cardFor({ kind: 'plan', planId: 'intro-c', index: 9 }, src())!
    assert.deepEqual(v.next, { title: introC.project.title, project: true })
  })
  test('a saved lesson no plan claims: no Passes when, no Needs, no Up next; Start lesson, then Continue', () => {
    const item: LibraryItem = { id: 'x_lesson', title: 'Read a sensor log', steps: 4, estMinutes: 12, tools: ['jupyter'], ready: true, source: { kind: 'youtube', title: 'Sensor logs in pandas', channel: 'Some channel', url: 'https://www.youtube.com/watch?v=AXXnSzmpyoI&t=9' } }
    const v = model.cardFor({ kind: 'library', id: 'x_lesson' }, src({ items: [item] }))!
    assert.equal(v.passes, undefined)
    assert.deepEqual(v.needs, [])
    assert.equal(v.next, undefined)
    assert.equal(v.build, undefined)
    assert.deepEqual(v.kicker, { text: 'From a YouTube video' })
    assert.deepEqual(v.source, { kind: 'video', title: 'Sensor logs in pandas', channel: 'Some channel', url: 'https://www.youtube.com/watch?v=AXXnSzmpyoI' })
    assert.deepEqual(v.app, { icon: 'vscode', label: 'VS Code · Jupyter' }) // the glyph and the words name one app
    assert.deepEqual(v.action, { kind: 'library', id: 'x_lesson', cont: false, label: 'Start lesson', can: true, why: undefined })
    const going = model.cardFor({ kind: 'library', id: 'x_lesson' }, src({ items: [{ ...item, progress: { stepIndex: 1, stepTitle: 'Load it', total: 4 } }] }))!
    assert.deepEqual(going.action, { kind: 'library', id: 'x_lesson', cont: true, label: 'Continue lesson', can: true, why: undefined })
    assert.equal(model.progressLine(going.progress, () => ''), 'Step 2 of 4')
    const done = model.cardFor({ kind: 'library', id: 'x_lesson' }, src({ items: [{ ...item, progress: undefined }], completed: [{ lessonId: 'l1', libraryId: 'x_lesson', title: 'x', finishedAt: Date.parse('2026-11-21T12:00:00Z') }] }))!
    assert.equal(done.progress.state, 'not_started') // a dashboard row alone is a date, not a finish
  })
  test('a saved lesson an engine cannot start, or not ready: the reason, never a dead button', () => {
    const item: LibraryItem = { id: 'y_lesson', title: 'Anything', steps: 3, tools: [], ready: true }
    assert.equal(model.cardFor({ kind: 'library', id: 'y_lesson' }, src({ items: [item], canStart: false }))!.action.why, 'This engine can’t start saved lessons yet.')
    assert.equal(model.cardFor({ kind: 'library', id: 'y_lesson' }, src({ items: [{ ...item, ready: false }] }))!.action.why, 'Not ready yet.')
    const v = model.cardFor({ kind: 'library', id: 'y_lesson' }, src({ items: [item] }))!
    assert.equal(v.app, undefined) // no tool, no plan: no "Works in"
    // Excel became a supported app (Dec 6, integrations): its own name and its own glyph.
    assert.deepEqual(model.cardFor({ kind: 'library', id: 'y_lesson' }, src({ items: [{ ...item, tools: ['excel'] }] }))!.app, { label: 'Excel', icon: 'excel' })
    assert.equal(v.source, undefined) // nothing says where it came from: no Source row
  })
  test('a saved lesson a plan built: its plan, its next lesson, its finish date', () => {
    const v = model.cardFor({ kind: 'library', id: 'lc_c_4' }, src({ mine: [LC_PLAN], items: LC_ITEMS }))!
    assert.deepEqual(v.kicker, { text: 'Intro to C · lesson 5 of 10', planId: 'intro-c' })
    assert.deepEqual(v.next?.ref, { kind: 'plan', planId: 'intro-c', index: 5 })
    assert.equal(v.progress.state, 'finished')
    assert.equal((v.progress as { at?: string }).at, '2026-11-26T20:30:00Z')
    assert.equal(v.passes, introC.lessons[4].passes)
  })
  test('a lesson that is gone: no card', () => {
    assert.equal(model.cardFor({ kind: 'plan', planId: 'no-such-plan', index: 0 }, src()), undefined)
    assert.equal(model.cardFor({ kind: 'library', id: 'nope' }, src()), undefined)
  })
  test('what you will build: one short clause from the catalog, or a one-sentence overview, else nothing', () => {
    assert.equal(model.buildLine('Teach X by writing a palindrome checker.'), 'You’ll write a palindrome checker.')
    assert.equal(model.buildLine('Teach X by building a robot that moves on a grid and reports its position over time'), undefined) // too long
    assert.equal(model.buildLine('Teach X by storing the weights of seven parcels.'), undefined) // not a build verb
    assert.equal(model.buildLine('Teach X by writing chat.py, a loop.'), undefined) // a comma: not one thing
    assert.equal(model.oneLine('A palindrome checker that answers yes or no.'), 'A palindrome checker that answers yes or no.')
    assert.equal(model.oneLine('One step at a time. miyagi checks each step you run.'), undefined)
    for (const p of [introC, planById('intro-python')!, planById('neural-networks')!])
      for (const l of p.lessons) {
        const line = model.buildLine(l.goal)
        if (line) assert.ok(line.split(/\s+/).length <= 12, line)
      }
  })
  test('Home Up next ids, the step fold', () => {
    assert.deepEqual(model.planRefFromNextId('intro-c:5'), STRINGS)
    assert.deepEqual(model.planRefFromNextId('pl-abc:def:2'), { kind: 'plan', planId: 'pl-abc:def', index: 2 })
    assert.equal(model.planRefFromNextId('lesson-3f9a21c0'), undefined)
    assert.deepEqual(model.foldSteps(['a', 'b', 'c', 'd', 'e'], false), { rows: ['a', 'b', 'c'], hidden: 2 })
    assert.deepEqual(model.foldSteps(['a', 'b', 'c', 'd', 'e'], true), { rows: ['a', 'b', 'c', 'd', 'e'], hidden: 0 })
    assert.deepEqual(model.foldSteps(['a', 'b'], false), { rows: ['a', 'b'], hidden: 0 })
  })
})

// ---- the card's markup ------------------------------------------------------------------------------------------------

const props = (view: import('../src/renderer/src/features/lesson-card/model').LessonCardView, over: Partial<import('../src/renderer/src/features/lesson-card/Card').CardProps> = {}): import('../src/renderer/src/features/lesson-card/Card').CardProps => ({
  view,
  reduced: false,
  busy: false,
  canReset: true,
  onClose: () => {},
  onStart: () => {},
  onOpenSource: () => {},
  onPlan: () => {},
  onOpenRef: () => {},
  onReset: async () => undefined,
  ...over
})

describe('the card is a labelled modal dialog with one primary action', () => {
  test('dialog, aria-modal, labelled by its title; one primary; no green when nothing passed; no playlist button', () => {
    const html = renderToStaticMarkup(h(card.LessonCard, props(model.cardFor(STRINGS, src())!)))
    assert.match(html, /role="dialog"/)
    assert.match(html, /aria-modal="true"/)
    const by = /aria-labelledby="([^"]+)"/.exec(html)?.[1]
    assert.ok(by)
    assert.match(html, new RegExp(`<h2 id="${by}"[^>]*>Strings</h2>`))
    assert.equal(html.match(/data-button="primary"/g)?.length, 1)
    assert.equal(html.includes(theme.color.green), false)
    assert.doesNotMatch(html, /playlist/i)
    assert.doesNotMatch(html, /Open video|Restart from step 1/) // no video, nothing started: no dead buttons
    assert.match(html, /not yet/)
  })
  test('in progress: the steps folded at three with All steps, Restart, one primary still', () => {
    const view = model.cardFor(STRINGS, src({ mine: [LC_PLAN], items: LC_ITEMS, details: { lc_c_strings: { item: LC_DETAIL.item, steps: LC_DETAIL.steps, overview: LC_DETAIL.overview } } }))!
    const html = renderToStaticMarkup(h(card.LessonCard, props(view)))
    assert.equal(html.match(/<li /g)?.length, 3)
    assert.match(html, /data-lesson-card-all-steps[^>]*>All 6 steps</)
    assert.match(html, />Restart from step 1</)
    assert.equal(html.match(/data-button="primary"/g)?.length, 1)
    // Green only for passed: the done prerequisite (Arrays).
    assert.match(html, /data-lesson-card-need="done"/)
    // Screen readers hear the state in words, not through a label on a plain span.
    assert.match(html, /<span class="sr-only">, done<\/span>/)
    assert.doesNotMatch(html, /data-lesson-card-need="[^"]*" aria-label/)
    // Without the engine's library.reset there is no Restart.
    assert.doesNotMatch(renderToStaticMarkup(h(card.LessonCard, props(view, { canReset: false }))), /Restart from step 1/)
  })
  test('a lesson from a video offers Open video (it opens in the browser, nothing plays here)', () => {
    const item: LibraryItem = { id: 'v_lesson', title: 'A video lesson', steps: 3, tools: ['vscode'], ready: true, source: { kind: 'youtube', title: 'The video', url: 'https://youtu.be/AXXnSzmpyoI' } }
    const html = renderToStaticMarkup(h(card.LessonCard, props(model.cardFor({ kind: 'library', id: 'v_lesson' }, src({ items: [item] }))!)))
    assert.match(html, />Open video</)
    assert.doesNotMatch(html, /<iframe|<video/)
  })
  test('the card source: no hex colors, no raw HTML, no Cursor, lowercase miyagi, no emoji', () => {
    const root = join(import.meta.dirname, '..', 'src', 'renderer', 'src', 'features', 'lesson-card')
    for (const f of readdirSync(root)) {
      const text = readFileSync(join(root, f), 'utf8')
      assert.doesNotMatch(text, /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|['"`]#[0-9a-fA-F]{3,4}['"`]/, `${f}: a hex color`)
      assert.doesNotMatch(text, /dangerouslySetInnerHTML/, f)
      assert.doesNotMatch(text, /\bCursor\b/, f)
      assert.doesNotMatch(text, /['"`][^'"`\n]*\bMiyagi\b[^'"`\n]*['"`]/, `${f}: the brand is lowercase`)
      assert.doesNotMatch(text, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, `${f}: no emoji`)
    }
  })
})

// ---- keys, click outside, focus ---------------------------------------------------------------------------------------

describe('keyboard and pointer rules', () => {
  test('Esc closes, Tab is trapped, other keys belong to the focused control', () => {
    assert.equal(focus.keyAction('Escape'), 'close')
    assert.equal(focus.keyAction('Tab'), 'tab')
    assert.equal(focus.keyAction('Enter'), null)
    assert.equal(focus.keyAction(' '), null)
  })
  test('Tab wraps from the last control to the first, Shift+Tab from the first to the last, and pulls focus back in', () => {
    assert.equal(focus.trapTarget(4, 3, false), 0)
    assert.equal(focus.trapTarget(4, 0, true), 3)
    assert.equal(focus.trapTarget(4, 1, false), null) // the browser moves it on
    assert.equal(focus.trapTarget(4, 2, true), null)
    assert.equal(focus.trapTarget(4, -1, false), 0)
    assert.equal(focus.trapTarget(4, -1, true), 3)
    assert.equal(focus.trapTarget(0, -1, false), null)
  })
  test('a press on the dim closes the card; a press inside the card does not', () => {
    let closed = 0
    const el = card.Scrim({ onClose: () => closed++ }) as unknown as El
    const scrim = {}
    ;(el.props.onMouseDown as (e: unknown) => void)({ target: scrim, currentTarget: scrim })
    assert.equal(closed, 1)
    ;(el.props.onMouseDown as (e: unknown) => void)({ target: {}, currentTarget: scrim })
    assert.equal(closed, 1)
    assert.equal(el.props['data-no-drag'], true)
  })
  test('the card rises and fades in on the house spring; with Reduce Motion it only fades', () => {
    const m = card.cardMotion(false)
    assert.deepEqual(m.initial, { opacity: 0, y: 10, scale: 0.97 })
    assert.equal((m.transition as { stiffness?: number }).stiffness, theme.spring.stiffness)
    const r = card.cardMotion(true)
    assert.deepEqual(r.initial, { opacity: 0 })
    assert.deepEqual(r.animate, { opacity: 1 })
    assert.equal('scale' in r.exit || 'y' in r.exit, false)
  })
})

describe('focus goes back to what opened the card', () => {
  beforeEach(reset)
  test('closed and fading out: Esc and Tab belong to the page again (the leaving card takes no key)', () => {
    let onKey: ((e: unknown) => void) | undefined
    g.addEventListener = (type: string, f: (e: unknown) => void) => void (type === 'keydown' && (onKey = f))
    g.removeEventListener = () => {}
    runEffects = true
    try {
      store.openLessonCard(STRINGS, { opener: null })
      walk(h(host.CardLayer, { lessonRef: STRINGS }))
    } finally {
      runEffects = false
      delete g.addEventListener
      delete g.removeEventListener
    }
    assert.ok(onKey, 'the layer listens for keys')
    const press = (key: string) => {
      const ev = { key, shiftKey: false, preventDefault: mock.fn(), stopPropagation: mock.fn() }
      onKey!(ev)
      return ev.preventDefault.mock.callCount() + ev.stopPropagation.mock.callCount()
    }
    // Open: Esc is the card's (it closes it and stops there).
    assert.equal(press('Escape'), 2)
    assert.equal(store.useLessonCard.getState().ref, undefined)
    // The same layer, still mounted for its exit fade: hands off.
    assert.equal(press('Escape'), 0)
    assert.equal(press('Tab'), 0)
  })
  const fake = (over: Partial<{ isConnected: boolean; inert: boolean }> = {}) => {
    const f = mock.fn()
    return { el: { isConnected: over.isConnected ?? true, closest: (s: string) => (s === '[inert]' && over.inert ? {} : null), focus: f }, f }
  }
  test('Esc / Close: the opener gets focus back', async () => {
    const o = fake()
    store.openLessonCard(STRINGS, { opener: o.el })
    assert.deepEqual(store.useLessonCard.getState().ref, STRINGS)
    store.closeLessonCard()
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(o.f.mock.callCount(), 1)
    assert.equal(store.useLessonCard.getState().ref, undefined)
  })
  test('a replaced opener: its stand-in by selector; a hidden page: nobody', async () => {
    const gone = fake({ isConnected: false })
    const stand = fake()
    assert.equal(await focus.restoreFocus(gone.el, '[data-plan-lesson="6"]', (s) => (s === '[data-plan-lesson="6"]' ? stand.el : null)), true)
    assert.equal(gone.f.mock.callCount(), 0)
    assert.equal(stand.f.mock.callCount(), 1)
    const hidden = fake({ inert: true })
    assert.equal(await focus.restoreFocus(hidden.el, undefined, () => null), false)
    assert.equal(hidden.f.mock.callCount(), 0)
  })
  test('Up next swaps the lesson and keeps the first opener; the page changing closes it without stealing focus', async () => {
    const o = fake()
    store.openLessonCard(STRINGS, { opener: o.el })
    store.openLessonCard({ kind: 'plan', planId: 'intro-c', index: 6 }, { keepOpener: true })
    assert.equal(store._openerForTest()?.el, o.el)
    useShell.setState({ page: 'skills' })
    assert.equal(store.useLessonCard.getState().ref, undefined)
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(o.f.mock.callCount(), 0)
  })
  test('the lesson starting (lesson.ready) closes the card', () => {
    store.openLessonCard(STRINGS, { opener: null })
    // A payload core/lesson.ts takes as it is (a lesson and its steps), so its own handler logs nothing.
    dispatch({ type: 'lesson.ready', payload: { lesson: { id: 'lc-c-strings', title: 'Strings' }, steps: [] } } as never)
    assert.equal(store.useLessonCard.getState().ref, undefined)
    useLesson.setState({ lesson: undefined, steps: [], building: false })
  })
})

// ---- starting from the card -------------------------------------------------------------------------------------------

describe('Start uses the row path, one click', () => {
  beforeEach(() => {
    reset()
    mock.timers.enable({ apis: ['setTimeout'] })
  })
  afterEach(() => mock.timers.reset())
  test('a plan lesson: the row own start when it passed one', () => {
    let ran = 0
    store.openLessonCard(STRINGS, { opener: null, start: () => ran++ })
    store.startFromCard(model.cardFor(STRINGS, src())!.action)
    assert.equal(ran, 1)
    store.startFromCard(model.cardFor(STRINGS, src())!.action) // in flight: not twice
    assert.equal(ran, 1)
  })
  test('a plan lesson with no row start: the plan start (a plan not added is added, then THAT lesson with plan {id, index})', () => {
    store.openLessonCard(STRINGS, { opener: null })
    store.startFromCard(model.cardFor(STRINGS, src())!.action)
    const start = sends.find((m) => m.type === 'plan.start')
    assert.equal(start?.payload.catalogId, 'intro-c')
    dispatch({ type: 'plans', payload: { reqId: start!.payload.reqId, items: [planStateFromCatalog(introC)] } } as never)
    const learn = sends.find((m) => m.type === 'learn')
    assert.deepEqual(learn?.payload.plan, { id: 'intro-c', index: 5 })
  })
  test('a saved lesson: library:start with continue only when it is in progress', async () => {
    store.startFromCard({ kind: 'library', id: 'lc_c_strings', cont: true, label: 'Continue lesson', can: true })
    await Promise.resolve()
    assert.deepEqual(invokes.find((a) => a[0] === 'library:start'), ['library:start', 'lc_c_strings', true])
    useLibrary.setState({ starting: undefined })
    useDash.setState({ starting: undefined })
    invokes.length = 0
    store.startFromCard({ kind: 'library', id: 'stage_venv', cont: false, label: 'Start lesson', can: true })
    await Promise.resolve()
    assert.deepEqual(invokes.find((a) => a[0] === 'library:start'), ['library:start', 'stage_venv', false])
  })
  test('a start that cannot happen sends nothing', () => {
    store.startFromCard({ kind: 'plan', planId: 'intro-c', index: 5, label: 'Start lesson', can: false, why: 'x' })
    assert.equal(sends.length, 0)
  })
})

// ---- every entry point opens the card on the right lesson -------------------------------------------------------------

describe('entry points open the card for the right lesson', () => {
  beforeEach(reset)
  test('plan path: a node click opens lesson 6 (no inline strip, no start), and the card starts it through the node', () => {
    const els = walk(h(PlanPage, { id: 'intro-c' }))
    const rows = els.filter((e) => e.type === 'button' && e.props['data-plan-lesson'])
    assert.equal(rows.length, 10)
    for (const r of rows) assert.equal(r.props['aria-haspopup'], 'dialog')
    click(rows.find((e) => e.props['data-plan-lesson'] === '6'))
    assert.deepEqual(store.useLessonCard.getState().ref, STRINGS)
    assert.equal(sends.length, 0) // inspecting starts nothing
    assert.equal(els.some((e) => e.props['data-plan-lesson-preview'] !== undefined), false)
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      store.startFromCard(model.cardFor(STRINGS, src())!.action)
      assert.equal(sends.find((m) => m.type === 'plan.start')?.payload.catalogId, 'intro-c')
    } finally {
      mock.timers.reset()
    }
  })
  test('plan path markup: nodes say they open a dialog, never aria-expanded', () => {
    const html = renderToStaticMarkup(h(PlanPage, { id: 'intro-c' }))
    const rows = html.match(/<button type="button" data-plan-lesson="\d+"[^>]*>/g) ?? []
    assert.equal(rows.length, 10)
    for (const r of rows) {
      assert.match(r, /aria-haspopup="dialog"/)
      assert.doesNotMatch(r, /aria-expanded/)
    }
  })
  test('App page: a first-lessons node opens THAT plan lesson (its plan and its index); nothing starts', () => {
    // The plan the VS Code page starts with: the first Start here plan in one of its tools (apps/model APPS).
    const tools = ['vscode', 'jupyter', 'terminal']
    const plan = START_HERE.map((id) => planById(id)).find((p) => !!p && tools.includes(p.tool.id))!
    assert.ok(plan, 'a Start here plan teaches in VS Code')
    const els = walk(h(AppPage, { id: 'vscode' }))
    const row = els.find((e) => e.type === 'button' && e.props['data-plan-lesson'] === '2')
    assert.ok(row, 'the second first-lessons node is there')
    // The node names the lesson the card will name.
    const title = plan.lessons[1].title
    assert.ok(String(row!.props['aria-label']).includes(title), title)
    click(row)
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'plan', planId: plan.id, index: 1 })
    assert.equal(model.cardFor(store.useLessonCard.getState().ref!, src())!.title, title)
    assert.equal(sends.length, 0)
  })
  test('App page: a "Yours in" row opens that saved lesson card (not the Library preview, no start)', () => {
    useLibrary.setState({ items: LC_ITEMS })
    const els = walk(h(AppPage, { id: 'vscode' }))
    const rows = els.filter((e) => e.type === ui.TableRow && dataOf(e)['data-app-mylesson'])
    assert.ok(rows.length >= 3, 'the saved lessons are listed under Yours')
    for (const r of rows) assert.equal(dataOf(r)['aria-haspopup'], 'dialog')
    const pick = LC_ITEMS[3]
    const row = rows.find((e) => dataOf(e)['data-app-mylesson'] === pick.id)
    assert.ok(walk(row!.props.children).some((e) => e.type === 'span' && e.props.children === pick.title), pick.title)
    click(row)
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'library', id: pick.id })
    assert.equal(useLibrary.getState().openId, undefined)
    assert.equal(invokes.some((a) => a[0] === 'library:start'), false)
    assert.equal(sends.length, 0)
  })
  test('Library row: opens the saved lesson (its preview pane stays closed)', () => {
    plans.usePlans.setState({ view: { kind: 'library' } })
    useLibrary.setState({ items: LC_ITEMS })
    const els = walk(h(Lessons))
    // Click a row that is neither first nor in progress, so a card that always opened those would fail.
    const card = els.find((e) => e.props['data-lesson'] === 'lc_c_3')
    assert.ok(card, 'the Functions card renders')
    const row = walk(card!.props.children as React.ReactNode).find((e) => e.props['aria-haspopup'] === 'dialog' && typeof e.props.onClick === 'function')
    click(row)
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'library', id: 'lc_c_3' })
    assert.equal(useLibrary.getState().openId, undefined)
    assert.equal(invokes.some((a) => a[0] === 'library:start'), false)
  })
  test('Home Up next: a plan lesson row and a saved lesson row', () => {
    const m = { plans: [], passes: [], week: [], stats: {}, skills: [], skillsDone: 0, skillsTotal: 0, fresh: [], next: [
      { id: 'intro-c:6', title: 'Pointers', meta: 'VS Code · 6 steps', cover: 'code', goal: introC.lessons[6].goal },
      { id: 'lc_c_strings', title: 'Strings', meta: 'VS Code', cover: 'code' }
    ] }
    const els = walk(h(HomePage, { m: m as never, now: Date.now(), ask: null, cont: null }))
    const rowOf = (id: string): El | undefined => els.find((e) => (dataOf(e)['data-lesson'] ?? e.props['data-lesson']) === id && typeof e.props.onClick === 'function')
    click(rowOf('intro-c:6'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'plan', planId: 'intro-c', index: 6 })
    click(rowOf('lc_c_strings'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'library', id: 'lc_c_strings' })
    assert.equal(sends.length, 0)
  })
  test('Skill page: a lesson stop opens THAT lesson card; a topic stop opens the skill page', () => {
    useLibrary.setState({ items: [] })
    const g = graph()
    const els = walk(h(SkillPage, { ctx: ctxOf(g), n: g.byId['np.broadcast'], back: 'Skills', onBack: () => {}, onSkill: () => assert.fail('a lesson stop opened a skill') }))
    // ui-v4's pick is Broadcasting, to continue at "The forward pass": a catalog lesson (Neural networks, lesson 4).
    click(stopOf(els, 'The forward pass'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'plan', planId: 'neural-networks', index: 3 })
    assert.equal(planById('neural-networks')!.lessons[3].title, 'The forward pass')
    // The skill's own stop on its topic's path opens the skill's page (not a lesson).
    const opened: string[] = []
    const topic = groupsOf(g).find((x) => x.id === g.byId['np.broadcast'].track)!
    const stops = walk(h(GroupPage, { ctx: ctxOf(g), group: topic, onBack: () => {}, onSkill: (id: string) => opened.push(id) }))
    click(stops.find((e) => e.type === 'button' && e.props['data-skill-card'] === 'np.broadcast'))
    assert.deepEqual(opened, ['np.broadcast'])
  })
  test('Skill page: a skill whose lesson is saved opens the saved lesson card by its library id', () => {
    useLibrary.setState({ items: [] })
    const g2 = graph({ 'nn.layer': [{ lessonId: 'lc-c-strings', libraryId: 'lc_c_strings', title: 'Strings', stepIds: [], inProgress: true }] })
    const els = walk(h(SkillPage, { ctx: ctxOf(g2), n: g2.byId['nn.layer'], back: 'Skills', onBack: () => {}, onSkill: () => assert.fail('a lesson stop opened a skill') }))
    click(stopOf(els, 'Strings'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'library', id: 'lc_c_strings' })
  })
  test('Skill page: each lesson opens its own card; Continue still starts the saved lesson in one click', async () => {
    useLibrary.setState({ items: [] })
    const g2 = graph({
      'nn.layer': [
        { lessonId: 'lc-c-strings', libraryId: 'lc_c_strings', title: 'Strings', stepIds: [], inProgress: true },
        { lessonId: 'lesson-fwd', title: 'The forward pass', stepIds: [], inProgress: false }
      ]
    })
    const els = walk(h(SkillPage, { ctx: ctxOf(g2), n: g2.byId['nn.layer'], back: 'Skills', onBack: () => {}, onSkill: () => assert.fail('a lesson stop opened a skill') }))
    click(stopOf(els, 'Strings'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'library', id: 'lc_c_strings' })
    click(stopOf(els, 'The forward pass'))
    assert.deepEqual(store.useLessonCard.getState().ref, { kind: 'plan', planId: 'neural-networks', index: 3 })
    store.closeLessonCard(false)
    // Continue (nn.layer is practicing) is the skill's start, never the card: library.start on the lesson in progress.
    const go = els.find((e) => e.type === PrimaryButton && e.props.label === 'Continue')
    assert.ok(go, 'the skill page has its Continue')
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      click(go)
      await new Promise((r) => setImmediate(r))
      assert.deepEqual(invokes.filter((a) => a[0] === 'library:start'), [['library:start', 'lc_c_strings', false]])
      assert.equal(store.useLessonCard.getState().ref, undefined)
      mock.timers.tick(15_000) // the start's wait for lesson.ready runs out
    } finally {
      mock.timers.reset()
    }
  })
  test('a skill row with no lesson to point at stays plain text', () => {
    const el = link.LessonCardLink({ children: 'x' }) as unknown as El
    assert.equal(el.type, React.Fragment)
    assert.equal(link.refForTitle('No such lesson anywhere', []), undefined)
    // A title several plans share ("Strings"): the learner's own plan wins.
    assert.deepEqual(link.refForTitle('Strings', [LC_PLAN]), STRINGS)
    const { PLANS } = require('../src/renderer/src/features/plans/catalog') as typeof import('../src/renderer/src/features/plans/catalog')
    const uses = (t: string): number => PLANS.reduce((n, p) => n + p.lessons.filter((l) => l.title.toLowerCase() === t.toLowerCase()).length, 0)
    const i = introC.lessons.findIndex((l) => uses(l.title) === 1)
    assert.deepEqual(link.refForTitle(introC.lessons[i].title, []), { kind: 'plan', planId: 'intro-c', index: i })
  })
})

// ---- a saved lesson the Library list doesn't have ---------------------------------------------------------------------

describe('a saved lesson the list does not have is asked for by id', () => {
  beforeEach(reset)
  const ID = 'lc_c_strings'
  const REF = { kind: 'library', id: ID } as const
  const lib = (over: Partial<{ details: Record<string, null>; failed: Record<string, boolean>; listLoaded: boolean }> = {}) => ({ details: {}, failed: {}, listLoaded: true, ...over })
  test('the phase: a skeleton until its preview (and the list) answered, the gone line only after a failed or empty answer', () => {
    assert.deepEqual(model.cardPhase(REF, undefined, lib()), { show: 'loading', ask: ID })
    assert.deepEqual(model.cardPhase(REF, undefined, lib({ failed: { [ID]: true }, listLoaded: false })), { show: 'loading', ask: ID })
    assert.deepEqual(model.cardPhase(REF, undefined, lib({ failed: { [ID]: true } })), { show: 'gone', ask: ID })
    assert.deepEqual(model.cardPhase(REF, undefined, lib({ details: { [ID]: null } })), { show: 'gone', ask: ID })
    // A plan lesson that is gone, or an id the engine could never have: no ask, the gone line.
    assert.deepEqual(model.cardPhase({ kind: 'plan', planId: 'no-such-plan', index: 0 }, undefined, lib()), { show: 'gone' })
    assert.deepEqual(model.cardPhase({ kind: 'library', id: 'not an id' }, undefined, lib()), { show: 'gone' })
    // A plan lesson with a built lesson asks for that preview (its steps).
    const v = model.cardFor(STRINGS, src({ mine: [LC_PLAN] }))!
    assert.deepEqual(model.cardPhase(STRINGS, v, lib()), { show: 'card', ask: 'lc_c_strings' })
  })
  const shown = (): string[] => walk(h(host.CardLayer, { lessonRef: REF })).flatMap((e) => (typeof e.props['data-lesson-card'] === 'string' ? [e.props['data-lesson-card'] as string] : []))
  /** Walk once with effects on (the layer's window key listener lands on a stand-in). */
  const mount = (): string[] => {
    g.addEventListener = () => {}
    g.removeEventListener = () => {}
    runEffects = true
    try {
      return shown()
    } finally {
      runEffects = false
      delete g.addEventListener
      delete g.removeEventListener
    }
  }
  const answer = (detail: () => Promise<unknown>) =>
    mock.method(bridge, 'invoke', (...a: unknown[]) => (invokes.push(a), a[0] === 'library:get' ? detail() : Promise.resolve(null)))
  test('unknown to the list: the card asks library:get, shows the skeleton, then that lesson', async () => {
    const m = answer(async () => ({ item: LC_DETAIL.item, steps: LC_DETAIL.steps, overview: LC_DETAIL.overview }))
    try {
      assert.deepEqual(mount(), ['loading'])
      assert.deepEqual(invokes.filter((a) => a[0] === 'library:get'), [['library:get', ID]])
      await new Promise((r) => setImmediate(r))
      assert.deepEqual(shown(), [`lib:${ID}`])
      const html = renderToStaticMarkup(h(card.LessonCard, props(model.cardFor(REF, src({ details: useLibrary.getState().details }))!)))
      assert.match(html, /<h2 id="lesson-card-title"[^>]*>Strings<\/h2>/)
    } finally {
      m.mock.restore()
    }
  })
  test('unknown to the list and its library:get fails: the gone line', async () => {
    const m = answer(() => Promise.reject(new Error('no engine')))
    try {
      assert.deepEqual(mount(), ['loading'])
      await new Promise((r) => setImmediate(r))
      assert.equal(useLibrary.getState().detailFailed[ID], true)
      assert.deepEqual(shown(), ['gone'])
    } finally {
      m.mock.restore()
    }
  })
  test('the skeleton is the card frame: a labelled modal dialog, Close, no primary and no spinner', () => {
    const html = renderToStaticMarkup(h(card.LoadingCard, { reduced: false, onClose: () => {} }))
    assert.match(html, /role="dialog"/)
    assert.match(html, /aria-modal="true"/)
    assert.match(html, /aria-labelledby="lesson-card-title"/)
    assert.match(html, /<h2 id="lesson-card-title"/)
    assert.match(html, /data-lesson-card-close/)
    assert.doesNotMatch(html, /data-button="primary"|spinner|animate-spin/)
  })
})

// ---- the NN demo path never goes through the card ---------------------------------------------------------------------

describe('the demo path is untouched', () => {
  const read = (p: string): string => readFileSync(join(import.meta.dirname, '..', 'src', 'renderer', 'src', p), 'utf8')
  test('Home Continue / Start here, the ask, the launcher and the notch home start in one click, without the card', () => {
    for (const p of ['features/library/Home.tsx', 'features/library/home/Top.tsx', 'features/launcher/Launcher.tsx', 'features/launcher/library.ts', 'features/notch-home/index.tsx', 'features/library/homeModel.ts'])
      assert.doesNotMatch(read(p), /lesson-card/, p)
    assert.match(read('features/library/Home.tsx'), /start\(hero\.id, hero\.kind === 'resume'\)/)
  })
  test('the first-run short lessons still start in one click', () => {
    assert.match(read('features/library/Library.tsx'), /onClick=\{\(\) => bridge\.send\(cmd\('learn', \{ query: l\.goal, mode: 'lesson' \}\)\)\}/)
  })
})

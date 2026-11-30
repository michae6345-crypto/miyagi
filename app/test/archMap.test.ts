/**
 * features/arch-map, lane A (state, wire, bon, keys), offline: no window, no engine, no model call.
 *
 *   model   the tour's stops, focus, which part a click means, lit elements, connected, the two-reads rule, the
 *           strip's words, with the NN lesson's own parts (demo/cache/lessons/text-nn-from-scratch.json, nn1-nn3)
 *   store   code.locate goes out only with the capability; only our reqIds (and "mock") are accepted, the newest ask
 *           per part wins; the board, tour, Next/Back/Done, clicks; end() clears and fades only arch: marks
 *   wire    the flyout's probe, its retries (fast, then slow) and a check.updated probe, the step's first open on its
 *           focus (in focus order, parts not written yet included), a stop's fresh read, its ask (reveal only when
 *           needed), its prefetch and its poll schedule, and everything ending on close, step change, pass, dismiss
 *   keys    the board holds main's global Escape while open; a press ends it and closes the diagram; the overlay
 *           lets go once on load; main letting go on its own clears what the renderer thinks it holds
 *   main    main/features/arch-map.ts binds Escape only while asked, lets it go on a press, false, the 10 min cap,
 *           lesson.ended and will-quit (the cap and lesson.ended broadcast it); a taken key only logs
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/archMap.test.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Vite-only modules (import.meta.glob scenarios, the feature registry, assets) resolve to small stand-ins.
const dir = mkdtempSync(join(tmpdir(), 'arch-map-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
const STUBS: Record<string, string> = {
  '/src/renderer/src/features/cards/panel.ts': stub(
    'cards-panel.mjs',
    [
      'export const drawerExport = () => undefined',
      'export const panelStore = () => undefined',
      'export const isRouted = () => false',
      'export const panelShown = () => false',
      'export const usePanelShown = () => false',
      'export const useRoutedAway = () => false'
    ].join('\n')
  ),
  '/src/renderer/src/features/launcher/keys.ts': stub(
    'launcher-keys.mjs',
    // No keycaps here: nothing this file checks draws one.
    ["export const isFlipKey = (e) => e.key === 'Tab' && e.altKey && !e.metaKey", "export const navKey = () => ''", 'export const demoEnabled = false'].join('\n')
  )
}
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    const r = next(specifier, context)
    const swap = Object.entries(STUBS).find(([end]) => r.url.endsWith(end))
    return swap ? { url: swap[1], shortCircuit: true } : r
  }
})

type Sent = { type: string; payload: Record<string, unknown> }
const sends: Sent[] = []
const invokes: { channel: string; args: unknown[] }[] = []
const features = new Map<string, Set<(p?: unknown) => void>>()
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: (channel: string, cb: (p?: unknown) => void) => {
    if (!features.has(channel)) features.set(channel, new Set())
    features.get(channel)!.add(cb)
    return () => features.get(channel)!.delete(cb)
  },
  emit: () => {},
  ready: () => {},
  send: (m: Sent) => void sends.push(m),
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => (invokes.push({ channel, args }), Promise.resolve(null))
}
const store = new Map<string, string>()
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) }
g.window ??= { tut, location: { search: '', hash: '#/overlay' }, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' }, classList: { add: () => {}, remove: () => {} } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, querySelector: () => null, hidden: false }
g.location ??= { search: '', hash: '#/overlay' }
g.innerWidth ??= 1440
g.innerHeight ??= 900
g.addEventListener ??= () => {}
g.removeEventListener ??= () => {}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 5_000_000 })

const { dispatch, emitUi } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
// Load order as the app's (annotate loads the drawer store first): diagrams/store reads the cards store at load.
require('../src/renderer/src/features/drawer/store')
const { useDiagram } = require('../src/renderer/src/features/diagrams/store') as typeof import('../src/renderer/src/features/diagrams/store')
const { useAnnotate, show: showAnnotate } = require('../src/renderer/src/features/annotate/store') as typeof import('../src/renderer/src/features/annotate/store')
const { usePointing } = require('../src/renderer/src/features/buddy/pointing') as typeof import('../src/renderer/src/features/buddy/pointing')
const M = require('../src/renderer/src/features/arch-map/model') as typeof import('../src/renderer/src/features/arch-map/model')
const T = require('../src/renderer/src/features/arch-map/types') as typeof import('../src/renderer/src/features/arch-map/types')
const S = require('../src/renderer/src/features/arch-map/store') as typeof import('../src/renderer/src/features/arch-map/store')
const B = require('../src/renderer/src/features/arch-map/bon') as typeof import('../src/renderer/src/features/arch-map/bon')
const W = require('../src/renderer/src/features/arch-map/wire') as typeof import('../src/renderer/src/features/arch-map/wire')
require('../src/renderer/src/features/arch-map/keys')
/** What keys.ts asked main when the overlay loaded (before any test clears the log). */
const startAsks = invokes.filter((x) => x.channel === 'arch-map:esc').map((x) => x.args)

type Part = import('../src/renderer/src/features/arch-map/types').DiagramPart
type Step = { id: string; code: string; diagram_parts?: Part[]; diagram_focus?: string[] }
const LESSON = JSON.parse(readFileSync(join(__dirname, '../../demo/cache/lessons/text-nn-from-scratch.json'), 'utf8')) as { steps: Step[] }
const step = (id: string): Step => LESSON.steps.find((s) => s.id === id) as Step
const parts = (id: string): Part[] => step(id).diagram_parts ?? []
const focus = (id: string): string[] | undefined => step(id).diagram_focus

const ev = (type: string, payload: unknown): void => dispatch({ type, payload } as never)
const hello = (caps: string[] = ['code.locate']): void => ev('engine.hello', { version: 't', contract: '2026-11-20', capabilities: caps })
const locates = (): Sent[] => sends.filter((m) => m.type === 'code.locate')
const lastLocate = (): Sent => locates()[locates().length - 1]
const askedIds = (m: Sent): string[] => (m.payload.parts as { id: string }[]).map((p) => p.id)
const LIVE = { kind: 'network', stepId: undefined, data: { layers: [1, 4, 4, 1], frames: [[0]] } } as never

/** Start step `id` of the NN lesson (step.started as the engine sends it: camelCase parts / focus). */
function startStep(id: string): void {
  const s = step(id)
  ev('step.started', { stepId: s.id, index: 0, title: s.id, instructions: 'Do it.', code: s.code, diagramParts: s.diagram_parts, diagramFocus: s.diagram_focus })
}
const openFlyout = (): void => useDiagram.setState({ open: true, diagram: LIVE })
const closeFlyout = (): void => useDiagram.setState({ open: false })

const R = (x: number, y: number, w = 200, h = 18) => ({ x, y, w, h })
/** The engine's answer for the NN parts, all on screen (nn.py as written through nn3, update / loss not yet). */
function onScreen(reqId: string, ids: string[] = ['input', 'hidden1', 'weights', 'hidden2', 'output']): void {
  const at: Record<string, { line: number; endLine: number; rect: { x: number; y: number; w: number; h: number } }> = {
    input: { line: 5, endLine: 6, rect: R(64, 136, 365, 36) },
    hidden1: { line: 17, endLine: 17, rect: R(64, 352, 221) },
    weights: { line: 9, endLine: 14, rect: R(64, 208, 243, 108) },
    hidden2: { line: 18, endLine: 18, rect: R(64, 370, 228) },
    output: { line: 19, endLine: 19, rect: R(64, 388, 235) }
  }
  ev('code.located', { reqId, parts: ids.map((id) => (at[id] ? { id, ...at[id] } : { id, reason: 'not_in_file' })) })
}

function fresh(): void {
  emitUi('reset')
  closeFlyout()
  mock.timers.runAll()
  useAnnotate.setState({ marks: [] })
  usePointing.setState({ marks: [] })
  sends.length = 0
  invokes.length = 0
  hello()
}

// ---------------------------------------------------------------------------------------------------------------

describe('model', () => {
  test('the tour: the first part per element slot, in data order (weights and weights:k are one slot)', () => {
    const five = ['input', 'hidden1', 'weights', 'hidden2', 'output']
    assert.deepEqual(M.tourIds(parts('nn1')), five)
    assert.deepEqual(M.tourIds(parts('nn3')), five)
    assert.deepEqual(M.tourIds(parts('nn2')), five) // back-w3 (weights:2) and back-w2 (weights:1) share the weights slot
    const odd: Part[] = [
      { id: 'a', label: 'A', note: '', element: 'weights:1', code: { file: 'f.py', match: 'a' } },
      { id: 'b', label: 'B', note: '', element: 'weights', code: { file: 'f.py', match: 'b' } },
      { id: 'c', label: 'C', note: '', element: 'layer:0' },
      { id: 'd', label: 'D', note: '', code: { file: 'f.py', match: 'd' } },
      { id: 'e', label: 'E', note: '', element: 'layer:0', code: { file: 'f.py', match: 'e' } }
    ]
    assert.deepEqual(M.tourIds(odd), ['a', 'e'])
  })

  test('focus: the step focus parts that exist, in focus order (the order to show them)', () => {
    // nn3 "Write the training loop": the weights, then the update, then the loss.
    assert.deepEqual(focus('nn3'), ['weights', 'update', 'loss'])
    assert.deepEqual(M.focusIds(parts('nn3'), focus('nn3')), ['weights', 'update', 'loss'])
    assert.deepEqual(M.focusIds(parts('nn2'), ['grads', 'error', 'nope']), ['grads', 'error'])
    assert.deepEqual(M.focusIds(parts('nn3'), ['loss', 'weights', 'loss']), ['loss', 'weights'])
    assert.deepEqual(M.focusIds(parts('nn1'), focus('nn1')), [])
  })

  test("the step's focus view: focus order, parts not written yet included, only once one focus part is on screen", () => {
    const f = ['weights', 'update', 'loss']
    const on = { weights: { line: 9, endLine: 14, rect: R(64, 208, 243, 108) }, update: { reason: 'not_in_file' as const }, loss: { reason: 'not_in_file' as const } }
    assert.deepEqual(M.focusStops(parts('nn3'), f, on), ['weights', 'update', 'loss'])
    assert.deepEqual(M.focusStops(parts('nn3'), ['update', 'weights'], on), ['update', 'weights'])
    // The weights one scroll away (connected, no rect) and the rest not written: nothing on screen, no focus view.
    assert.deepEqual(M.focusStops(parts('nn3'), f, { ...on, weights: { line: 9, reason: 'off_screen' } }), [])
    assert.deepEqual(M.focusStops(parts('nn3'), f, { update: on.update, loss: on.loss }), [])
    // A part VS Code can't show (no_editor) or not answered yet is left out; one scroll away stays in.
    assert.deepEqual(M.focusStops(parts('nn3'), f, { weights: on.weights, update: { reason: 'no_editor' } }), ['weights'])
    assert.deepEqual(M.focusStops(parts('nn3'), f, { weights: on.weights, loss: { line: 30, reason: 'off_screen' } }), ['weights', 'loss'])
    assert.deepEqual(M.focusStops(parts('nn3'), undefined, on), [])
  })

  test('a click: the focus part wins, else the first in data order; weights:k falls back to weights', () => {
    assert.equal(M.partForElement(parts('nn1'), 'layer:3'), 'output')
    assert.equal(M.partForElement(parts('nn3'), 'layer:3', ['weights', 'update']), 'output') // output and loss, neither in focus
    assert.equal(M.partForElement(parts('nn3'), 'layer:3', focus('nn3')), 'loss') // output, loss: loss is focus
    assert.equal(M.partForElement(parts('nn2'), 'layer:3', focus('nn2')), 'error') // output, error: error is focus
    assert.equal(M.partForElement(parts('nn2'), 'weights:2', focus('nn2')), 'back-w3') // its own band
    assert.equal(M.partForElement(parts('nn2'), 'weights:0', focus('nn2')), 'grads') // no band part: weights, grads (focus)
    assert.equal(M.partForElement(parts('nn3'), 'weights:1', focus('nn3')), 'weights') // weights, update: both focus, first in focus order
    assert.equal(M.partForElement(parts('nn3'), 'weights:1', ['update', 'weights']), 'update') // focus order, not data order
    assert.equal(M.partForElement(parts('nn1'), 'weights:1'), 'weights')
    assert.equal(M.partForElement(parts('nn1'), 'layer:0'), 'input')
    assert.equal(M.partForElement(parts('nn1'), 'layer:9'), undefined)
  })

  test("lit: the parts' elements; weights lights every band", () => {
    const all = ['weights', 'weights:0', 'weights:1', 'weights:2']
    assert.deepEqual(M.litElements(parts('nn1'), ['weights']), all)
    assert.deepEqual(M.litElements(parts('nn3'), M.focusIds(parts('nn3'), focus('nn3'))), [...all, 'layer:3'])
    assert.deepEqual(M.litElements(parts('nn1'), ['output', 'input']), ['layer:0', 'layer:3'])
    assert.deepEqual(M.litElements(parts('nn2'), ['back-w3']), ['weights:2'])
    assert.deepEqual(M.litElements(parts('nn1'), []), [])
  })

  test('connected: a part with a line and a rect, or one scroll away; no_editor alone is not', () => {
    assert.equal(M.isConnected({ input: { reason: 'no_editor', at: 0, stable: false } }), false)
    assert.equal(M.isConnected([{ reason: 'no_lesson' }, { reason: 'not_in_file' }, { reason: 'unavailable' }]), false)
    assert.equal(M.isConnected([{ rect: R(0, 0) }]), false) // a rect without a line is not a found part
    assert.equal(M.isConnected([{ reason: 'no_editor' }, { line: 4, reason: 'off_screen' }]), true)
    assert.equal(M.isConnected([{ line: 4, reason: 'file_not_active' }]), true)
    assert.equal(M.isConnected([{ line: 4, rect: R(64, 100) }]), true)
    assert.equal(M.isConnected([{ line: 4, reason: 'not_in_file' }]), false)
  })

  test('stable: two reads agree within 6 pt per edge, the later asked >= 1.1 s after any reveal', () => {
    const first = M.nextLocated(undefined, { id: 'x', line: 3, rect: R(64, 100) }, 1000, 0)
    assert.equal(first.stable, false) // one read is never enough
    const near = M.nextLocated(first, { id: 'x', line: 3, rect: R(69, 104, 195, 16) }, 2500, 0)
    assert.equal(near.stable, true)
    assert.deepEqual(near.prev, R(64, 100))
    assert.equal(M.nextLocated(first, { id: 'x', line: 3, rect: R(71, 100) }, 2500, 0).stable, false) // 7 pt off
    assert.equal(M.nextLocated(first, { id: 'x', line: 3, rect: R(64, 100, 207) }, 2500, 0).stable, false) // right edge 7 off
    // A reveal at 2000: an ask at 3000 is too soon after it, one at 3100 is not.
    assert.equal(M.nextLocated(first, { id: 'x', line: 3, rect: R(64, 100) }, 3200, 2000, 3000).stable, false)
    assert.equal(M.nextLocated(first, { id: 'x', line: 3, rect: R(64, 100) }, 3200, 2000, 3100).stable, true)
    // A missing rect is never stable, and the next read has nothing to agree with.
    const gone = M.nextLocated(near, { id: 'x', line: 3, reason: 'off_screen', direction: 'down' }, 4000, 0)
    assert.equal(gone.stable, false)
    assert.equal(gone.direction, 'down')
    assert.equal(M.nextLocated(gone, { id: 'x', line: 3, rect: R(64, 100) }, 5000, 0).stable, false)
    // Junk from the wire is dropped.
    const junk = M.nextLocated(undefined, { id: 'x', line: Number.NaN, rect: { x: 1, y: 2, w: 0, h: 5 }, reason: 'what' as never }, 1, 0)
    assert.deepEqual(junk, { at: 1, stable: false })
  })

  test('a stop reveals only lines the last read could not show in full', () => {
    assert.equal(M.needsReveal(undefined), true)
    assert.equal(M.needsReveal({ line: 9, endLine: 14, reason: undefined }), true)
    assert.equal(M.needsReveal({ line: 9, endLine: 14, rect: R(64, 208, 243, 108) }), false) // 18 pt a line
    assert.equal(M.needsReveal({ line: 9, endLine: 14, rect: R(64, 860, 243, 36) }), true) // only 2 of 6 lines show
    assert.equal(M.needsReveal({ line: 17, rect: R(64, 352) }), false)
  })

  test("the strip's words", () => {
    assert.equal(M.reasonLine('not_in_file', 'nn.py'), 'Not in nn.py yet.')
    assert.equal(M.reasonLine('off_screen', 'nn.py'), 'Scrolled out of view in nn.py.')
    assert.equal(M.reasonLine('file_not_active', 'nn.py'), 'Open nn.py in VS Code to see it.')
    for (const r of ['no_editor', 'no_lesson', 'unavailable'] as const) assert.equal(M.reasonLine(r, 'nn.py'), "Can't see VS Code right now.")
    assert.equal(M.reasonLine(undefined, 'nn.py'), undefined)
    assert.equal(M.lineRef('nn.py', 17), 'nn.py · line 17')
    assert.equal(M.lineRef('nn.py', 17, 17), 'nn.py · line 17')
    assert.equal(M.lineRef('nn.py', 9, 14), 'nn.py · lines 9–14')
    assert.equal(M.lineRef('nn.py', undefined, 14), undefined)
  })

  test("the step's own lines for a part not in the file yet", () => {
    const update = parts('nn3').find((p) => p.id === 'update')!
    assert.equal(
      M.stepSnippet(step('nn3').code, update.code),
      ['W3 -= lr * dW3', 'b3 -= lr * db3', 'W2 -= lr * dW2', 'b2 -= lr * db2', 'W1 -= lr * dW1', 'b1 -= lr * db1'].join('\n')
    )
    const loss = parts('nn3').find((p) => p.id === 'loss')!
    assert.equal(M.stepSnippet(step('nn3').code, loss.code), 'loss = np.mean((out - y) ** 2)')
    const input = parts('nn1').find((p) => p.id === 'input')!
    assert.equal(M.stepSnippet(step('nn1').code, input.code), 'X = np.linspace(-np.pi, np.pi, 50).reshape(-1, 1)\ny = np.sin(X)')
    // lines: a span from the match; never more than 6 lines; not in this step's code: nothing.
    assert.equal(M.stepSnippet(step('nn1').code, { file: 'nn.py', match: 'def forward', lines: 2 }), 'def forward(X):\n    h1 = np.tanh(X @ W1 + b1)')
    assert.equal(M.stepSnippet(step('nn1').code, { file: 'nn.py', match: 'X = np.linspace', lines: 20 })!.split('\n').length, 6)
    assert.equal(M.stepSnippet(step('nn1').code, parts('nn3').find((p) => p.id === 'update')!.code), undefined)
    assert.equal(M.stepSnippet(undefined, input.code), undefined)
    // A plain substring, never a regex.
    assert.equal(M.stepSnippet('a = b ** 2', { file: 'f.py', match: 'b ** 2' }), 'a = b ** 2')
    assert.equal(M.stepSnippet('a = bb 2', { file: 'f.py', match: 'b* 2' }), undefined)
  })

  test('the stop poll: every 1.5 s for 20 s, then every 5 s, none from 2 min; a part not in the file only the first 20 s', () => {
    assert.equal(M.pollDelay(0), T.POLL_MS)
    assert.equal(M.pollDelay(T.POLL_FAST_FOR_MS - 1), T.POLL_MS)
    assert.equal(M.pollDelay(T.POLL_FAST_FOR_MS), T.POLL_SLOW_MS)
    assert.equal(M.pollDelay(T.POLL_STOP_MS - 1), T.POLL_SLOW_MS)
    assert.equal(M.pollDelay(T.POLL_STOP_MS), undefined)
    assert.equal(M.pollDelay(5000, 'not_in_file'), T.POLL_MS)
    assert.equal(M.pollDelay(T.POLL_FAST_FOR_MS, 'not_in_file'), undefined)
    assert.equal(M.pollDelay(T.POLL_FAST_FOR_MS, 'off_screen'), T.POLL_SLOW_MS)
    assert.deepEqual([T.POLL_MS, T.POLL_FAST_FOR_MS, T.POLL_SLOW_MS, T.POLL_STOP_MS], [1500, 20_000, 5000, 120_000])
  })

  test('the probe: every 3 s for its first 5 asks, then every 10 s', () => {
    assert.deepEqual([1, 2, 3, 4].map(M.probeDelay), [T.PROBE_MS, T.PROBE_MS, T.PROBE_MS, T.PROBE_MS])
    assert.equal(M.probeDelay(T.PROBE_TRIES), T.PROBE_SLOW_MS)
    assert.equal(M.probeDelay(100), T.PROBE_SLOW_MS)
    assert.deepEqual([T.PROBE_MS, T.PROBE_TRIES, T.PROBE_SLOW_MS], [3000, 5, 10_000])
  })

  test('the probe asks the tour first, then focus, then the rest, at most 12', () => {
    assert.deepEqual(M.probeIds(parts('nn3'), focus('nn3')), ['input', 'hidden1', 'weights', 'hidden2', 'output', 'update', 'loss'])
    const many: Part[] = Array.from({ length: 15 }, (_, k) => ({ id: `p${k}`, label: 'P', note: '', element: `layer:${k}`, code: { file: 'f.py', match: `m${k}` } }))
    assert.equal(M.probeIds(many).length, M.LOCATE_MAX)
  })
})

// ---------------------------------------------------------------------------------------------------------------

describe('store', () => {
  beforeEach(fresh)

  test('code.locate goes out only when the engine lists it, with reqIds arch:<n>', () => {
    startStep('nn1')
    hello([])
    assert.equal(S.locate(['input']), undefined)
    assert.equal(locates().length, 0)
    hello()
    const id = S.locate(['input', 'nope', 'weights'], 'weights')
    assert.match(id ?? '', /^arch:\d+$/)
    const m = lastLocate()
    assert.equal(m.payload.reqId, id)
    assert.deepEqual(askedIds(m), ['input', 'weights'])
    assert.deepEqual((m.payload.parts as { code: unknown }[])[0].code, { file: 'nn.py', match: 'X = np.linspace', until: 'y = np.sin(X)' })
    assert.equal(m.payload.reveal, 'weights')
    assert.equal(S.useArchMap.getState().lastRevealAt, Date.now())
    // A reveal for a part not asked is dropped.
    S.locate(['input'], 'weights')
    assert.equal(lastLocate().payload.reveal, undefined)
  })

  test('an unknown reqId is dropped; "mock" answers the oldest waiting ask', () => {
    startStep('nn1')
    assert.equal(S.accept({ reqId: 'arch:999', parts: [{ id: 'input', line: 5, rect: R(64, 136) }] }), false)
    assert.equal(S.accept({ reqId: 'mock', parts: [{ id: 'input', line: 5, rect: R(64, 136) }] }), false) // nothing waiting
    assert.deepEqual(S.useArchMap.getState().located, {})
    const a = S.locate(['input'])!
    const b = S.locate(['weights'])!
    assert.equal(S.accept({ reqId: 'mock', parts: [{ id: 'input', line: 5, rect: R(64, 136) }] }), true)
    assert.deepEqual(S.pendingAsks().map((p) => p.reqId), [b])
    assert.equal(S.useArchMap.getState().located.input?.line, 5)
    assert.equal(S.useArchMap.getState().connected, true)
    assert.equal(S.accept({ reqId: a, parts: [] }), false) // answered already
  })

  test('the newest ask per part is kept; parts of other steps are ignored', () => {
    startStep('nn1')
    const a = S.locate(['input'])!
    mock.timers.tick(100)
    const b = S.locate(['input'])!
    S.accept({ reqId: b, parts: [{ id: 'input', line: 5, rect: R(64, 140) }, { id: 'update', line: 33, rect: R(64, 640) }] })
    S.accept({ reqId: a, parts: [{ id: 'input', line: 5, rect: R(64, 136) }] }) // the older ask, late: dropped
    const l = S.useArchMap.getState().located
    assert.deepEqual(l.input?.rect, R(64, 140))
    assert.equal(l.update, undefined) // not a part of nn1
    // In order, the later answer replaces the earlier one and the two reads agree (stable).
    const c = S.locate(['input'])!
    mock.timers.tick(1500)
    S.accept({ reqId: c, parts: [{ id: 'input', line: 5, rect: R(64, 142) }] })
    assert.deepEqual(S.useArchMap.getState().located.input?.rect, R(64, 142))
    assert.equal(S.useArchMap.getState().located.input?.stable, true)
  })

  test('only no_editor: not connected, so Firing gets nothing', () => {
    startStep('nn1')
    const a = S.locate(['input', 'weights'])!
    S.accept({ reqId: a, parts: [{ id: 'input', reason: 'no_editor' }, { id: 'weights', reason: 'no_editor' }] })
    const st = S.useArchMap.getState()
    assert.equal(st.connected, false)
    assert.equal(S.firingParts('flyout', { parts: parts('nn1'), connected: st.connected, view: st.view }), undefined)
    assert.equal(S.firingParts('board', { parts: parts('nn1'), connected: st.connected, view: st.view }), undefined)
    assert.equal(S.firingParts('flyout', { parts: [], connected: true, view: 'small' }), undefined)
  })

  test("Firing's props: the flyout dims to the focus; the board labels the slots and lights the shown part", () => {
    const focusLit = ['weights', 'weights:0', 'weights:1', 'weights:2', 'layer:3'] // the weights, the update and the loss
    const small = S.firingParts('flyout', { parts: parts('nn3'), focus: focus('nn3'), connected: true, view: 'small' })!
    assert.deepEqual(small.lit, focusLit)
    assert.equal(small.onPart, S.clickElement)
    assert.equal(small.wide, undefined)
    assert.equal(S.firingParts('flyout', { parts: parts('nn1'), connected: true, view: 'small' })!.lit, undefined) // no focus: all lit
    const board = S.firingParts('board', { parts: parts('nn3'), focus: focus('nn3'), connected: true, view: 'board' })!
    assert.equal(board.wide, true)
    assert.deepEqual(board.labels, { 'layer:0': 'Input x', 'layer:1': 'Hidden layer 1', weights: 'Weights', 'layer:2': 'Hidden layer 2', 'layer:3': 'Output y' })
    assert.deepEqual(board.lit, focusLit)
    assert.equal(board.hot, undefined)
    const loss = S.firingParts('board', { parts: parts('nn3'), focus: focus('nn3'), connected: true, view: 'board', shown: 'loss' })!
    assert.deepEqual(loss.lit, ['layer:3'])
    assert.equal(loss.hot, 'layer:3')
    assert.equal(loss.labels?.['layer:3'], 'Loss') // the shown part's own label on its element
  })

  test('the tour: board, five stops, Next / Back, Done ends it and the board stays', () => {
    startStep('nn1')
    S.startTour()
    let s = S.useArchMap.getState()
    assert.equal(s.view, 'board')
    assert.equal(s.mode, 'tour')
    assert.deepEqual(s.stops, ['input', 'hidden1', 'weights', 'hidden2', 'output'])
    assert.equal(s.i, 0)
    const n0 = s.n
    S.back() // nothing before the first
    assert.equal(S.useArchMap.getState().i, 0)
    S.next()
    S.next()
    s = S.useArchMap.getState()
    assert.equal(s.i, 2)
    assert.equal(s.n, n0 + 2)
    S.back()
    assert.equal(S.useArchMap.getState().i, 1)
    for (let k = 0; k < 3; k++) S.next()
    assert.equal(S.useArchMap.getState().i, 4)
    S.next() // Done
    s = S.useArchMap.getState()
    assert.equal(s.mode, 'off')
    assert.deepEqual(s.stops, [])
    assert.equal(s.view, 'board')
  })

  test('a click: opens the board on that part; during a tour it jumps to its stop', () => {
    startStep('nn2')
    S.clickElement('layer:3')
    let s = S.useArchMap.getState()
    assert.equal(s.view, 'board')
    assert.equal(s.mode, 'one')
    assert.deepEqual(s.stops, ['error'])
    S.startTour()
    S.clickElement('layer:2')
    s = S.useArchMap.getState()
    assert.equal(s.mode, 'tour')
    assert.equal(s.stops[s.i], 'hidden2')
    // A part that is not a tour stop leaves the tour for that part alone.
    S.clickElement('weights:2')
    s = S.useArchMap.getState()
    assert.equal(s.mode, 'one')
    assert.deepEqual(s.stops, ['back-w3'])
    S.clickElement('layer:9') // nothing there
    assert.deepEqual(S.useArchMap.getState().stops, ['back-w3'])
    S.showPart('nope')
    assert.deepEqual(S.useArchMap.getState().stops, ['back-w3'])
  })

  test('closeBoard: back to small, nothing shown', () => {
    startStep('nn1')
    S.startTour()
    S.setBoardRect(R(664, 52, 760, 500))
    S.closeBoard()
    const s = S.useArchMap.getState()
    assert.equal(s.view, 'small')
    assert.equal(s.mode, 'off')
    assert.deepEqual(s.stops, [])
    assert.equal(s.boardRect, undefined)
  })

  test('end() clears everything shown and fades only arch: marks', () => {
    startStep('nn1')
    S.openBoard(R(664, 52, 420, 300))
    assert.deepEqual(S.useArchMap.getState().fromRect, R(664, 52, 420, 300))
    S.startTour()
    S.setBoardRect(R(664, 52, 760, 500))
    S.setHover('layer:1')
    showAnnotate([{ id: 'coach-1', x: 10, y: 10, w: 50, h: 20, why: 'point' }], 6000)
    const key = B.pointPart('input', R(900, 200, 40, 160), 'nn1')
    assert.equal(key, `id:arch:nn1:input:${S.useArchMap.getState().n}`)
    assert.ok(useAnnotate.getState().marks.some((m) => m.key === key))
    assert.ok(usePointing.getState().marks.some((m) => m.key === key))
    S.end()
    const s = S.useArchMap.getState()
    assert.equal(s.mode, 'off')
    assert.deepEqual(s.stops, [])
    assert.equal(s.view, 'small')
    assert.equal(s.fromRect, undefined)
    assert.equal(s.boardRect, undefined)
    assert.equal(s.hover, undefined)
    assert.ok(!useAnnotate.getState().marks.some((m) => m.key === key))
    assert.ok(!usePointing.getState().marks.some((m) => m.key === key))
  })

  test('bon: one mark per stop, a fresh one on Next, none for a re-measure', () => {
    startStep('nn1')
    S.startTour()
    const n = S.useArchMap.getState().n
    const k1 = B.pointPart('input', R(900, 200, 40, 160), 'nn1')
    const born = usePointing.getState().marks.find((m) => m.key === k1)!.born
    mock.timers.tick(50)
    assert.equal(B.pointPart('input', R(901, 201, 40, 160), 'nn1'), k1) // a pixel off: nothing new
    assert.equal(usePointing.getState().marks.find((m) => m.key === k1)!.born, born)
    const m = usePointing.getState().marks.find((x) => x.key === k1)!
    assert.equal(m.label, undefined)
    assert.equal(m.text, undefined)
    S.next()
    const k2 = B.pointPart('hidden1', R(1000, 200, 40, 160), 'nn1')
    assert.equal(k2, `id:arch:nn1:hidden1:${n + 1}`)
    assert.deepEqual(usePointing.getState().marks.map((x) => x.key), [k2])
  })
})

// ---------------------------------------------------------------------------------------------------------------

describe('wire', () => {
  beforeEach(fresh)

  test('the flyout opening on the live network probes every part with code, no reveal; retries while not connected', () => {
    startStep('nn1')
    openFlyout()
    assert.equal(locates().length, 1)
    assert.deepEqual(askedIds(lastLocate()), ['input', 'hidden1', 'weights', 'hidden2', 'output'])
    assert.equal(lastLocate().payload.reveal, undefined)
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'input', reason: 'no_editor' }] })
    // Every 3 s for the first five asks ...
    for (let k = 1; k < T.PROBE_TRIES; k++) mock.timers.tick(T.PROBE_MS)
    assert.equal(locates().length, T.PROBE_TRIES)
    // ... then every 10 s, for as long as the flyout stays open and the step isn't connected (no cap).
    mock.timers.tick(T.PROBE_SLOW_MS - 1)
    assert.equal(locates().length, T.PROBE_TRIES)
    mock.timers.tick(1)
    assert.equal(locates().length, T.PROBE_TRIES + 1)
    for (let k = 0; k < 30; k++) mock.timers.tick(T.PROBE_SLOW_MS)
    assert.equal(locates().length, T.PROBE_TRIES + 31)
    assert.equal(W.timers().probe, true)
    closeFlyout()
    assert.equal(W.timers().probe, false)
    for (let k = 0; k < 3; k++) mock.timers.tick(T.PROBE_SLOW_MS)
    assert.equal(locates().length, T.PROBE_TRIES + 31)
  })

  test('a check.updated for the step on screen probes again (1 s after the last one) while not connected', () => {
    startStep('nn1')
    openFlyout()
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'input', reason: 'not_in_file' }] })
    const n0 = locates().length
    const check = (stepId: string): void => ev('check.updated', { stepId, checkId: 'c1', label: 'Runs', status: 'pass' })
    check('nn1')
    mock.timers.tick(500)
    check('nn1') // the code is still being typed: the quiet starts again
    mock.timers.tick(T.PROBE_CHECK_MS - 1)
    assert.equal(locates().length, n0)
    mock.timers.tick(1)
    assert.equal(locates().length, n0 + 1)
    assert.deepEqual(askedIds(lastLocate()), ['input', 'hidden1', 'weights', 'hidden2', 'output'])
    // Another step's check: nothing.
    check('nn2')
    mock.timers.tick(T.PROBE_CHECK_MS)
    assert.equal(locates().length, n0 + 1)
    // Connected now (the pasted code is on screen): a check no longer probes.
    onScreen(lastLocate().payload.reqId as string)
    assert.equal(S.useArchMap.getState().connected, true)
    check('nn1')
    assert.equal(W.timers().check, false)
    mock.timers.tick(T.PROBE_CHECK_MS)
    assert.equal(locates().length, n0 + 1)
  })

  test('a check.updated with the flyout closed probes nothing (opening it probes)', () => {
    startStep('nn1')
    ev('check.updated', { stepId: 'nn1', checkId: 'c1', label: 'Runs', status: 'pass' })
    mock.timers.tick(T.PROBE_CHECK_MS)
    assert.equal(locates().length, 0)
  })

  test('no probe without parts, without the capability, or on another kind', () => {
    ev('step.started', { stepId: 'plain', index: 0, title: 't', instructions: 'i' })
    openFlyout()
    closeFlyout()
    startStep('nn1')
    hello([])
    openFlyout()
    closeFlyout()
    hello()
    useDiagram.setState({ open: true, diagram: { kind: 'graph', data: {} } as never })
    assert.equal(locates().length, 0)
  })

  test('a connected probe stops the retries', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string)
    assert.equal(S.useArchMap.getState().connected, true)
    mock.timers.tick(T.PROBE_MS * 3)
    assert.equal(locates().length, 1)
  })

  test("the step's first open shows its focus parts found on the board; later opens stay small", () => {
    startStep('nn3')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'weights', 'hidden2', 'output', 'update', 'loss'])
    let s = S.useArchMap.getState()
    assert.equal(s.view, 'board')
    assert.equal(s.mode, 'focus')
    // In focus order; update and loss are not in nn.py yet: stops with no branch (the strip shows the step's lines).
    assert.deepEqual(s.stops, ['weights', 'update', 'loss'])
    assert.equal(s.located.update?.reason, 'not_in_file')
    assert.deepEqual(s.autoShown, ['nn3'])
    closeFlyout()
    s = S.useArchMap.getState()
    assert.equal(s.view, 'small')
    assert.equal(s.mode, 'off')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'weights', 'hidden2', 'output', 'update', 'loss'])
    assert.equal(S.useArchMap.getState().view, 'small')
  })

  test('no focus part on screen yet: the flyout stays small', () => {
    startStep('nn2')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'weights', 'hidden2', 'output', 'error', 'back-w3', 'back-w2', 'grads'])
    const s = S.useArchMap.getState()
    assert.equal(s.connected, true)
    assert.equal(s.view, 'small')
    assert.deepEqual(s.autoShown, [])
  })

  test('a stop asks for its part and prefetches the next; reveal only when the lines are not on screen; then polls', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'hidden2', 'output']) // weights: not_in_file
    sends.length = 0
    S.startTour()
    let m = lastLocate()
    assert.deepEqual(askedIds(m), ['input', 'hidden1'])
    assert.equal(m.payload.reveal, undefined) // input is on screen
    S.next()
    S.next() // weights: no rect, so this ask reveals it
    m = lastLocate()
    assert.deepEqual(askedIds(m), ['weights', 'hidden2'])
    assert.equal(m.payload.reveal, 'weights')
    sends.length = 0
    ev('code.located', { reqId: 'mock', parts: [] }) // answers every ask still waiting, oldest first
    ev('code.located', { reqId: 'mock', parts: [] })
    ev('code.located', { reqId: 'mock', parts: [] })
    mock.timers.tick(T.POLL_MS)
    m = lastLocate()
    assert.deepEqual(askedIds(m), ['weights'])
    assert.equal(m.payload.reveal, undefined)
    // Its ask still waiting: the next tick sends nothing more.
    mock.timers.tick(T.POLL_MS)
    assert.equal(locates().length, 1)
    S.next() // hidden2
    S.next() // output
    assert.equal(W.timers().poll, true)
    S.next() // Done: the stop ends, so does its poll
    assert.equal(W.timers().poll, false)
  })

  test("a stop's part needs a fresh read: the prefetch from the stop before can't land the branch on Next", () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string)
    S.startTour() // input, and hidden1 prefetched
    const first = lastLocate()
    assert.deepEqual(askedIds(first), ['input', 'hidden1'])
    mock.timers.tick(T.POLL_MS)
    onScreen(first.payload.reqId as string, ['input', 'hidden1'])
    assert.equal(S.useArchMap.getState().located.hidden1?.stable, true) // two agreeing reads, while input is shown
    // An ask about hidden1 goes out, then the learner scrolls and presses Next before its answer.
    const old = S.locate(['hidden1'])!
    mock.timers.tick(200)
    S.next()
    let l = S.useArchMap.getState().located.hidden1!
    assert.equal(l.stable, false, 'a new stop starts unsettled')
    assert.deepEqual(l.rect, R(64, 352, 221), 'its rect stays, for the next read to agree with')
    // The answer to the ask sent before the stop started (the old lines) no longer counts for it.
    ev('code.located', { reqId: old, parts: [{ id: 'hidden1', line: 17, rect: R(64, 352, 221) }] })
    assert.equal(S.useArchMap.getState().located.hidden1?.stable, false)
    // The stop's own ask: the lines moved (the scroll), so still not stable; the next read agreeing with it is.
    const own = lastLocate()
    assert.deepEqual(askedIds(own), ['hidden1', 'weights'])
    ev('code.located', { reqId: own.payload.reqId, parts: [{ id: 'hidden1', line: 17, rect: R(64, 172, 221) }] })
    l = S.useArchMap.getState().located.hidden1!
    assert.equal(l.stable, false)
    assert.deepEqual(l.prev, R(64, 352, 221))
    mock.timers.tick(T.POLL_MS)
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'hidden1', line: 17, rect: R(64, 172, 221) }] })
    assert.equal(S.useArchMap.getState().located.hidden1?.stable, true)
    // Unmoved lines: one fresh read that agrees is enough (Back to input).
    S.back()
    assert.equal(S.useArchMap.getState().located.input?.stable, false)
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'input', line: 5, endLine: 6, rect: R(64, 136, 365, 36) }] })
    assert.equal(S.useArchMap.getState().located.input?.stable, true)
  })

  test('the stop poll: every 1.5 s for 20 s, then every 5 s, none after 2 min; not in the file: 20 s; a click starts it again', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'hidden2', 'output']) // weights: not_in_file
    S.showPart('hidden1')
    const t0 = Date.now()
    const asked: number[] = []
    // The stop's own first ask (and the probe) went out at t0, unanswered: only the polls after it are counted.
    const seen = new Set<unknown>(locates().map((m) => m.payload.reqId))
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'hidden1', line: 17, rect: R(64, 352, 221) }] })
    // Every ask is answered at once, so none is ever still waiting.
    for (let t = 0; t < 130_000; t += 250) {
      mock.timers.tick(250)
      for (const m of locates()) {
        if (seen.has(m.payload.reqId)) continue
        seen.add(m.payload.reqId)
        if (askedIds(m).join() === 'hidden1') asked.push(Date.now() - t0)
        ev('code.located', { reqId: m.payload.reqId, parts: askedIds(m).map((id) => ({ id, line: 17, rect: R(64, 352, 221) })) })
      }
    }
    const fast = asked.filter((t) => t < T.POLL_FAST_FOR_MS)
    const slow = asked.filter((t) => t >= T.POLL_FAST_FOR_MS)
    assert.deepEqual(fast, Array.from({ length: fast.length }, (_, k) => (k + 1) * T.POLL_MS))
    assert.ok(slow.length >= 15 && slow.length <= 22, `about every 5 s up to 2 min: ${slow.length}`)
    for (let k = 1; k < slow.length; k++) assert.equal(slow[k] - slow[k - 1], T.POLL_SLOW_MS)
    assert.ok(slow[slow.length - 1] <= T.POLL_STOP_MS + T.POLL_SLOW_MS)
    assert.equal(W.timers().poll, false, 'no more after 2 min')
    // A click on the part: a new stop, polling again.
    S.clickElement('layer:1')
    assert.equal(W.timers().poll, true)
    // A part not in the file: only its first 20 s.
    sends.length = 0
    S.showPart('weights')
    ev('code.located', { reqId: lastLocate().payload.reqId, parts: [{ id: 'weights', reason: 'not_in_file' }] })
    for (let t = 0; t < T.POLL_FAST_FOR_MS + 2 * T.POLL_MS; t += T.POLL_MS) {
      mock.timers.tick(T.POLL_MS)
      const m = lastLocate()
      if (!seen.has(m.payload.reqId)) {
        seen.add(m.payload.reqId)
        ev('code.located', { reqId: m.payload.reqId, parts: [{ id: 'weights', reason: 'not_in_file' }] })
      }
    }
    assert.equal(W.timers().poll, false)
    const n = locates().length
    for (let k = 0; k < 4; k++) mock.timers.tick(T.POLL_SLOW_MS)
    assert.equal(locates().length, n)
  })

  test('two agreeing reads after the reveal make the shown part stable', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string, ['input', 'hidden1', 'hidden2', 'output'])
    S.showPart('weights')
    const reveal = lastLocate()
    assert.equal(reveal.payload.reveal, 'weights')
    mock.timers.tick(400)
    ev('code.located', { reqId: reveal.payload.reqId, parts: [{ id: 'weights', line: 9, endLine: 14, rect: R(64, 208, 243, 108) }] })
    assert.equal(S.useArchMap.getState().located.weights?.stable, false)
    mock.timers.tick(T.POLL_MS - 400)
    const poll = lastLocate()
    assert.notEqual(poll.payload.reqId, reveal.payload.reqId)
    ev('code.located', { reqId: poll.payload.reqId, parts: [{ id: 'weights', line: 9, endLine: 14, rect: R(65, 209, 243, 108) }] })
    assert.equal(S.useArchMap.getState().located.weights?.stable, true)
  })

  test('everything ends on close, another kind, step.passed, dismiss, and a new step forgets what was located', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string)
    const shown = (): boolean => S.useArchMap.getState().mode !== 'off' || S.useArchMap.getState().view === 'board'
    S.startTour()
    closeFlyout()
    assert.equal(shown(), false)
    openFlyout()
    S.startTour()
    useDiagram.setState({ diagram: { kind: 'graph', data: {} } as never })
    assert.equal(shown(), false)
    openFlyout()
    S.startTour()
    ev('step.passed', { stepId: 'nn1' })
    assert.equal(shown(), false)
    S.startTour()
    emitUi('dismiss')
    assert.equal(shown(), false)
    assert.equal(S.useArchMap.getState().connected, true)
    // A replay of the step on screen keeps what was located; a new step does not.
    ev('step.started', { stepId: 'nn1', index: 0, title: 'nn1', instructions: 'i', replay: true, diagramParts: parts('nn1') })
    assert.equal(S.useArchMap.getState().connected, true)
    startStep('nn2')
    assert.equal(S.useArchMap.getState().connected, false)
    assert.deepEqual(S.useArchMap.getState().located, {})
  })
})

// ---------------------------------------------------------------------------------------------------------------

describe('keys', () => {
  beforeEach(fresh)

  test('the board holds Escape in main while open; a press ends it and closes the diagram', async () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string)
    S.startTour()
    assert.deepEqual(invokes.filter((x) => x.channel === 'arch-map:esc').map((x) => x.args), [[true]])
    features.get('arch-map:esc')?.forEach((cb) => cb())
    assert.equal(S.useArchMap.getState().view, 'small')
    assert.equal(S.useArchMap.getState().mode, 'off')
    assert.equal(useDiagram.getState().open, false)
    assert.deepEqual(invokes.filter((x) => x.channel === 'arch-map:esc').map((x) => x.args), [[true], [false]])
  })

  test('the overlay asks main to let go once when it loads (a reload while the board was open)', () => {
    assert.deepEqual(startAsks, [[false]])
  })

  test('main let go on its own (cap, lesson end): the next change while the board is open asks again', () => {
    startStep('nn1')
    openFlyout()
    onScreen(lastLocate().payload.reqId as string)
    S.startTour()
    const asks = (): unknown[][] => invokes.filter((x) => x.channel === 'arch-map:esc').map((x) => x.args)
    assert.deepEqual(asks(), [[true]])
    S.next() // still open: nothing new asked
    assert.deepEqual(asks(), [[true]])
    features.get('arch-map:esc-released')?.forEach((cb) => cb())
    assert.equal(S.useArchMap.getState().view, 'board', 'the board stays')
    S.next()
    assert.deepEqual(asks(), [[true], [true]])
    S.end()
    assert.deepEqual(asks(), [[true], [true], [false]])
  })
})

// ---------------------------------------------------------------------------------------------------------------

describe('main: global Escape', () => {
  const electron = require('electron') as typeof import('../test/fakes/electron')
  const feature = (require('../src/main/features/arch-map') as typeof import('../src/main/features/arch-map')).default

  function setup(registerOk = true) {
    const handlers = new Map<string, (...a: unknown[]) => unknown>()
    const broadcasts: [string, unknown][] = []
    const engine: ((e: { type: string }) => void)[] = []
    const app: Record<string, (() => void)[]> = {}
    let press: (() => void) | undefined
    const gs = electron.globalShortcut as unknown as { register: (acc: string, fn: () => void) => boolean }
    gs.register = (acc: string, fn: () => void) => {
      if (!registerOk) return false
      electron.shortcuts.add(acc)
      press = fn
      return true
    }
    const ctx = {
      app: { on: (ev: string, fn: () => void) => void (app[ev] ??= []).push(fn) },
      engine: { onEvent: (fn: (e: { type: string }) => void) => void engine.push(fn) },
      handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn),
      broadcast: (c: string, p?: unknown) => void broadcasts.push([c, p])
    }
    feature.setup(ctx as never)
    const esc = (on: boolean): unknown => handlers.get('arch-map:esc')!(on)
    return { esc, broadcasts, engine, app, press: () => press?.() }
  }
  const bound = (): boolean => electron.shortcuts.has('Escape')

  test('bound only while asked; a press broadcasts and lets go', () => {
    electron.shortcuts.clear()
    const h = setup()
    assert.equal(bound(), false)
    assert.equal(h.esc(true), true)
    assert.equal(bound(), true)
    h.press()
    assert.deepEqual(h.broadcasts, [['arch-map:esc', undefined]])
    assert.equal(bound(), false)
    assert.equal(h.esc(true), true)
    assert.equal(h.esc(false), false)
    assert.equal(bound(), false)
  })

  test('let go after 10 minutes, on lesson.ended and on will-quit; the first two tell the renderer', () => {
    electron.shortcuts.clear()
    const h = setup()
    const released = (): number => h.broadcasts.filter(([c]) => c === 'arch-map:esc-released').length
    h.esc(true)
    mock.timers.tick(10 * 60 * 1000 - 1)
    assert.equal(bound(), true)
    mock.timers.tick(1)
    assert.equal(bound(), false)
    assert.equal(released(), 1)
    h.esc(true)
    h.engine.forEach((fn) => fn({ type: 'step.started' }))
    assert.equal(bound(), true)
    h.engine.forEach((fn) => fn({ type: 'lesson.ended' }))
    assert.equal(bound(), false)
    assert.equal(released(), 2)
    // Nothing held: a lesson end says nothing.
    h.engine.forEach((fn) => fn({ type: 'lesson.ended' }))
    assert.equal(released(), 2)
    h.esc(true)
    h.app['will-quit'].forEach((fn) => fn())
    assert.equal(bound(), false)
    // A press, or the renderer's own false, is not "on its own".
    h.esc(true)
    h.press()
    h.esc(true)
    h.esc(false)
    assert.equal(released(), 2)
  })

  test('a taken Escape only logs', () => {
    electron.shortcuts.clear()
    const warn = mock.method(console, 'warn', () => undefined)
    const h = setup(false)
    assert.equal(h.esc(true), false)
    assert.equal(bound(), false)
    assert.ok(warn.mock.calls.some((c) => String(c.arguments[0]).includes('Escape is taken')))
    warn.mock.restore()
  })
})

/**
 * Talk to bon on the dashboard and the ⌃⌥ hold (Nov 29), offline:
 *
 *   pure      the button (press and hold, click to start and click to send, stop), where a hold shows (faceFor), the
 *             "Home in front" beat, the dashboard's ask ids
 *   routing   no lesson and Home in front: the overlay sends bon-home-<hold id> and shows nothing itself; in a lesson the
 *             right-side panel keeps it, Home in front or not
 *   the row   (home.ts) listening with the words and levels, Thinking, the answer under it, Simpler / More from Home,
 *             an answer that is not this row's is ignored, nothing heard, not connected, off = nothing
 *   bon       the ⌃⌥ keys going down never bring bon over (every ⌃⌥ shortcut starts that way); a hold whose face is
 *             the dashboard leaves the overlay's bon at home
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/voiceAskHome.test.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'voice-ask-home-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

type Sent = { type: string; payload: Record<string, unknown> }
const sent: Sent[] = []
const invoked: Array<[string, unknown]> = []
const data: Record<string, string> = {}
const storage = { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => void (data[k] = String(v)), removeItem: (k: string) => void delete data[k] }
let optIn = false
let focused = true
const winListeners: Record<string, Array<() => void>> = {}
const features: Record<string, Array<(p: unknown) => void>> = {}
const signals: Record<string, Array<(p: unknown) => void>> = {}
const fire = (t: string): void => (winListeners[t] ?? []).forEach((fn) => fn())
const g = globalThis as unknown as Record<string, unknown>
g.localStorage = storage
g.window = {
  tut: {
    platform: { os: 'mac', keys: { ptt: '⌃⌥' }, pillTop: 0 },
    onEvent: () => () => {},
    onStatus: () => () => {},
    on: (ch: string, cb: (p: unknown) => void) => {
      ;(signals[ch] ??= []).push(cb)
      return () => {}
    },
    onFeature: (ch: string, cb: (p: unknown) => void) => {
      ;(features[ch] ??= []).push(cb)
      return () => {}
    },
    emit: () => {},
    ready: () => {},
    send: (m: Sent) => void sent.push(m),
    invoke: (channel: string, arg?: unknown): Promise<unknown> => {
      invoked.push([channel, arg])
      if (channel === 'ptt:voice-ask') return Promise.resolve((optIn = arg === true))
      if (channel === 'ptt:voice-ask-get') return Promise.resolve(optIn)
      return Promise.resolve(null)
    }
  },
  localStorage: storage,
  location: { search: '' },
  devicePixelRatio: 2,
  innerWidth: 1440,
  innerHeight: 900,
  addEventListener: (t: string, fn: () => void) => void (winListeners[t] ??= []).push(fn),
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
}
g.document = {
  documentElement: { dataset: { route: 'overlay' } },
  getElementById: () => ({}),
  createElement: () => ({}),
  head: { prepend: () => undefined },
  addEventListener: () => {},
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => focused,
  activeElement: null,
  querySelector: () => null
}
g.location = { search: '', hash: '', pathname: '/' }

const B = require('../src/renderer/src/features/voice-ask/bubbleState') as typeof import('../src/renderer/src/features/voice-ask/bubbleState')
const V = require('../src/renderer/src/features/voice-ask/store') as typeof import('../src/renderer/src/features/voice-ask/store')
const H = require('../src/renderer/src/features/voice-ask/home') as typeof import('../src/renderer/src/features/voice-ask/home')
const P = require('../src/renderer/src/features/ptt/store') as typeof import('../src/renderer/src/features/ptt/store')
const bus = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const lesson = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
require('../src/renderer/src/features/buddy/wire')
const { useTalk, sendHome } = require('../src/renderer/src/features/buddy/talk') as typeof import('../src/renderer/src/features/buddy/talk')
const { PTT_REST } = require('../src/common/pttState') as typeof import('../src/common/pttState')
const { createElement } = require('react') as typeof import('react')
const { renderToStaticMarkup } = require('react-dom/server') as typeof import('react-dom/server')
const { DashboardBon } = require('../src/renderer/src/features/voice-ask/Dashboard') as typeof import('../src/renderer/src/features/voice-ask/Dashboard')
type PttState = import('../src/common/pttState').PttState

const msg = (type: string, payload: unknown): void => bus.dispatch({ type, payload } as never)
const asks = (): Sent[] => sent.filter((m) => m.type === 'bon.ask')
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const st = (patch: Partial<PttState>): PttState => ({ ...PTT_REST, available: true, perms: { mic: 'granted', input: 'granted' }, ...patch })
let holdN = 0
function hold(words: string[], final?: string): string {
  const id = `k${++holdN}`
  P.receive(st({ phase: 'arming', id }))
  P.receive(st({ phase: 'listening', id }))
  for (const w of words) P.receive(st({ phase: 'listening', id, text: w }))
  P.receive(st({ phase: 'sending', id, text: words[words.length - 1] ?? '', released: true }))
  P.receive(st({ phase: 'idle' }))
  if (final !== undefined) P.finalFromHelper({ id, text: final })
  return id
}
function inLesson(on: boolean): void {
  lesson.useLesson.setState({
    connected: true,
    lesson: on ? ({ id: 'l1', title: 'Neural nets', sources: [] } as never) : undefined,
    stepId: on ? 's2' : undefined,
    hello: { version: 't', contract: '2026-11-20', capabilities: ['bon.ask'] } as never
  })
}
let unmount: (() => void) | undefined

beforeEach(async () => {
  unmount?.()
  unmount = undefined
  if (!P.usePtt.getState().voiceAsk) {
    V.setOn(true)
    await flush()
  }
  V.resetVoiceAsk()
  H.resetHome()
  P.usePtt.setState({ ptt: st({}), owned: false, card: undefined })
  sendHome()
  focused = true
  sent.length = 0
  invoked.length = 0
  inLesson(false)
})

// ------------------------------------------------------------------------------------------------- pure

describe('pure', () => {
  test('the button: press and hold sends on release; a click keeps listening until the next click; stop sends', () => {
    let r = B.talkButton(B.TALK_IDLE, 'down', 1000)
    assert.equal(r.send, 'down')
    r = B.talkButton(r.s, 'up', 1000 + B.CLICK_MS + 50)
    assert.equal(r.send, 'up', 'a long press: release sends')
    assert.equal(r.s.mode, 'idle')
    r = B.talkButton(B.TALK_IDLE, 'down', 2000)
    r = B.talkButton(r.s, 'up', 2100)
    assert.equal(r.send, undefined, 'a click: still listening')
    assert.equal(r.s.mode, 'clicked')
    r = B.talkButton(r.s, 'down', 5000)
    assert.equal(r.send, 'up', 'the second click sends')
    assert.equal(B.talkButton({ mode: 'clicked', at: 1 }, 'stop', 9).send, 'cancel', 'Esc / blur / pointer cancel: nothing is asked')
    assert.equal(B.talkButton({ mode: 'pressing', at: 1 }, 'stop', 9).send, 'cancel')
    assert.equal(B.talkButton(B.TALK_IDLE, 'stop', 9).send, undefined)
    assert.equal(B.talkButton(B.TALK_IDLE, 'up', 9).send, undefined)
  })
  test('where a hold shows: the dashboard only with no lesson and Home in front', () => {
    assert.equal(B.faceFor(false, true), 'home')
    assert.equal(B.faceFor(true, true), 'overlay')
    assert.equal(B.faceFor(false, false), 'overlay')
  })
  test('Home in front: a fresh beat only', () => {
    data[B.HOME_KEY] = String(10_000)
    assert.equal(B.homeInFront(10_000 + B.HOME_FRESH_MS - 1), true)
    assert.equal(B.homeInFront(10_000 + B.HOME_FRESH_MS + 1), false)
    delete data[B.HOME_KEY]
    assert.equal(B.homeInFront(), false)
    assert.equal(B.isHomeAsk('bon-home-k1'), true)
    assert.equal(B.isHomeAsk('bon-1'), false)
  })
})

// ------------------------------------------------------------------------------------------------- the hold's face and route

describe('routing', () => {
  test('no lesson, Home in front: the overlay sends bon-home-<hold>, shows nothing itself, and its bon stays home', async () => {
    unmount = H.mountHome()
    assert.ok(B.homeInFront(), 'the row beats while mounted and focused')
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id, text: 'Bon, what is a tensor' }))
    await flush()
    await flush()
    assert.equal(B.useVoiceBubble.getState().phase, 'idle', 'not the overlay bubble')
    assert.equal(useTalk.getState().summoned, false, 'the overlay bon stays home')
    assert.equal(H.useHomeTalk.getState().phase, 'listening')
    assert.equal(H.useHomeTalk.getState().words, 'What is a tensor')
    P.receiveLevel({ id, v: 0.7 })
    assert.equal(H.useHomeTalk.getState().levels[B.LEVELS - 1], 0.7)
    P.receive(st({ phase: 'sending', id, text: 'Bon, what is a tensor?', released: true }))
    assert.equal(H.useHomeTalk.getState().phase, 'thinking')
    P.receive(st({ phase: 'idle' }))
    P.finalFromHelper({ id, text: 'Bon, what is a tensor?' })
    assert.equal(asks().length, 1)
    assert.deepEqual(asks()[0].payload, { askId: `bon-home-${id}`, question: 'What is a tensor?', style: 'plain', source: 'voice' })
    assert.equal(V.useVoiceAsk.getState().ask, undefined, 'the right-side panel is not involved')
    // the answer lands in the row
    msg('bon.answer', { askId: `bon-home-${id}`, pending: true, question: 'What is a tensor?' })
    assert.equal(H.useHomeTalk.getState().answer?.shown, false, 'the bubble says Thinking; the answer block waits')
    msg('bon.answer', { askId: `bon-home-${id}`, question: 'What is a tensor?', title: 'What a tensor is', lines: ['A grid of numbers.', 'Any number of axes.'] })
    const a = H.useHomeTalk.getState().answer
    assert.ok(a?.shown && !a.pending)
    assert.deepEqual(a.lines, ['A grid of numbers.', 'Any number of axes.'])
    assert.equal(H.useHomeTalk.getState().phase, 'idle')
    // Simpler, asked from Home
    H.againHome('simpler')
    const f = asks()[1].payload
    assert.equal(f.style, 'simpler')
    assert.ok(String(f.askId).startsWith('bon-home-w'))
    msg('bon.answer', { askId: f.askId, pending: true, question: 'What is a tensor?' })
    assert.ok(H.useHomeTalk.getState().answer?.shown, 'a follow-up keeps the answer up (dimmed)')
    msg('bon.answer', { askId: f.askId, question: 'What is a tensor?', title: 'What a tensor is', lines: ['A box of numbers.'] })
    assert.deepEqual(H.useHomeTalk.getState().answer?.lines, ['A box of numbers.'])
  })

  test('an answer that is not this row\'s (another id) is ignored', () => {
    unmount = H.mountHome()
    msg('bon.answer', { askId: 'bon-home-somebody-else', pending: true, question: 'x' })
    msg('bon.answer', { askId: 'bon-home-somebody-else', question: 'x', title: 'T', lines: ['y'] })
    assert.equal(H.useHomeTalk.getState().answer, undefined)
  })

  test('in a lesson the right-side panel keeps it, even with Home in front', () => {
    unmount = H.mountHome()
    inLesson(true)
    hold(['why 255'], 'why 255')
    assert.equal(asks().length, 1)
    assert.ok(!String(asks()[0].payload.askId).startsWith('bon-home-'))
    assert.equal(H.useHomeTalk.getState().phase, 'idle')
    assert.equal(B.useVoiceBubble.getState().phase, 'thinking', 'beside bon in the overlay')
  })

  test('Home not in front (another window has focus): the overlay, as before', () => {
    unmount = H.mountHome()
    focused = false
    delete data[B.HOME_KEY]
    hold(['teach me pandas'], 'teach me pandas')
    assert.equal(asks().length, 0, 'no lesson, nothing highlighted: the launcher, as before')
    assert.equal(H.useHomeTalk.getState().phase, 'idle')
  })

  test('nothing heard, or no engine link: the row says so; nothing is sent', () => {
    unmount = H.mountHome()
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id }))
    P.receive(st({ phase: 'idle', lastCancel: 'empty' }))
    assert.equal(H.useHomeTalk.getState().error, 'empty')
    H.resetHome()
    lesson.useLesson.setState({ connected: false })
    hold(['why'], 'why')
    assert.equal(H.useHomeTalk.getState().error, 'offline')
    assert.equal(asks().length, 0)
  })

  test('the button: a hold with no keys through main (ptt:talk), and only with Talk to bon on', async () => {
    unmount = H.mountHome()
    H.talk('down', 1000)
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:talk'), [['ptt:talk', true]])
    H.talk('up', 1100) // a click: keeps listening
    assert.equal(invoked.filter(([c]) => c === 'ptt:talk').length, 1)
    H.talk('down', 3000) // the second click sends
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:talk').pop(), ['ptt:talk', false])
    V.setOn(false)
    await flush()
    invoked.length = 0
    H.talk('down', 5000)
    assert.equal(invoked.filter(([c]) => c === 'ptt:talk').length, 0)
    V.setOn(true)
    await flush()
  })
})

// ------------------------------------------------------------------------------------------------- bon and the ⌃⌥ keys

describe('bon and the ⌃⌥ keys', () => {
  test('the keys going down (every ⌃⌥ shortcut starts that way) never bring bon over; the mic opening does', async () => {
    await flush()
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    await flush()
    assert.equal(useTalk.getState().summoned, false)
    P.receive(st({ phase: 'idle', lastCancel: 'keypress' })) // ⌃⌥E: a shortcut, nothing else
    assert.equal(useTalk.getState().summoned, false)
    assert.equal(B.useVoiceBubble.getState().phase, 'idle')
    const id2 = `k${++holdN}`
    P.receive(st({ phase: 'arming', id: id2 }))
    P.receive(st({ phase: 'listening', id: id2 }))
    assert.equal(useTalk.getState().summoned, true)
    assert.equal(useTalk.getState().activity, 'listening')
  })
})

// ------------------------------------------------------------------------------------------------- review fixes (Nov 29)

describe('cancels, releases and off', () => {
  test("one of the app's ⌃⌥ shortcuts fires during a hold: the hold is cancelled (the key tap may never see a hot key)", () => {
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    invoked.length = 0
    bus.emitUi('shortcut', 'explain')
    assert.ok(invoked.some(([c]) => c === 'ptt:cancel'))
    P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
    invoked.length = 0
    bus.emitUi('shortcut', 'explain')
    assert.ok(!invoked.some(([c]) => c === 'ptt:cancel'), 'no hold, nothing to cancel')
  })

  test('released already (sending): a lesson control click or ⌃⌥M never throws the question away', () => {
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id }))
    P.receive(st({ phase: 'sending', id, text: 'why', released: true }))
    invoked.length = 0
    bus.emitUi('shortcut', 'hint')
    assert.ok(!invoked.some(([c]) => c === 'ptt:cancel'))
    P.receive(st({ phase: 'idle' }))
  })

  test("⌃⌥Q's first press (the island's quit confirm) cancels a hold too", () => {
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    invoked.length = 0
    for (const cb of features['ptt:quit:confirm'] ?? features['quit:confirm'] ?? []) cb({ ms: 2000 })
    assert.ok(invoked.some(([c]) => c === 'ptt:cancel'))
    P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
  })

  test('the launcher opening during a hold cancels it; the launcher push to talk itself opens after a hold does not', () => {
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    invoked.length = 0
    for (const cb of signals['launcher:open'] ?? []) cb(undefined)
    assert.ok(invoked.some(([c]) => c === 'ptt:cancel'))
    P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
    invoked.length = 0
    for (const cb of signals['launcher:open'] ?? []) cb(undefined) // the prefill flow: the hold is already at rest
    assert.ok(!invoked.some(([c]) => c === 'ptt:cancel'))
  })

  test('an earlier answer landing during a new hold never takes that hold\'s face away (Q1 answers while Q2 is asked)', () => {
    unmount = H.mountHome()
    const q1 = `k${++holdN}`
    P.receive(st({ phase: 'arming', id: q1 }))
    P.receive(st({ phase: 'listening', id: q1, text: 'what is a tensor' }))
    P.receive(st({ phase: 'sending', id: q1, text: 'what is a tensor', released: true }))
    P.receive(st({ phase: 'idle' }))
    msg('bon.answer', { askId: `bon-home-${q1}`, pending: true, question: 'what is a tensor' })
    const q2 = `k${++holdN}`
    P.receive(st({ phase: 'arming', id: q2 }))
    P.receive(st({ phase: 'listening', id: q2, text: 'and a scalar' }))
    msg('bon.answer', { askId: `bon-home-${q1}`, question: 'what is a tensor', title: 'T', lines: ['a grid'] })
    assert.equal(H.useHomeTalk.getState().phase, 'listening', 'Q2 keeps its face')
    P.receive(st({ phase: 'sending', id: q2, text: 'and a scalar', released: true }))
    assert.equal(H.useHomeTalk.getState().phase, 'thinking')
    P.receive(st({ phase: 'idle' }))
    msg('bon.answer', { askId: `bon-home-${q2}`, pending: true, question: 'and a scalar' })
    msg('bon.answer', { askId: `bon-home-${q2}`, question: 'and a scalar', title: 'T2', lines: ['one number'] })
    assert.deepEqual(H.useHomeTalk.getState().answer?.lines, ['one number'])
  })

  test('a hold the row did not take when its mic opened is never taken over later (Home comes to the front mid-hold)', () => {
    unmount = H.mountHome()
    focused = false
    delete data[B.HOME_KEY]
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id, text: 'why' }))
    assert.equal(H.useHomeTalk.getState().phase, 'idle')
    focused = true
    data[B.HOME_KEY] = String(Date.now())
    P.receive(st({ phase: 'listening', id, text: 'why does it' }))
    assert.equal(H.useHomeTalk.getState().phase, 'idle', 'still the overlay\'s')
    P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
  })

  test('Esc, a cancelled pointer or the window going away: the button cancels, then lets the helper go; nothing is asked', async () => {
    unmount = H.mountHome()
    H.talk('down', 1000)
    H.talk('up', 1100) // clicked: listening
    invoked.length = 0
    H.talk('stop', 2000)
    await flush()
    await flush()
    assert.deepEqual(invoked.map(([c, a]) => [c, a]), [['ptt:cancel', undefined], ['ptt:talk', false]])
    assert.equal(H.useHomeTalk.getState().button.mode, 'idle')
    H.talk('down', 3000)
    invoked.length = 0
    fire('blur')
    await flush()
    await flush()
    assert.deepEqual(invoked.map(([c]) => c), ['ptt:cancel', 'ptt:talk'])
    assert.equal(asks().length, 0)
  })

  test('a hold that ends any other way (the 60 s cap, the mic off) lets the button go and tells the helper', () => {
    unmount = H.mountHome()
    H.talk('down', 1000)
    H.talk('up', 1100)
    const id = `k${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id }))
    invoked.length = 0
    P.receive(st({ phase: 'idle', lastCancel: 'timeout' }))
    assert.equal(H.useHomeTalk.getState().button.mode, 'idle')
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:talk'), [['ptt:talk', false]])
    H.talk('down', 5000)
    invoked.length = 0
    P.receive(st({ phase: 'arming', id: `k${++holdN}` }))
    P.receive(st({ phase: 'error', code: 'mic_denied', perms: { mic: 'denied', input: 'granted' } }))
    assert.equal(H.useHomeTalk.getState().button.mode, 'idle', 'not stuck on Send')
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:talk'), [['ptt:talk', false]])
    P.closeCard()
  })

  test("a window without the row never touches the 'Home in front' key (the launcher's blur, the overlay's focus)", () => {
    data[B.HOME_KEY] = String(Date.now()) // the home window's beat
    fire('blur')
    fire('focus')
    fire('pagehide')
    assert.ok(data[B.HOME_KEY], 'left alone')
  })

  test('off: the dashboard renders nothing and nothing beats', async () => {
    V.setOn(false)
    await flush()
    assert.equal(renderToStaticMarkup(createElement(DashboardBon)), '')
    delete data[B.HOME_KEY]
    fire('focus')
    assert.equal(data[B.HOME_KEY], undefined)
    unmount = H.mountHome() // even a mounted row writes nothing while Talk to bon is off
    fire('focus')
    assert.equal(data[B.HOME_KEY], undefined)
    V.setOn(true)
    await flush()
  })
})


/**
 * features/voice-ask ("Talk to bon", Nov 28), offline:
 *
 *   bubble     the pure rules: the waveform (levels, bar heights), each state's line (idle, listening with live words,
 *              thinking, answered, error: nothing heard / no mic / failed / cap / offline), "bon," dropped, the route
 *   store      off by default: nothing runs (no claim, no levels, no keys, a hold routes exactly as before); on: the one
 *              first-use prompt, the bubble follows the hold (words, levels, Thinking), the words go to bon (bon.ask, the
 *              highlight's selId when one is held), the answer lands in the right-side panel, Simpler / More, errors, a
 *              stale answer, the shared panel slot, Esc (thinking, panel open, in a field), turning it off mid-ask
 *   main       the opt-in gate, the level lines, the config line (pttProtocol.ts); the speech-to-text seam (stt.ts)
 * No model is called and no audio is touched: the app only sends commands, the "helper" is a fake state.
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/voiceAsk.test.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'voice-ask-'))
writeFileSync(join(dir, 'scenarios.mjs'), 'export const scenarios = {}')
const SCENARIOS = pathToFileURL(join(dir, 'scenarios.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier)) return { url: SCENARIOS, shortCircuit: true }
    if (/\.css$/.test(specifier)) return { url: 'data:text/javascript,export default {}', shortCircuit: true }
    return next(specifier, context)
  }
})

type Sent = { type: string; payload: Record<string, unknown> }
const sent: Sent[] = []
const invoked: Array<[string, unknown]> = []
const keyListeners = new Set<(e: unknown) => void>()
const store = new Map<string, string>()
let optIn = false
const g = globalThis as Record<string, unknown>
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k)
}
g.window = {
  tut: {
    platform: { os: 'mac', keys: {}, pillTop: 0 },
    onEvent: () => () => {},
    onStatus: () => () => {},
    on: () => () => {},
    emit: () => {},
    ready: () => {},
    send: (m: Sent) => void sent.push(m),
    invoke: (channel: string, arg?: unknown): Promise<unknown> => {
      invoked.push([channel, arg])
      if (channel === 'ptt:voice-ask') {
        optIn = arg === true
        return Promise.resolve(optIn)
      }
      if (channel === 'ptt:voice-ask-get') return Promise.resolve(optIn)
      if (channel === 'ptt:prefill') return Promise.resolve(true)
      return Promise.resolve(null)
    },
    onFeature: () => () => {}
  },
  addEventListener: (t: string, fn: (e: unknown) => void) => void (t === 'keydown' && keyListeners.add(fn)),
  removeEventListener: (t: string, fn: (e: unknown) => void) => void (t === 'keydown' && keyListeners.delete(fn)),
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
}
g.document = {
  hasFocus: () => true,
  documentElement: { dataset: { route: 'overlay' } },
  activeElement: null as unknown,
  querySelector: () => null,
  getElementById: () => ({}),
  createElement: () => ({}),
  head: { prepend: () => undefined },
  addEventListener: () => {},
  hidden: false
}
g.location = { hash: '', search: '', pathname: '/' }

const B = require('../src/renderer/src/features/voice-ask/bubbleState') as typeof import('../src/renderer/src/features/voice-ask/bubbleState')
const V = require('../src/renderer/src/features/voice-ask/store') as typeof import('../src/renderer/src/features/voice-ask/store')
const P = require('../src/renderer/src/features/ptt/store') as typeof import('../src/renderer/src/features/ptt/store')
const X = require('../src/renderer/src/features/explain-select/store') as typeof import('../src/renderer/src/features/explain-select/store')
const slot = require('../src/renderer/src/features/explain-select/slot') as typeof import('../src/renderer/src/features/explain-select/slot')
const bus = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const lesson = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const proto = require('../src/main/pttProtocol') as typeof import('../src/main/pttProtocol')
const stt = require('../src/main/stt') as typeof import('../src/main/stt')
const { PTT_REST } = require('../src/common/pttState') as typeof import('../src/common/pttState')
type PttState = import('../src/common/pttState').PttState

const msg = (type: string, payload: unknown): void => bus.dispatch({ type, payload } as never)
const of = (type: string): Sent[] => sent.filter((m) => m.type === type)
const asks = (): Sent[] => of('bon.ask')
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const bubble = (): import('../src/renderer/src/features/voice-ask/bubbleState').BubbleState => B.useVoiceBubble.getState()
const answer = (): import('../src/renderer/src/features/voice-ask/store').VoiceAsk | undefined => V.useVoiceAsk.getState().ask

const PERMS = { mic: 'granted' as const, input: 'granted' as const, assets: 'installed' as const }
const st = (patch: Partial<PttState>): PttState => ({ ...PTT_REST, available: true, perms: PERMS, ...patch })
let holdN = 0
/** One hold through push to talk's real store: down, listening with words, up, then the final. */
function hold(words: string[], final?: string): string {
  const id = `h${++holdN}`
  P.receive(st({ phase: 'arming', id }))
  P.receive(st({ phase: 'listening', id }))
  for (const w of words) P.receive(st({ phase: 'listening', id, text: w }))
  P.receive(st({ phase: 'sending', id, text: words[words.length - 1] ?? '', released: true }))
  P.receive(st({ phase: 'idle', id: undefined, text: '' }))
  if (final !== undefined) P.finalFromHelper({ id, text: final })
  return id
}

function inLesson(on = true): void {
  lesson.useLesson.setState({
    connected: true,
    lesson: on ? ({ id: 'l1', title: 'Neural nets', sources: [] } as never) : undefined,
    stepId: on ? 's2' : undefined,
    hello: { version: 't', contract: '2026-11-20', capabilities: ['bon.ask', 'selection.watch', 'selection.explain'] } as never
  })
}

async function turnOn(): Promise<void> {
  V.setOn(true)
  await flush()
}
async function turnOff(): Promise<void> {
  V.setOn(false)
  await flush()
}

beforeEach(async () => {
  if (P.usePtt.getState().voiceAsk) await turnOff()
  V.resetVoiceAsk()
  X.resetExplainSelect()
  X.setOn(false)
  P.usePtt.setState({ ptt: st({}), owned: false, card: undefined })
  sent.length = 0
  invoked.length = 0
  inLesson(true)
})

// ------------------------------------------------------------------------------------------------- bubble (pure)

describe('bubble: the pure rules', () => {
  test('levels: the newest goes in on the right, clamped to 0..1, always LEVELS long', () => {
    let l = [...B.QUIET]
    l = B.pushLevel(l, 0.5)
    l = B.pushLevel(l, 2)
    l = B.pushLevel(l, Number.NaN)
    assert.equal(l.length, B.LEVELS)
    assert.deepEqual(l.slice(-3), [0.5, 1, 0])
    assert.deepEqual(B.pushLevel([], 0.3), [0, 0, 0, 0, 0, 0, 0.3])
  })
  test('bar heights: silence is the floor, a loud level is tallest in the middle', () => {
    assert.deepEqual(B.barHeights(B.QUIET, 3, 16), [3, 3, 3, 3, 3, 3, 3])
    const h = B.barHeights([1, 1, 1, 1, 1, 1, 1], 3, 16)
    assert.equal(Math.max(...h), 16)
    assert.equal(h[3], 16)
    assert.ok(h[0] < h[3] && h[6] < h[3])
  })
  test("each state's line (calm, short, no emoji)", () => {
    assert.deepEqual(B.bubbleLine({ phase: 'idle', words: '' }), { text: '', quiet: true })
    assert.deepEqual(B.bubbleLine({ phase: 'listening', words: '' }), { text: 'Listening', quiet: true })
    assert.deepEqual(B.bubbleLine({ phase: 'listening', words: 'what does this' }), { text: 'what does this', quiet: false })
    assert.deepEqual(B.bubbleLine({ phase: 'thinking', words: 'x' }), { text: 'Thinking', quiet: true })
    assert.equal(B.bubbleLine({ phase: 'answered', words: '' }).text, 'My answer is on the right')
    for (const e of ['empty', 'failed', 'cap', 'offline'] as const) {
      const t = B.bubbleLine({ phase: 'error', words: '', error: e }).text
      assert.ok(t && t.split(' ').length <= 12, e)
      assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(t), 'no emoji')
    }
    assert.equal(B.bubbleLine({ phase: 'error', words: '', error: 'empty' }).text, "I didn't catch that.")
  })
  test('the call to bon is not part of the question', () => {
    assert.equal(B.stripCall('bon, what does this part mean?'), 'What does this part mean?')
    assert.equal(B.stripCall('Hey Bon what is x_train'), 'What is x_train')
    assert.equal(B.stripCall('okay bon. why 255'), 'Why 255')
    assert.equal(B.stripCall('Bonn, why'), 'Why')
    assert.equal(B.stripCall('Bon.'), '')
    assert.equal(B.stripCall('bonus points for what'), 'bonus points for what')
    assert.equal(B.stripCall('what does bon mean'), 'what does bon mean')
  })
  test('the route: bon in a lesson or with a highlight; else push to talk as before', () => {
    const f = { on: true, inLesson: true, hasSelection: false, connected: true, canAsk: true }
    assert.equal(B.voiceRoute('why', f), 'bon')
    assert.equal(B.voiceRoute('why', { ...f, inLesson: false, hasSelection: true }), 'bon')
    assert.equal(B.voiceRoute('why', { ...f, inLesson: false }), 'pass')
    assert.equal(B.voiceRoute('why', { ...f, on: false }), 'pass')
    assert.equal(B.voiceRoute('  ', f), 'pass')
    assert.equal(B.voiceRoute('why', { ...f, connected: false }), 'offline')
    assert.equal(B.voiceRoute('why', { ...f, canAsk: false }), 'pass')
  })
})

// ------------------------------------------------------------------------------------------------- store: off

describe('off (the default): nothing runs', () => {
  test('a hold shows no voice bubble, asks nothing of bon, and goes the way it went before', async () => {
    assert.equal(P.usePtt.getState().voiceAsk, false)
    const id = hold(['why does', 'why does the loss go down'], 'why does the loss go down')
    await flush()
    assert.equal(bubble().phase, 'idle')
    assert.equal(asks().length, 0)
    const a = of('action')
    assert.equal(a.length, 1, 'the typed-ask path, as before')
    assert.equal(a[0].payload.kind, 'ask')
    P.receiveLevel({ id, v: 0.9 })
    assert.equal(bubble().phase, 'idle')
    assert.ok(!invoked.some(([c]) => c === 'ptt:levels'), 'no mic levels asked for')
    assert.equal(keyListeners.size, 0, 'no Esc listener')
    assert.equal(answer(), undefined)
  })
  test('the Talk to bon row starts off and the stage key is never set by itself', () => {
    assert.equal(P.usePtt.getState().voiceAsk, false)
    assert.equal(optIn, false)
  })
})

// ------------------------------------------------------------------------------------------------- store: on

describe('on', () => {
  test('turning it on: main opts in, the mic levels are asked for, Esc is listened for; the one first-use prompt', async () => {
    P.usePtt.setState({ ptt: { ...st({}), perms: { mic: 'unknown', input: 'unknown' } } })
    await turnOn()
    assert.deepEqual(invoked.find(([c]) => c === 'ptt:voice-ask'), ['ptt:voice-ask', true])
    assert.ok(invoked.some(([c, a]) => c === 'ptt:levels' && a === true))
    assert.equal(keyListeners.size, 1)
    assert.ok(!invoked.some(([c]) => c === 'ptt:allow'), 'no prompt before the helper reports')
    P.receive(st({ perms: { mic: 'undetermined', input: 'denied' } }))
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:allow'), [['ptt:allow', 'both']])
    P.receive(st({ perms: { mic: 'undetermined', input: 'denied' } }))
    assert.equal(invoked.filter(([c]) => c === 'ptt:allow').length, 1, 'once')
  })

  test('listening with live words, then Thinking, then the answer in the right-side panel', async () => {
    await turnOn()
    const id = `h${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    assert.equal(bubble().phase, 'idle', '⌃⌥ going down is also every ⌃⌥ shortcut: nothing shows until the mic opens')
    P.receive(st({ phase: 'listening', id }))
    assert.equal(bubble().phase, 'listening')
    assert.equal(B.bubbleLine(bubble()).text, 'Listening')
    P.receive(st({ phase: 'listening', id, text: 'Bon, what does' }))
    assert.equal(bubble().words, 'What does', '"bon," is dropped from what shows')
    P.receiveLevel({ id, v: 0.8 })
    P.receiveLevel({ id: 'another-hold', v: 1 })
    assert.equal(bubble().levels[B.LEVELS - 1], 0.8)
    assert.equal(bubble().levels.filter((v) => v === 1).length, 0, "another hold's level is dropped")
    P.receive(st({ phase: 'listening', id, text: 'Bon, what does this part mean?' }))
    assert.equal(bubble().words, 'What does this part mean?')
    P.receive(st({ phase: 'sending', id, text: 'Bon, what does this part mean?', released: true }))
    assert.equal(bubble().phase, 'thinking')
    P.receive(st({ phase: 'idle' }))
    assert.equal(bubble().phase, 'thinking', 'the final is still on its way')
    P.finalFromHelper({ id, text: 'Bon, what does this part mean?' })
    assert.equal(of('action').length, 0, 'not the typed ask')
    const q = asks()
    assert.equal(q.length, 1)
    assert.deepEqual(q[0].payload, { askId: q[0].payload.askId, question: 'What does this part mean?', style: 'plain', source: 'voice' })
    assert.equal(bubble().phase, 'thinking')
    assert.equal(answer()?.shown, false, 'the panel waits for the answer (the bubble says Thinking)')
    const askId = String(q[0].payload.askId)
    msg('bon.answer', { askId, pending: true, question: 'What does this part mean?', stepId: 's2', stepTitle: 'Normalize the pixels' })
    assert.equal(answer()?.shown, false)
    msg('bon.answer', { askId, question: 'What does this part mean?', title: 'Scaling the pixels', lines: ['It scales pixels to 0..1.', 'Small inputs train faster.'], stepId: 's2' })
    const a = answer()
    assert.ok(a && a.shown && !a.pending)
    assert.deepEqual(a.lines, ['It scales pixels to 0..1.', 'Small inputs train faster.'])
    assert.equal(slot.usePanelSlot.getState().owner, 'voice')
    assert.equal(bubble().phase, 'answered')
    assert.equal(B.bubbleLine(bubble()).text, 'My answer is on the right')
  })

  test('a highlight is what "this part" means: its selId goes with the question, with no lesson running', async () => {
    await turnOn()
    inLesson(false)
    X.setOn(true)
    msg('selection.seen', { selId: 'sel-7', source: 'vscode', title: 'About `x / 255`', text: 'x / 255', chars: 7 })
    X.hideChip() // the chip timed out: the selection is still what VS Code has selected
    hold(['what does this do'], 'what does this do')
    assert.equal(asks().length, 1)
    assert.equal(asks()[0].payload.selId, 'sel-7')
    msg('selection.seen', { cleared: true })
    hold(['and this'], 'and this')
    assert.equal(asks().length, 1, 'no lesson and nothing highlighted: not for bon')
  })

  test('no lesson and nothing highlighted: the launcher opens prefilled, as before (nothing built by surprise)', async () => {
    await turnOn()
    inLesson(false)
    hold(['teach me pandas'], 'teach me pandas')
    await flush()
    assert.equal(asks().length, 0)
    assert.ok(invoked.some(([c, a]) => c === 'ptt:prefill' && a === 'teach me pandas'))
    await new Promise((r) => setTimeout(r, V.GRACE_MS + 50))
    assert.equal(bubble().phase, 'idle')
    assert.ok(!bubble().handedOff, 'nothing will think about it: bon rests')
  })

  test('nothing heard, only "bon", not connected: one calm line, nothing sent; no microphone: only the island card', async () => {
    await turnOn()
    // nothing heard (the helper's empty final ends the hold with cancel "empty")
    const id = `h${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    P.receive(st({ phase: 'listening', id }))
    P.receive(st({ phase: 'idle', lastCancel: 'empty' }))
    assert.equal(bubble().phase, 'error')
    assert.equal(bubble().error, 'empty')
    // only the call
    hold(['Bon.'], 'Bon.')
    assert.equal(bubble().error, 'empty')
    // the microphone is off: push to talk's island card (with Allow / Open settings) is the one surface; the bubble steps back
    V.restBubble() // the "I didn't catch that" line above goes by itself; skip its wait
    const id2 = `h${++holdN}`
    P.receive(st({ phase: 'arming', id: id2 }))
    assert.equal(P.usePtt.getState().card, undefined, 'no card on the keys going down (⌃⌥ also starts the app shortcuts)')
    P.receive(st({ phase: 'error', code: 'mic_denied', perms: { mic: 'denied', input: 'granted' } }))
    assert.equal(bubble().phase, 'idle')
    assert.equal(P.usePtt.getState().card, 'mic-denied')
    P.closeCard()
    // the engine link is down
    lesson.useLesson.setState({ connected: false })
    hold(['why'], 'why')
    assert.equal(bubble().error, 'offline')
    assert.equal(asks().length, 0)
    assert.equal(of('action').length, 0)
  })

  test("an older engine without bon.ask: the words take the typed-ask path, and that path's thinking is bon's", async () => {
    await turnOn()
    lesson.useLesson.setState({ hello: { version: 't', contract: '2026-11-20', capabilities: [] } as never })
    hold(['why'], 'why')
    assert.equal(asks().length, 0)
    assert.equal(of('action').length, 1)
    assert.equal(bubble().phase, 'idle')
    assert.equal(bubble().handedOff, true, 'buddy/wire.ts leaves bon thinking for the engine')
  })

  test('errors: failed shows Try again in the panel; cap says so; a stale answer changes nothing', async () => {
    await turnOn()
    hold(['why'], 'why')
    const first = String(asks()[0].payload.askId)
    msg('bon.answer', { askId: 'bon-older', title: 'Old', lines: ['old'] })
    assert.equal(answer()?.lines, undefined, 'another ask: ignored')
    msg('bon.answer', { askId: first, question: 'Why', error: 'failed' })
    assert.equal(answer()?.error, 'failed')
    assert.equal(answer()?.shown, true)
    assert.equal(bubble().error, 'failed')
    V.again('plain') // Try again
    assert.equal(asks().length, 2)
    assert.equal(asks()[1].payload.question, 'why')
    msg('bon.answer', { askId: String(asks()[1].payload.askId), question: 'why', error: 'cap' })
    assert.equal(answer()?.error, 'cap')
  })

  test('Simpler and More ask again about the same question, and the panel stays open', async () => {
    await turnOn()
    hold(['what is this'], 'what is this')
    msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'What is this', title: 'T', lines: ['a'] })
    V.again('simpler')
    const s = asks()[1].payload
    assert.equal(s.style, 'simpler')
    assert.equal(s.question, 'what is this')
    assert.equal(answer()?.shown, true)
    assert.deepEqual(answer()?.lines, ['a'], 'the old lines stay (dimmed) until the new ones come')
    V.again('simpler')
    assert.equal(asks().length, 2, 'a second press while it is coming asks nothing')
    msg('bon.answer', { askId: String(s.askId), question: 'What is this', title: 'T', lines: ['simple'] })
    V.again('more')
    assert.equal(asks()[2].payload.style, 'more')
  })

  test('one panel slot: a highlight explanation closes a spoken answer, and the other way round', async () => {
    await turnOn()
    X.setOn(true)
    hold(['why'], 'why')
    msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'Why', title: 'T', lines: ['a'] })
    assert.equal(slot.usePanelSlot.getState().owner, 'voice')
    msg('selection.seen', { selId: 'sel-2', source: 'vscode', title: 'About `y`', text: 'y = 2', chars: 5 })
    X.explain('plain', 'chip')
    assert.equal(slot.usePanelSlot.getState().owner, 'select')
    assert.equal(answer(), undefined, 'the spoken answer closed')
    hold(['and this'], 'and this')
    msg('bon.answer', { askId: String(asks()[1].payload.askId), question: 'And this', title: 'T', lines: ['b'] })
    assert.equal(slot.usePanelSlot.getState().owner, 'voice')
    assert.equal(X.useExplainSelect.getState().ask, undefined, 'the explanation closed')
  })
})

describe('permissions, timing, the waveform', () => {
  test('a bare hold with the microphone never asked raises no prompt (only the explicit toggle does)', async () => {
    await turnOn() // the helper said granted: the turn-on prompt has nothing to ask
    invoked.length = 0
    const id = `h${++holdN}`
    P.receive(st({ phase: 'arming', id, perms: { mic: 'undetermined', input: 'granted' } }))
    P.receive(st({ phase: 'error', code: 'mic_undetermined', perms: { mic: 'undetermined', input: 'granted' } }))
    assert.ok(!invoked.some(([c]) => c === 'ptt:allow'), 'no system prompt from a key press')
    assert.equal(P.usePtt.getState().card, 'mic', 'the island card asks, with its Allow button')
    P.closeCard()
  })

  test('the first-use prompt waits for the listener to be up (a park and resume keeps old answers in the state)', async () => {
    P.usePtt.setState({ ptt: { ...st({}), available: false, perms: { mic: 'undetermined', input: 'granted' } } })
    await turnOn()
    assert.ok(!invoked.some(([c]) => c === 'ptt:allow'), 'not while the helper is not back yet')
    P.receive({ ...st({}), perms: { mic: 'undetermined', input: 'granted' } })
    assert.deepEqual(invoked.filter(([c]) => c === 'ptt:allow'), [['ptt:allow', 'mic']])
  })

  test('no answer in ASK_MAX_MS: Thinking ends in "Couldn\'t reach Claude" and the panel offers Try again', async () => {
    await turnOn()
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    try {
      hold(['why'], 'why')
      assert.equal(bubble().phase, 'thinking')
      mock.timers.tick(V.ASK_MAX_MS - 1)
      assert.equal(bubble().phase, 'thinking')
      mock.timers.tick(2)
      assert.equal(bubble().phase, 'error')
      assert.equal(bubble().error, 'failed')
      assert.equal(answer()?.error, 'failed')
      assert.equal(answer()?.shown, true)
      mock.timers.tick(V.ERROR_MS + 1)
      assert.equal(bubble().phase, 'idle', 'the error line goes by itself')
    } finally {
      mock.timers.reset()
    }
  })

  test('answered goes back to rest by itself', async () => {
    await turnOn()
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    try {
      hold(['why'], 'why')
      msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'why', title: 'T', lines: ['a'] })
      assert.equal(bubble().phase, 'answered')
      mock.timers.tick(V.ANSWERED_MS + 1)
      assert.equal(bubble().phase, 'idle')
      assert.ok(answer()?.shown, 'the panel stays')
    } finally {
      mock.timers.reset()
    }
  })

  test('the waveform: real levels move the bars; with none (an older helper) each new partial is a beat; silence falls back', async () => {
    await turnOn()
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
    try {
      const id = `h${++holdN}`
      P.receive(st({ phase: 'arming', id }))
      P.receive(st({ phase: 'listening', id }))
      P.receivePartial({ id, text: 'what' })
      const beat = bubble().levels[B.LEVELS - 1]
      assert.ok(beat >= 0.45 && beat <= 0.85, `a beat (${beat})`)
      mock.timers.tick(V.DECAY_MS + 120)
      const fell = bubble().levels[B.LEVELS - 1]
      assert.ok(fell < beat, 'no new sound: the bars fall back')
      P.receiveLevel({ id, v: 0.9 })
      assert.equal(bubble().levels[B.LEVELS - 1], 0.9)
      P.receivePartial({ id, text: 'what does' })
      assert.equal(bubble().levels[B.LEVELS - 1], 0.9, 'real levels win over beats')
      P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
      assert.equal(bubble().phase, 'idle')
    } finally {
      mock.timers.reset()
    }
  })

  test('a ⌃⌥ shortcut or a tap while bon is answering an earlier question: Thinking stays, then the answer as usual', async () => {
    await turnOn()
    hold(['why'], 'why')
    const askId = String(asks()[0].payload.askId)
    const id = `h${++holdN}`
    P.receive(st({ phase: 'arming', id }))
    assert.equal(bubble().phase, 'thinking', 'the keys going down change nothing')
    P.receive(st({ phase: 'idle', lastCancel: 'keypress' }))
    assert.equal(bubble().phase, 'thinking')
    // a hold that opened the mic and was then cancelled: back to Thinking too
    const id2 = `h${++holdN}`
    P.receive(st({ phase: 'arming', id: id2 }))
    P.receive(st({ phase: 'listening', id: id2 }))
    assert.equal(bubble().phase, 'listening')
    P.receive(st({ phase: 'idle', lastCancel: 'esc' }))
    assert.equal(bubble().phase, 'thinking')
    msg('bon.answer', { askId, question: 'why', title: 'T', lines: ['a'] })
    assert.equal(bubble().phase, 'answered')
  })

  test('the engine link drops while bon is answering: it says so at once', async () => {
    await turnOn()
    hold(['why'], 'why')
    lesson.useLesson.setState({ connected: false })
    assert.equal(answer()?.error, 'failed')
    assert.equal(bubble().error, 'failed')
  })

  test("another card's close (the app's dismiss) never drops a question bon is answering", async () => {
    await turnOn()
    hold(['why'], 'why')
    bus.emitUi('dismiss')
    assert.equal(bubble().phase, 'thinking')
    msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'why', title: 'T', lines: ['a'] })
    assert.ok(answer()?.shown)
  })

  test('released with words but no final ever comes (helper died, hard cap): bon rests, nothing is handed off', async () => {
    await turnOn()
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    try {
      hold(['why does'])
      assert.equal(bubble().phase, 'thinking')
      mock.timers.tick(V.GRACE_MS + 1)
      assert.equal(bubble().phase, 'idle')
      assert.ok(!bubble().handedOff, 'buddy/wire.ts ends bon thinking')
      assert.equal(asks().length, 0)
    } finally {
      mock.timers.reset()
    }
  })

  test('another claimer took the words (circle to ask): its path drives bon (handed off)', async () => {
    await turnOn()
    const stop = P.claimFinals(() => true, 5)
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    try {
      hold(['what is this'], 'what is this')
      assert.equal(asks().length, 0)
      mock.timers.tick(V.GRACE_MS + 1)
      assert.equal(bubble().phase, 'idle')
      assert.equal(bubble().handedOff, true)
    } finally {
      mock.timers.reset()
      stop()
    }
  })
})

// ------------------------------------------------------------------------------------------------- keyboard

describe('keyboard', () => {
  const esc = (target: unknown = null): { defaultPrevented: boolean; key: string } => {
    ;(g.document as { activeElement: unknown }).activeElement = target
    const e = { key: 'Escape', defaultPrevented: false }
    for (const fn of keyListeners) fn(e)
    return e
  }
  test('Esc while bon is thinking: it stops, and the answer that comes later is not shown', async () => {
    await turnOn()
    hold(['why'], 'why')
    const askId = String(asks()[0].payload.askId)
    esc()
    assert.equal(bubble().phase, 'idle')
    assert.equal(answer(), undefined)
    msg('bon.answer', { askId, question: 'Why', title: 'T', lines: ['late'] })
    assert.equal(answer(), undefined)
  })
  test('Esc with the answer open closes it; Esc in a text field is the field\'s', async () => {
    await turnOn()
    hold(['why'], 'why')
    msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'Why', title: 'T', lines: ['a'] })
    esc({ tagName: 'INPUT' })
    assert.ok(answer()?.shown, 'a field keeps its Esc')
    esc()
    assert.equal(answer(), undefined)
    assert.equal(slot.usePanelSlot.getState().owner, undefined)
  })
  test('a key other than Esc does nothing', async () => {
    await turnOn()
    hold(['why'], 'why')
    msg('bon.answer', { askId: String(asks()[0].payload.askId), question: 'Why', title: 'T', lines: ['a'] })
    for (const fn of keyListeners) fn({ key: 'Enter', defaultPrevented: false })
    assert.ok(answer()?.shown)
  })
})

// ------------------------------------------------------------------------------------------------- off again

describe('turning it off', () => {
  test('mid-ask: the bubble rests, the panel closes, levels stop, Esc is no longer heard, the next hold is not claimed', async () => {
    await turnOn()
    hold(['why'], 'why')
    assert.equal(bubble().phase, 'thinking')
    await turnOff()
    assert.equal(bubble().phase, 'idle')
    assert.equal(answer(), undefined)
    assert.ok(invoked.some(([c, a]) => c === 'ptt:levels' && a === false))
    assert.equal(keyListeners.size, 0)
    assert.deepEqual(invoked.find(([c, a]) => c === 'ptt:voice-ask' && a === false), ['ptt:voice-ask', false])
    sent.length = 0
    hold(['why again'], 'why again')
    assert.equal(asks().length, 0)
    assert.equal(of('action').length, 1)
  })
})

// ------------------------------------------------------------------------------------------------- main (pure)

describe('main: the opt-in gate, levels, config', () => {
  test('the listener runs only when built in or opted in; with the opt-in it hears the keys', () => {
    assert.equal(proto.listenerRuns({ built: false, optIn: false }), false)
    assert.equal(proto.listenerRuns({ built: false, optIn: true }), true)
    assert.equal(proto.listenerRuns({ built: true, optIn: false }), true)
    assert.equal(proto.listenerEnabled({ built: false, optIn: true, prefsEnabled: false }), true)
    assert.equal(proto.listenerEnabled({ built: true, optIn: false, prefsEnabled: false }), false)
    assert.equal(proto.listenerEnabled({ built: false, optIn: false, prefsEnabled: true }), false, 'prefs alone never start it')
  })
  test('voice-ask.json: only {"on": true} is on', () => {
    assert.equal(proto.parseOptIn('{"on":true}'), true)
    for (const t of [undefined, '', '{"on":"yes"}', '{"on":1}', 'not json', 'true', '[]']) assert.equal(proto.parseOptIn(t), false, String(t))
  })
  test('level lines: validated, clamped, never a helper event', () => {
    assert.deepEqual(proto.parseLevelLine('{"type":"level","id":"abc-1","v":0.42}'), { id: 'abc-1', v: 0.42 })
    assert.deepEqual(proto.parseLevelLine('{"type":"level","id":"abc-1","v":3}'), { id: 'abc-1', v: 1 })
    assert.equal(proto.parseLevelLine('{"type":"level","id":"bad id","v":0.4}'), undefined)
    assert.equal(proto.parseLevelLine('{"type":"level","id":"a","v":"loud"}'), undefined)
    assert.equal(proto.parseLevelLine('{"type":"partial","id":"a","text":"level"}'), undefined)
    assert.equal(proto.parseLine('{"type":"level","id":"a","v":0.4}'), undefined, 'the reducer never sees it')
  })
  test('the config line carries levels (off unless asked)', () => {
    assert.equal(JSON.parse(proto.configCommand({ enabled: true, chord: 'control+option' })).levels, false)
    assert.equal(JSON.parse(proto.configCommand({ enabled: true, chord: 'control+option', levels: true })).levels, true)
  })
})

describe('speech to text: pluggable, on-device in this build', () => {
  const none = { cloudBuild: false, cloudReady: false, token: false }
  test('on-device is the default and the fallback; the cloud is never offered in this build', () => {
    assert.equal(stt.pickStt(undefined, none).id, 'on-device')
    assert.equal(stt.pickStt('cloud-deepgram', none).id, 'on-device')
    assert.equal(stt.pickStt('cloud-deepgram', { cloudBuild: stt.CLOUD_STT_BUILD, cloudReady: true, token: true }).id, 'on-device')
    assert.equal(stt.CLOUD_STT_BUILD, false)
    assert.deepEqual(stt.offered(none).map((p) => p.id), ['on-device'])
    assert.equal(stt.ON_DEVICE.leavesMac, false)
    assert.equal(stt.CLOUD_DEEPGRAM.leavesMac, true)
  })
  test('a cloud provider would plug in with every condition met (the seam is real)', () => {
    assert.equal(stt.pickStt('cloud-deepgram', { cloudBuild: true, cloudReady: true, token: true }).id, 'cloud-deepgram')
    assert.equal(stt.pickStt('cloud-deepgram', { cloudBuild: true, cloudReady: false, token: true }).id, 'on-device')
  })
  test("the cloud relay's lines become the same helper events (miyagi's protocol, never the vendor's)", () => {
    assert.deepEqual(stt.cloudLine('h1', '{"type":"partial","text":"what does"}'), { type: 'partial', id: 'h1', text: 'what does' })
    assert.deepEqual(stt.cloudLine('h1', '{"type":"final","text":" what\\u0000 does  this "}'), { type: 'final', id: 'h1', text: 'what does this' })
    assert.deepEqual(stt.cloudLine('h1', '{"type":"error","code":"quota"}'), { type: 'cancelled', id: 'h1', reason: 'disabled' })
    assert.equal(stt.cloudLine('h1', '{"type":"Results","channel":{}}'), undefined, 'a raw vendor message is dropped')
    assert.equal(stt.cloudLine('h1', 'nope'), undefined)
  })
})

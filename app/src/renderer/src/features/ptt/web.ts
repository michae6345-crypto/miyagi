/**
 * Feature: ptt. The browser stage's stand-in for main + the miyagi-listen helper (nothing here runs in Electron).
 *
 * A scripted mock helper prints the same JSON lines the real one does; they go through the REAL parser (main/pttProtocol)
 * and the REAL reducer (common/pttState), then into the store, so the stage shows what Electron would.
 *
 *   ?ptt=<script>   listen | send | tail | wake | happy | short | empty | cancel | stale | error-mic | error-input | error-speech |
 *                   card | card-denied | card-input | idle (helper ready, nothing pressed)
 *   ?ptt-perm=<p>   granted (default) | mic-undetermined | mic-denied | input-denied   (the Settings rows)
 *   ?ptt-hold=1     keep an error up (no 4 s auto-clear), so a shot can catch it
 *   ?ptt=<script>&ptt-at=<ms> start the script later (default 300)
 *   ?voice=1        Talk to bon is on (features/voice-ask; main's voice-ask.json stand-in, kept in localStorage); ptt:talk
 *                   (the dashboard's Talk to bon button) holds with the talk script and releases with its words
 *   talk scripts    talk (hold, words + mic levels) | talk-send (released: Thinking) | talk-happy (the words go to bon) |
 *                   talk-empty (nothing heard) | talk-call (only "bon") | talk-nomic (the microphone is off)
 *
 * Listening / sending scripts HOLD at that state (for shots); happy / short / empty / cancel / stale play through and end at rest.
 * `window.__ptt(name)` plays a script again from the console.
 */
import { PTT_REST, reducePtt, type PttInput, type PttState } from '../../../../common/pttState'
import { parseLevelLine, parseLine } from '../../../../main/pttProtocol'
import { isElectron, registerWebHandler } from '../../bridge'
import { finalFromHelper, pauseTail, receive, receiveDown, receiveLevel, receivePartial } from './store'

type Step = [ms: number, line: object]

const PARTIALS = ['why', 'why does', 'why does the loss', 'why does the loss go down', 'why does the loss go down when the learning rate is smaller']
const SENTENCE = 'why does the loss go down when the learning rate is smaller'
const WAKE_PARTIALS = ['Hey', 'Hey Miyagi', 'Hey Miyagi, what', 'Hey Miyagi, what is this', 'Hey Miyagi, what is this error']

const hold = (id: string, upto: number): Step[] => [
  [0, { type: 'ptt', state: 'down', id }],
  [260, { type: 'listening', id }],
  ...PARTIALS.slice(0, upto).map((t, i): Step => [180 + i * 140, { type: 'partial', id, text: t }])
]

// Talk to bon (features/voice-ask): a question to bon, with the mic levels the helper sends while it is on.
const TALK = ['Bon,', 'Bon, what does', 'Bon, what does this part', 'Bon, what does this part mean?']
/** The dashboard's question (no lesson running). */
const TALK_HOME = ['Bon,', 'Bon, what is', 'Bon, what is a', 'Bon, what is a tensor?']
const LEVEL_SHAPE = [0.22, 0.58, 0.84, 0.47, 0.92, 0.66, 0.31, 0.74, 0.88, 0.52, 0.2, 0.63]
const talk = (id: string, upto: number, words: readonly string[] = TALK): Step[] => {
  const out: Step[] = [[0, { type: 'ptt', state: 'down', id }], [260, { type: 'listening', id }]]
  let li = 0
  words.slice(0, upto).forEach((t, i) => {
    for (let k = 0; k < 3; k++) out.push([60, { type: 'level', id, v: LEVEL_SHAPE[li++ % LEVEL_SHAPE.length] }])
    out.push([i === 0 ? 60 : 40, { type: 'partial', id, text: t }])
  })
  for (let k = 0; k < 4; k++) out.push([80, { type: 'level', id, v: LEVEL_SHAPE[li++ % LEVEL_SHAPE.length] }])
  return out
}

const SCRIPTS: Record<string, Step[]> = {
  idle: [],
  // Holds at listening, still talking: the levels keep coming (about 25 s), so a shot catches the bars moving.
  talk: [...talk('v1', 4), ...Array.from({ length: 280 }, (_, i): Step => [90, { type: 'level', id: 'v1', v: LEVEL_SHAPE[i % LEVEL_SHAPE.length] }])],
  'talk-home': [...talk('d1', 4, TALK_HOME), ...Array.from({ length: 280 }, (_, i): Step => [90, { type: 'level', id: 'd1', v: LEVEL_SHAPE[i % LEVEL_SHAPE.length] }])],
  'talk-send': [...talk('v2', 4), [200, { type: 'ptt', state: 'up', id: 'v2' }]],
  'talk-happy': [...talk('v3', 4), [200, { type: 'ptt', state: 'up', id: 'v3' }], [250, { type: 'final', id: 'v3', text: TALK[3] }]],
  'talk-empty': [[0, { type: 'ptt', state: 'down', id: 'v4' }], [260, { type: 'listening', id: 'v4' }], [60, { type: 'level', id: 'v4', v: 0.05 }], [600, { type: 'ptt', state: 'up', id: 'v4' }], [300, { type: 'final', id: 'v4', text: '  ' }]],
  'talk-call': [...talk('v5', 1), [200, { type: 'ptt', state: 'up', id: 'v5' }], [250, { type: 'final', id: 'v5', text: 'Bon.' }]],
  'talk-nomic': [[0, { type: 'perm', mic: 'denied', input: 'granted', assets: 'installed' }], [100, { type: 'ptt', state: 'down', id: 'v6' }], [260, { type: 'error', code: 'mic_denied', message: 'Microphone is off' }]],
  listen: hold('a1', 4),
  send: [...hold('a2', 5), [200, { type: 'ptt', state: 'up', id: 'a2' }]],
  // Release with no final from the helper (an old helper, a lost line): the safety net (tail.ts) sends the last partial SAFETY_MS after the keys come up.
  tail: [...hold('t1', 5), [200, { type: 'ptt', state: 'up', id: 't1' }]],
  // A wake word first: the pill and the ask show only "What is this error".
  wake: [[0, { type: 'ptt', state: 'down', id: 'w1' }], [260, { type: 'listening', id: 'w1' }], ...WAKE_PARTIALS.map((t, i): Step => [180 + i * 140, { type: 'partial', id: 'w1', text: t }]), [200, { type: 'ptt', state: 'up', id: 'w1' }], [150, { type: 'final', id: 'w1', text: 'Hey Miyagi, what is this error?' }]],
  happy: [...hold('a3', 5), [200, { type: 'ptt', state: 'up', id: 'a3' }], [300, { type: 'final', id: 'a3', text: SENTENCE }]],
  short: [[0, { type: 'ptt', state: 'down', id: 'b1' }], [140, { type: 'ptt', state: 'up', id: 'b1' }], [20, { type: 'cancelled', id: 'b1', reason: 'short' }]],
  empty: [[0, { type: 'ptt', state: 'down', id: 'c1' }], [260, { type: 'listening', id: 'c1' }], [600, { type: 'ptt', state: 'up', id: 'c1' }], [300, { type: 'final', id: 'c1', text: '  ' }]],
  cancel: [...hold('d1', 2), [300, { type: 'cancelled', id: 'd1', reason: 'esc' }]],
  // A late event from a session that was already cancelled: it must change nothing.
  stale: [...hold('e1', 2), [200, { type: 'cancelled', id: 'e1', reason: 'keypress' }], [100, { type: 'partial', id: 'e1', text: 'ghost words' }], [100, { type: 'final', id: 'e1', text: 'ghost words' }]],
  'error-mic': [[0, { type: 'error', code: 'mic_denied', message: 'Microphone is off' }]],
  'error-input': [[0, { type: 'ptt', state: 'down', id: 'g1' }], [260, { type: 'error', code: 'input_denied', message: 'Input Monitoring is off' }]],
  // The real helper's first hold with the microphone never asked: an error code of its own, the Allow card (not Open settings).
  'error-mic-undetermined': [[0, { type: 'perm', mic: 'undetermined', input: 'granted', assets: 'installed' }], [100, { type: 'ptt', state: 'down', id: 'g2' }], [260, { type: 'error', code: 'mic_undetermined', message: 'Not asked yet' }]],
  'error-speech': [[0, { type: 'error', code: 'no_stt', message: 'No speech recognizer' }]],
  card: [[0, { type: 'perm', mic: 'undetermined', input: 'granted', assets: 'installed' }], [200, { type: 'ptt', state: 'down', id: 'f1' }]],
  'card-denied': [[0, { type: 'perm', mic: 'denied', input: 'granted', assets: 'installed' }], [200, { type: 'ptt', state: 'down', id: 'f2' }]],
  // No hold can happen without the key listener: the helper says Input Monitoring is off the moment it is enabled.
  'card-input': [[0, { type: 'error', code: 'input_denied', message: 'Input Monitoring is off' }], [10, { type: 'perm', mic: 'granted', input: 'denied', assets: 'installed' }]]
}

const PERMS: Record<string, { mic: string; input: string }> = {
  granted: { mic: 'granted', input: 'granted' },
  'mic-undetermined': { mic: 'undetermined', input: 'granted' },
  'mic-denied': { mic: 'denied', input: 'granted' },
  'input-denied': { mic: 'granted', input: 'denied' }
}

if (!isElectron && typeof location !== 'undefined') {
  const params = new URLSearchParams(location.search)
  const permName = params.get('ptt-perm') ?? 'granted'
  const keepErrors = params.get('ptt-hold') === '1'
  let state: PttState = PTT_REST
  let prefill: string | null = null
  const timers: ReturnType<typeof setTimeout>[] = []
  const VOICE_KEY = 'miyagi.voiceAsk.stage'
  let voiceAsk = params.get('voice') === '1' || (() => {
    try {
      return localStorage.getItem(VOICE_KEY) === '1'
    } catch {
      return false
    }
  })()
  let levels = false
  let errTimer: ReturnType<typeof setTimeout> | undefined

  /** One line from the mock helper, through the real parser and reducer. */
  const emit = (o: object): void => {
    const line = JSON.stringify(o)
    const lv = parseLevelLine(line)
    if (lv) {
      if (levels && voiceAsk) receiveLevel(lv) // like main: only while Talk to bon asked for them
      return
    }
    const ev = parseLine(line)
    if (ev) apply(ev)
  }
  const apply = (e: PttInput): void => {
    const r = reducePtt(state, e)
    state = r.state
    clearTimeout(errTimer)
    if (state.phase === 'error' && !keepErrors) errTimer = setTimeout(() => apply({ type: 'clear-error' }), 4000)
    receive(state)
    // The same side signals main sends (main/features/ptt.ts): the keys went down, a new partial of the hold in flight.
    if (e.type === 'ptt' && e.state === 'down' && state.id === e.id) receiveDown({ id: e.id })
    if (e.type === 'partial' && state.id === e.id) receivePartial({ id: e.id, text: e.text })
    if (r.final) finalFromHelper(r.final)
  }

  const play = (name: string, at = 0): void => {
    for (const t of timers.splice(0)) clearTimeout(t)
    pauseTail(name === 'send' || name === 'talk-send')
    apply({ type: 'reset' })
    let t = at
    for (const [dt, line] of SCRIPTS[name] ?? []) {
      t += dt
      timers.push(setTimeout(() => emit(line), t))
    }
  }

  const p = PERMS[permName] ?? PERMS.granted
  setTimeout(() => {
    emit({ type: 'ready', stt: 'speechanalyzer', locale: 'en-US', chord: 'control+option' })
    emit({ type: 'perm', mic: p.mic, input: p.input, assets: 'installed' })
    const name = params.get('ptt')
    if (name && SCRIPTS[name]) play(name, Number(params.get('ptt-at') ?? 300))
  }, 50)
  ;(window as unknown as { __ptt: (n: string) => void }).__ptt = (n) => play(n)

  registerWebHandler('ptt:get', () => state)
  registerWebHandler('ptt:voice-ask-get', () => voiceAsk)
  registerWebHandler('ptt:voice-ask', (on) => {
    voiceAsk = on === true
    try {
      localStorage.setItem(VOICE_KEY, voiceAsk ? '1' : '0')
    } catch {
      /* private window */
    }
    if (!voiceAsk) levels = false
    return voiceAsk
  })
  // Talk to bon's dashboard button: down holds (the talk script, still talking), up releases with the words.
  registerWebHandler('ptt:talk', (down) => {
    if (!voiceAsk) return false
    if (down === true) {
      play('talk-home')
      return true
    }
    const id = state.id
    if (!id) return false
    for (const t of timers.splice(0)) clearTimeout(t)
    emit({ type: 'ptt', state: 'up', id })
    timers.push(setTimeout(() => emit({ type: 'final', id, text: TALK_HOME[TALK_HOME.length - 1] }), 250))
    return true
  })
  registerWebHandler('ptt:levels', (on) => {
    levels = on === true
    return levels
  })
  registerWebHandler('ptt:config', () => true)
  registerWebHandler('ptt:allow', (which) => {
    console.info(`[tut] stage: would ask the helper for ${String(which)}`)
    emit({ type: 'perm', mic: 'granted', input: 'granted', assets: 'installed' })
    return true
  })
  registerWebHandler('ptt:open-settings', (kind) => {
    console.info(`[tut] stage: would open System Settings (${String(kind)})`)
    return true
  })
  registerWebHandler('ptt:cancel', () => {
    play('idle')
    return true
  })
  registerWebHandler('ptt:prefill', (text) => {
    prefill = typeof text === 'string' ? text : null
    return !!prefill
  })
  registerWebHandler('ptt:prefill-take', () => {
    const t = prefill
    prefill = null
    return t
  })
}

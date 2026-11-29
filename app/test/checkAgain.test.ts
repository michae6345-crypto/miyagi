/**
 * Check again (Nov 25, a real learner on a MacBook Neo): every press showed the same bare "Not yet", nothing showed a
 * check running, no Explain / Hint was in reach, and each press brought the miyagi home window forward over VS Code.
 *
 *   - the panel says Checking from the press until the check's own answer, even when another card arrives on the way
 *   - "Not yet" / "Couldn't check" cards (verdict not_done, checkIssue, checkedAt) are the panel's, with their reason
 *   - a press hands the keyboard back to the lesson's app ONCE (open -b), and never opens or focuses a miyagi window
 *   - (Eyuel, Nov 25) the app in front before the press gets it back, lesson app or not (Blender, a CAD app the engine
 *     never named), and the home window in front never makes miyagi the target; a queued Check hands back too
 * Offline: no engine, no window, no `open` is ever run.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'check-again-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

const invokes: { channel: string; args: unknown[] }[] = []
const features = new Map<string, (p: unknown) => void>()
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: (channel: string, fn: (p: unknown) => void) => (features.set(channel, fn), () => {}),
  emit: () => {},
  ready: () => {},
  send: () => {},
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => (invokes.push({ channel, args }), Promise.resolve(null))
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 })

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { sendAction } = require('../src/renderer/src/core/shortcuts') as typeof import('../src/renderer/src/core/shortcuts')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const panel = require('../src/renderer/src/features/drawer/v2/panelStore') as typeof import('../src/renderer/src/features/drawer/v2/panelStore')
const focus = require('../src/renderer/src/features/drawer/checkFocus') as typeof import('../src/renderer/src/features/drawer/checkFocus')
const { createHandBack, pickTarget, validBundle, ONCE_MS } = require('../src/main/features/checkFocus') as typeof import('../src/main/features/checkFocus')

const ev = (type: string, payload: Record<string, unknown>): void => dispatch({ type, payload } as never)

describe('Checking holds until the check answers', () => {
  beforeEach(() => {
    ev('lesson.ended', {})
    mock.timers.runAll()
    useLesson.setState({ stepId: 's1' } as never)
  })

  test('another card on the way does not end Checking; the check\'s own card does', () => {
    sendAction('check_step')
    assert.equal(panel.checkingNow(), true)
    ev('status', { state: 'thinking', detail: 'Checking your work' })
    ev('card', { stepId: 's1', kind: 'hint', title: 'Tip', body: 'unrelated' }) // clears the press in core/shortcuts
    mock.timers.tick(5000)
    assert.equal(panel.checkingNow(), true, 'still checking: that card was not the answer')
    ev('card', { stepId: 's1', kind: 'answer', title: 'Not yet', body: 'Add `return a + b` on line 2.', verdict: 'not_done', checkedAt: Date.now() })
    assert.equal(panel.checkingNow(), false)
    assert.equal(panel.usePanel.getState().notYet.card?.body, 'Add `return a + b` on line 2.', 'the panel shows the reason')
  })

  test('a second answer counts as "checked again", and "Couldn\'t check" is the panel\'s too', () => {
    sendAction('check_step')
    ev('card', { stepId: 's1', kind: 'answer', title: 'Not yet', body: 'x', verdict: 'not_done', checkedAt: 1 })
    sendAction('check_step')
    const issue = { kind: 'screen_off', title: "Can't see your screen", body: 'Screen Recording is off for miyagi.', next: 'Turn it on, then press Check again.', blocking: true }
    const card = { stepId: 's1', kind: 'step', title: issue.title, body: `${issue.body}\n${issue.next}`, checkIssue: issue, checkedAt: 2 }
    assert.equal(panel.isNotYetCard(card as never), true)
    ev('card', card)
    assert.equal(panel.checkingNow(), false)
    assert.equal(panel.usePanel.getState().notYet.n, 2)
    assert.equal(panel.usePanel.getState().notYet.card?.checkIssue?.kind, 'screen_off')
  })

  test('the engine\'s thinking ending answers a press that got no card; no answer at all ends as stuck', () => {
    sendAction('check_step')
    ev('status', { state: 'thinking' })
    ev('status', { state: 'watching' })
    assert.equal(panel.checkingNow(), false)
    sendAction('check_step')
    ev('status', { state: 'thinking' }) // the check started, then nothing ever came back
    mock.timers.tick(panel.CHECK_MAX_MS + 1)
    assert.equal(panel.checkingNow(), false)
    assert.equal(panel.usePanel.getState().flight?.stuck, true, 'the panel says there was no answer')
  })

  test('the NN demo\'s "passes nothing" press (no thinking, no card) ends Checking within NO_THINKING_MS', () => {
    ev('status', { state: 'watching' })
    sendAction('check_step') // stage.check: the code isn't in nn.py yet / the resume card is up: _quiet(), no event
    assert.equal(panel.checkingNow(), true)
    mock.timers.tick(panel.NO_THINKING_MS + 1)
    assert.equal(panel.checkingNow(), false)
    assert.equal(panel.usePanel.getState().flight, undefined, 'no "No answer" line: the demo answered by passing nothing')
  })

  test('a demo press that passes the step, the cue guard\'s "Step N done" and lesson.paused all end Checking', () => {
    sendAction('check_step')
    ev('status', { state: 'thinking' })
    mock.timers.tick(panel.NO_THINKING_MS + 1)
    assert.equal(panel.checkingNow(), true, 'thinking: the check is running')
    ev('step.passed', { stepId: 's1' })
    assert.equal(panel.checkingNow(), false)

    sendAction('check_step')
    ev('card', { stepId: 's1', kind: 'answer', title: 'Step 1 done', body: 'x passed.', dismissAfterMs: 4000, checkedAt: Date.now() })
    assert.equal(panel.checkingNow(), false)

    sendAction('check_step')
    ev('lesson.paused', { reason: 'editor_closed' })
    assert.equal(panel.checkingNow(), false)
  })
})

describe('a Check press hands focus back, never home', () => {
  test('the lesson app is the last front app that was one of the lesson\'s, never miyagi', () => {
    let t = focus.nextTarget(undefined, { known: true, bundle: 'com.microsoft.VSCode', lesson: true })
    t = focus.nextTarget(t, { known: true, bundle: 'dev.sandhacks.miyagi', miyagi: true, lesson: true })
    t = focus.nextTarget(t, { known: true, bundle: 'com.apple.Safari', lesson: false })
    assert.equal(t, 'com.microsoft.VSCode')
    assert.equal(focus.nextTarget(t, { known: true, bundle: 'org.blenderfoundation.blender', lesson: true }), 'org.blenderfoundation.blender')
  })

  test('the press asks main for check:handback with that bundle and nothing else', () => {
    features.get('front:app')?.({ known: true, bundle: 'com.microsoft.VSCode', lesson: true, miyagi: false })
    invokes.length = 0
    focus.handBackAfterCheck()
    assert.deepEqual(invokes, [{ channel: 'check:handback', args: [{ lesson: 'com.microsoft.VSCode', last: { bundle: 'com.microsoft.VSCode', lesson: true } }] }])
  })

  test('main hands back to the app that was in front, once per press, and only when it runs', async () => {
    const VS = 'com.microsoft.VSCode'
    const activated: string[] = []
    let now = 0
    let prev: string | undefined = VS
    const running = new Set([VS, 'com.apple.Safari'])
    const hb = createHandBack({ activate: (b) => activated.push(b), running: async (b) => running.has(b), previous: () => prev, allowed: () => true, now: () => now })
    const vsFront = { lesson: VS, last: { bundle: VS, lesson: true } }
    assert.equal(await hb(vsFront), VS, 'VS Code was in front before the click: it gets the keyboard back')
    now += 200
    assert.equal(await hb(vsFront), undefined, 'a double press is one activation, never a loop')
    now += ONCE_MS
    prev = 'com.apple.Safari' // the learner went to the docs, then pressed Check
    assert.equal(await hb({ lesson: VS, last: { bundle: 'com.apple.Safari', lesson: false } }), 'com.apple.Safari', 'Safari, the app in front, gets it back: never VS Code over it')
    now += ONCE_MS
    prev = undefined // nothing else was in front since miyagi started: the renderer's lesson app
    assert.equal(await hb({ lesson: VS }), VS)
    now += ONCE_MS
    running.delete(VS) // VS Code was quit: open -b would relaunch it
    assert.equal(await hb({ lesson: VS }), undefined)
    now += ONCE_MS
    assert.equal(await hb({ lesson: 'dev.sandhacks.miyagi' }), undefined, 'miyagi itself is never the target')
    assert.deepEqual(activated, [VS, 'com.apple.Safari', VS])
    assert.equal(pickTarget('org.blenderfoundation.blender', { lesson: 'org.blenderfoundation.blender' }), 'org.blenderfoundation.blender')
    assert.equal(validBundle('com.github.Electron'), undefined)
    assert.equal(validBundle('-a /Applications/Calculator.app'), undefined)
    assert.equal(validBundle('com.microsoft.VSCode; rm -rf ~'), undefined)
    const off = createHandBack({ activate: (b) => activated.push(b), running: async () => true, previous: () => VS, allowed: () => false })
    assert.equal(await off(vsFront), undefined, 'gate closed / not macOS: nothing moves')
  })

  test('the check flow never opens, shows or focuses a miyagi window', async () => {
    const feature = (require('../src/main/features/checkFocus') as typeof import('../src/main/features/checkFocus')).default
    const handlers = new Map<string, (...a: unknown[]) => unknown>()
    const touched: string[] = []
    const spy = (name: string) => () => void touched.push(name)
    const ctx = new Proxy(
      { handle: (channel: string, fn: (...a: unknown[]) => unknown) => void handlers.set(channel, fn) },
      { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : spy(String(k))) }
    )
    const prev = process.env.MIYAGI_HAND_BACK
    process.env.MIYAGI_HAND_BACK = '0' // never run a real `open -b` from a test
    try {
      await feature.setup(ctx as never)
      assert.deepEqual([...handlers.keys()], ['check:handback'])
      assert.equal(await handlers.get('check:handback')!({ lesson: 'com.microsoft.VSCode' }), null)
    } finally {
      if (prev === undefined) delete process.env.MIYAGI_HAND_BACK
      else process.env.MIYAGI_HAND_BACK = prev
    }
    assert.deepEqual(touched, [], `the check flow touched ${touched.join(', ')}`)
    // Nothing on the press path opens the home window (openWindow / openLibrary / window:open / focus).
    const src = ['src/main/features/checkFocus.ts', 'src/renderer/src/features/drawer/checkFocus.ts']
      .map((f) => readFileSync(join(__dirname, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''))
      .join('\n')
    assert.doesNotMatch(src, /openWindow|openLibrary|window:open|window:focus|\.show\(|\.focus\(|app\.focus/)
  })
})

describe('Eyuel, Nov 25: Check never leaves the dashboard over the learner\'s app', () => {
  const VS = 'com.microsoft.VSCode'
  const BLENDER = 'org.blenderfoundation.blender'

  test('an app the engine never named (Blender, CAD) still gets the keyboard back', () => {
    assert.equal(pickTarget(BLENDER, { last: { bundle: BLENDER, lesson: false } }), BLENDER)
    assert.equal(pickTarget('com.autodesk.fusion360', {}), 'com.autodesk.fusion360')
  })

  test('the dashboard (miyagi\'s own bundle) is never "previous": the lesson app wins', () => {
    assert.equal(pickTarget('dev.sandhacks.miyagi', { lesson: VS }), VS)
    assert.equal(pickTarget('com.github.Electron', { lesson: VS, last: { bundle: VS, lesson: true } }), VS)
    assert.equal(pickTarget(undefined, { last: { bundle: BLENDER, lesson: false } }), BLENDER, 'no lesson app known: the last non-miyagi app')
    assert.equal(pickTarget(undefined, {}), undefined)
  })

  test('VS Code, then the home window in front, then Check: the press names VS Code, never miyagi', () => {
    const front = features.get('front:app')!
    front({ known: true, bundle: VS, lesson: true, miyagi: false })
    front({ known: true, bundle: 'dev.sandhacks.miyagi', lesson: true, miyagi: true })
    invokes.length = 0
    focus.handBackAfterCheck()
    assert.deepEqual(invokes, [{ channel: 'check:handback', args: [{ lesson: VS, last: { bundle: VS, lesson: true } }] }])
  })

  test('main with the home window in front hands back to the lesson app', async () => {
    const activated: string[] = []
    // front-app.ts's previousApp skips miyagi, so with the dashboard in front it still says VS Code.
    const hb = createHandBack({ activate: (b) => activated.push(b), running: async () => true, previous: () => VS, allowed: () => true, now: () => 0 })
    assert.equal(await hb({ lesson: VS, last: { bundle: VS, lesson: true } }), VS)
    assert.deepEqual(activated, [VS])
  })

  test('every renderer path that sends check_step also hands back', () => {
    const files = [
      'src/renderer/src/features/drawer/v2/LessonPanel.tsx',
      'src/renderer/src/features/drawer/Teach.tsx',
      'src/renderer/src/features/player/Player.tsx',
      'src/renderer/src/features/errors/gate.ts'
    ]
    for (const f of files) {
      const src = readFileSync(join(__dirname, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
      const sends = src.split("sendAction('check_step')").length - 1
      const backs = src.split('handBackAfterCheck()').length - 1
      assert.ok(sends > 0, `${f} sends check_step`)
      assert.ok(backs >= sends, `${f}: ${sends} check_step sends, ${backs} hand-backs`)
    }
    const cards = readFileSync(join(__dirname, '..', 'src/renderer/src/features/cards/store.ts'), 'utf8')
    assert.match(cards, /if \(kind === 'check_step'\) handBackAfterCheck\(\)/, 'Check again on a card hands back')
  })
})

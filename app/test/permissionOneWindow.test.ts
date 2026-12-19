/**
 * MIC-171 (Luke, Dec 16: "the number of approvals is a lot"): one click on Allow / Open System Settings puts ONE macOS
 * window up. The launch's first ask shows macOS's own dialog (its "Open System Settings" goes to the switch), so miyagi
 * no longer opens the pane on top of it; a later ask, or a window that kept its focus, still gets the pane.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/permissionOneWindow.test.ts
 */
import './fakes/windowTut'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

type Call = [string, ...unknown[]]
const calls: Call[] = []
let asked: Record<string, boolean> = {}
let focus = true
let focusAfterPrompt = false
let oldMain = false
const g = globalThis as Record<string, unknown>
const w = g.window as Record<string, unknown>
w.matchMedia ??= () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })
g.location ??= { hash: '#/onboarding', search: '', href: 'app://x/#/onboarding' }
const tut = (g.window as { tut: Record<string, unknown> }).tut
tut.invoke = async (channel: string, ...args: unknown[]) => {
  calls.push([channel, ...args])
  if ((channel === 'feat:onboarding:asked' || channel === 'onboarding:asked') && oldMain) throw new Error('No handler registered')
  if (channel === 'feat:onboarding:asked' || channel === 'onboarding:asked') return asked[String(args[0])] ?? false
  if (channel === 'feat:onboarding:prompt' || channel === 'onboarding:prompt') {
    asked[String(args[0])] = true
    focus = focusAfterPrompt
    return true
  }
  return true
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { runAction, useOnboarding, lostFocus } = require('../src/renderer/src/features/onboarding/store') as typeof import('../src/renderer/src/features/onboarding/store')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { deriveRows, SCREEN_WATCHING } = require('../src/renderer/src/features/onboarding/rowsDerive') as typeof import('../src/renderer/src/features/onboarding/rowsDerive')

g.document = { ...((g.document as object) ?? {}), hasFocus: () => focus }

const channels = (): string[] => calls.map((c) => c[0].replace(/^feat:/, ''))
const reset = (o: { asked?: Record<string, boolean>; focusAfterPrompt: boolean; focus?: boolean }): void => {
  calls.length = 0
  asked = o.asked ?? {}
  focus = o.focus ?? true
  focusAfterPrompt = o.focusAfterPrompt
  useOnboarding.setState({ consent: true, perms: { screen: 'not-determined', accessibility: 'denied', automation: 'unknown', external: false, at: 0 }, asked: {} })
}

describe('one click, one macOS window (onboarding/store.ts runAction)', () => {
  for (const [action, kind] of [['allow-screen', 'screen'], ['open-accessibility', 'accessibility']] as const) {
    test(`${action}, first ask: macOS's dialog takes focus, so miyagi opens no pane on top of it`, async () => {
      reset({ focusAfterPrompt: false })
      await runAction(action)
      assert.deepEqual(channels(), ['onboarding:asked', 'onboarding:prompt'])
      assert.equal(calls[1][1], kind)
    })

    test(`${action}, first ask, but no dialog came up (focus stayed): the pane opens, as before`, async () => {
      reset({ focusAfterPrompt: true })
      await runAction(action)
      assert.deepEqual(channels(), ['onboarding:asked', 'onboarding:prompt', 'permissions:open'])
      assert.equal(calls[2][1], kind)
    })

    test(`${action}, asked before this launch: no dialog will come, the pane opens at once`, async () => {
      reset({ asked: { [kind]: true }, focusAfterPrompt: true })
      const t = Date.now()
      await runAction(action)
      assert.deepEqual(channels(), ['onboarding:asked', 'onboarding:prompt', 'permissions:open'])
      assert.ok(Date.now() - t < 300, 'no wait for a dialog that macOS will not show')
    })

    test(`${action} from a window without focus (the overlay's recovery card): the pane opens, as before`, async () => {
      reset({ focus: false, focusAfterPrompt: false })
      await runAction(action)
      assert.deepEqual(channels(), ['onboarding:asked', 'onboarding:prompt', 'permissions:open'])
    })
  }

  test('an older main with no onboarding:asked: treated as asked, so the pane always opens', async () => {
    reset({ focusAfterPrompt: false })
    oldMain = true
    try {
      await runAction('allow-screen')
    } finally {
      oldMain = false
    }
    assert.ok(channels().includes('permissions:open'))
  })

  test('lostFocus resolves early on a loss and false after the grace', async () => {
    let f = true
    setTimeout(() => (f = false), 30)
    assert.equal(await lostFocus(500, () => f, 5), true)
    assert.equal(await lostFocus(40, () => true, 5), false)
  })
})

describe('Screen Recording, asked: macOS offers Quit & Reopen; Later is fine (a fresh process sees the switch)', () => {
  test('the watching row says so, in 12 words or fewer once the word is dropped', () => {
    const rows = deriveRows({ perms: { screen: 'denied', accessibility: 'granted', automation: 'unknown', external: false, at: 0 }, asked: { screen: 1 }, installing: false, connected: true })
    const screen = rows.find((r) => r.id === 'screen')!
    assert.equal(screen.detail, SCREEN_WATCHING)
    assert.match(screen.detail, /choose Later\.$/)
    assert.ok(screen.detail.replace(/^Watching\. /, '').split(/\s+/).length <= 12)
  })
})

describe('Accessibility can be put off (MIC-171; macOS 27.3 moved control of other apps to a new setting)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { canSkip } = require('../src/renderer/src/features/onboarding/steps') as typeof import('../src/renderer/src/features/onboarding/steps')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { summarize } = require('../src/renderer/src/features/onboarding/rowsDerive') as typeof import('../src/renderer/src/features/onboarding/rowsDerive')
  const rowsFor = (accessibility: 'granted' | 'denied', relaunch?: Array<'accessibility'>) =>
    deriveRows({ perms: { screen: 'granted', accessibility, automation: 'unknown', external: false, at: 0, relaunch }, asked: {}, installing: false, connected: true })

  test('the Accessibility step offers Skip for now while it is off, never once it is on or only a restart is left', () => {
    assert.equal(canSkip(rowsFor('denied').find((r) => r.id === 'accessibility')!), true)
    assert.equal(canSkip(rowsFor('granted').find((r) => r.id === 'accessibility')!), false)
    assert.equal(canSkip(rowsFor('denied', ['accessibility']).find((r) => r.id === 'accessibility')!), false)
    assert.equal(canSkip(rowsFor('denied').find((r) => r.id === 'screen')!), false, 'Screen Recording is never skipped')
  })

  test('a skipped step does not keep Start learning off', () => {
    const rows = deriveRows({ perms: { screen: 'denied', accessibility: 'granted', automation: 'unknown', external: false, at: 0 }, asked: {}, installing: false, connected: true })
    assert.equal(summarize(rows).canStart, false)
    assert.equal(summarize(rows, ['screen']).canStart, true)
    assert.equal(summarize(rows, ['screen']).allOk, false, 'still not all green')
  })

  test('Accessibility off never keeps Start learning off: it is asked for at the first point (MIC-171)', () => {
    const sum = summarize(rowsFor('denied'))
    assert.equal(sum.canStart, true)
    assert.equal(sum.allOk, false)
  })

  test('setup walks Screen Recording but not Accessibility on a Mac', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { stepOrder } = require('../src/renderer/src/features/onboarding/steps') as typeof import('../src/renderer/src/features/onboarding/steps')
    assert.deepEqual(stepOrder('mac'), ['screen', 'companion', 'engine'])
    assert.deepEqual(stepOrder('win'), ['companion', 'engine'])
  })
})

describe('Screen Recording row: macOS re-asks monthly, and the row says so once on (MIC-200)', () => {
  test('the on row', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SCREEN_ON } = require('../src/renderer/src/features/onboarding/rowsDerive') as typeof import('../src/renderer/src/features/onboarding/rowsDerive')
    assert.match(SCREEN_ON, /once a month/)
    assert.ok(SCREEN_ON.split(/\s+/).length <= 12)
  })
})

describe('Accessibility at first use: the card asks once as a lesson starts (store.ts firstPointCheck)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const store = require('../src/renderer/src/features/onboarding/store') as typeof import('../src/renderer/src/features/onboarding/store')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { recoveryTitle, recoveryBody } = require('../src/renderer/src/features/onboarding/recoveryCopy') as typeof import('../src/renderer/src/features/onboarding/recoveryCopy')
  const perms = (accessibility: 'granted' | 'denied' | 'unknown') => ({ screen: 'granted' as const, accessibility, automation: 'unknown' as const, external: false, at: 0 })
  const setLesson = (on: boolean): void => useLesson.setState({ lesson: on ? ({ id: 'l1' } as never) : undefined, stepId: on ? 's1' : undefined } as never)
  const fresh = (): void => {
    store.resetFirstPoint()
    store.closeRecovery()
    setLesson(false)
    useOnboarding.setState({ recovery: undefined, skipped: [], perms: perms('denied') })
  }

  const asOverlay = <T>(fn: () => T): T => {
    const loc = g.location as { hash: string }
    const was = loc.hash
    loc.hash = '#/overlay'
    try {
      return fn()
    } finally {
      loc.hash = was
    }
  }

  test('only the overlay hosts it: the setup window never opens the card', () => {
    fresh()
    setLesson(true)
    store.firstPointCheck()
    assert.equal(useOnboarding.getState().recovery, undefined)
  })

  test('in the overlay: no lesson, no card; a lesson step with Accessibility off, the card, once per launch', () => {
    fresh()
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined, 'no lesson yet')
    setLesson(true)
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery?.why, 'first')
    assert.equal(useOnboarding.getState().recovery?.kind, 'accessibility')
    asOverlay(() => store.closeRecovery())
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined, 'asked once per launch')
  })

  test('never when it is on, when miyagi cannot tell, or when the learner chose to go on without it', () => {
    for (const st of [{ perms: perms('granted') }, { perms: perms('unknown') }, { perms: perms('denied'), skipped: ['accessibility' as const] }]) {
      fresh()
      useOnboarding.setState(st)
      setLesson(true)
      asOverlay(() => store.firstPointCheck())
      assert.equal(useOnboarding.getState().recovery, undefined, JSON.stringify(st))
    }
  })

  test('the card copy: one line why, and the way to go on without it', () => {
    assert.equal(recoveryTitle({ kind: 'accessibility', why: 'first' }), 'Let miyagi point at buttons')
    assert.match(recoveryBody({ kind: 'accessibility', why: 'first' }), /keep going without pointing/)
    assert.ok(recoveryBody({ kind: 'accessibility', why: 'first' }).split(/\s+/).length <= 12)
    assert.equal(recoveryTitle({ kind: 'accessibility', why: 'dropped' }), 'Accessibility was turned off')
  })

  // MIC-200: an update can drop a grant (main's hint 'reset': on under an earlier build, off now). A launch reads it that
  // way from the start, so the in-lesson granted -> denied check never fires: the lesson's first step says it instead.
  const dropped = (screen: 'granted' | 'denied', accessibility: 'granted' | 'denied', hint: Record<string, string>) => ({ screen, accessibility, automation: 'unknown' as const, external: false, at: 0, hint })

  test('after an update drops Screen Recording: "Check permissions again", once per launch', () => {
    fresh()
    useOnboarding.setState({ perms: dropped('denied', 'granted', { screen: 'reset' }) as never })
    setLesson(true)
    asOverlay(() => store.firstPointCheck())
    const rec = useOnboarding.getState().recovery
    assert.equal(rec?.kind, 'screen')
    assert.equal(rec?.why, 'update')
    assert.equal(recoveryTitle(rec!), 'Check permissions again')
    assert.match(recoveryBody(rec!), /Screen Recording.*after an update/)
    asOverlay(() => store.closeRecovery())
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined, 'once per launch')
  })

  test('both dropped: Screen Recording first, then Accessibility gets the update card, not the first-use one', () => {
    fresh()
    useOnboarding.setState({ perms: dropped('denied', 'denied', { screen: 'reset', accessibility: 'reset' }) as never })
    setLesson(true)
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery?.kind, 'screen')
    asOverlay(() => store.closeRecovery())
    asOverlay(() => store.firstPointCheck())
    assert.deepEqual([useOnboarding.getState().recovery?.kind, useOnboarding.getState().recovery?.why], ['accessibility', 'update'])
    asOverlay(() => store.closeRecovery())
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined, 'no first-use card after it')
  })

  test('no update card when the grant reads on, or when the learner went on without Accessibility', () => {
    fresh()
    useOnboarding.setState({ perms: dropped('granted', 'granted', { screen: 'reset' }) as never })
    setLesson(true)
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined)
    fresh()
    useOnboarding.setState({ perms: dropped('granted', 'denied', { accessibility: 'reset' }) as never, skipped: ['accessibility'] })
    setLesson(true)
    asOverlay(() => store.firstPointCheck())
    assert.equal(useOnboarding.getState().recovery, undefined)
  })
})

describe('Screen Recording on: the setup step shows what miyagi sees (MIC-199, ScreenPreview.tsx)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { previewSrc, PREVIEW_CAPTION } = require('../src/renderer/src/features/onboarding/screenPreviewSrc') as typeof import('../src/renderer/src/features/onboarding/screenPreviewSrc')
  test('only a PNG data URL from main is drawn', () => {
    const png = 'data:image/png;base64,' + 'A'.repeat(40)
    assert.equal(previewSrc(png), png)
    for (const bad of [undefined, null, '', 'data:image/png;base64,', 'https://example.com/x.png', 'data:text/html;base64,AAAA', 42]) assert.equal(previewSrc(bad), undefined, String(bad))
  })
  test('the caption is one short line', () => {
    assert.ok(PREVIEW_CAPTION.split(/\s+/).length <= 8)
  })
})

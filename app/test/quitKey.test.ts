// G13 (demo test 1): the global quit key asks on the island first; a second press within 2 s quits.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { asksFirst, CONFIRM_MS, createQuitGate, createQuitKey, SHOWN_MS } from '../src/main/features/quitKey/gate'
import { askDrawn, askMs, quitAskText } from '../src/renderer/src/features/quit-confirm/text'

test('one press asks, it never quits', () => {
  const g = createQuitGate()
  assert.equal(g.press(1000), 'confirm')
  assert.equal(g.armedUntil(), 1000 + CONFIRM_MS)
})

test('a second press within 2 s quits', () => {
  const g = createQuitGate()
  g.press(1000)
  assert.equal(g.press(1000 + CONFIRM_MS - 1), 'quit')
})

test('a second press after 2 s asks again', () => {
  const g = createQuitGate()
  g.press(1000)
  assert.equal(g.press(1000 + CONFIRM_MS), 'confirm')
  assert.equal(g.press(1000 + CONFIRM_MS + 500), 'quit')
})

test('after a quit, the next press asks again', () => {
  const g = createQuitGate()
  g.press(0)
  g.press(100)
  assert.equal(g.press(200), 'confirm')
})

test('asks only when the island can show it', () => {
  assert.equal(asksFirst({ overlayVisible: true, overlaysHidden: false }), true)
  assert.equal(asksFirst({ overlayVisible: false, overlaysHidden: false }), false)
  assert.equal(asksFirst({ overlayVisible: true, overlaysHidden: true }), false)
})

test('the ask names the real quit key, from common/shortcuts', () => {
  assert.equal(quitAskText(true), 'Press ⌃⌥Q again to quit')
  assert.equal(quitAskText(false), 'Press Alt+Q again to quit')
  assert.ok(quitAskText(true).split(' ').length <= 12)
})

test('askMs keeps main payload sane', () => {
  assert.equal(askMs({ ms: 2000 }), 2000)
  assert.equal(askMs({ ms: 99999 }), 5000)
  assert.equal(askMs({ ms: -1 }), 0)
  assert.equal(askMs(null), 0)
  assert.equal(askMs('x'), 0)
})

test('main routes the quit key through the ask; the menu Quit is untouched', () => {
  const index = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')
  assert.match(index, /globalShortcut\.register\(quitKey, \(\) => pressQuitKey\(quitKey\)\)/)
  const launch = readFileSync(join(__dirname, '../src/main/features/launch.ts'), 'utf8')
  assert.match(launch, /quitFor\("the menu bar item's Quit miyagi"/)
})

/** The flow with a hand-run clock and timers. */
function rig(canAsk = true) {
  let t = 1000
  const timers: { at: number; fn: () => void; id: number }[] = []
  let next = 0
  const quits: string[] = []
  const asks: number[] = []
  const key = createQuitKey({
    now: () => t,
    canAsk: () => canAsk,
    ask: (ms) => asks.push(ms),
    quit: (why) => quits.push(why),
    setTimer: (fn, ms) => {
      const id = ++next
      timers.push({ at: t + ms, fn, id })
      return id
    },
    clearTimer: (id) => {
      const i = timers.findIndex((x) => x.id === id)
      if (i >= 0) timers.splice(i, 1)
    }
  })
  const advance = (ms: number): void => {
    t += ms
    for (const x of timers.filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(x), 1)
      x.fn()
    }
  }
  return { key, quits, asks, advance, timers }
}

test('no ack from the island: the first press quits once SHOWN_MS is up', () => {
  const r = rig()
  r.key.press()
  assert.deepEqual(r.asks, [CONFIRM_MS])
  assert.deepEqual(r.quits, [])
  r.advance(SHOWN_MS - 1)
  assert.deepEqual(r.quits, [])
  r.advance(1)
  assert.deepEqual(r.quits, ['unseen'])
})

test('ack from the island: no quit, it waits for the second press', () => {
  const r = rig()
  r.key.press()
  r.advance(100)
  r.key.shown()
  r.advance(CONFIRM_MS - 200)
  assert.deepEqual(r.quits, [])
  r.key.press()
  assert.deepEqual(r.quits, ['twice'])
  assert.equal(r.timers.length, 0)
})

test('ack, then no second press: the next press asks again, and needs its own ack', () => {
  const r = rig()
  r.key.press()
  r.key.shown()
  r.advance(CONFIRM_MS + 1)
  r.key.press()
  assert.equal(r.asks.length, 2)
  r.advance(SHOWN_MS)
  assert.deepEqual(r.quits, ['unseen'])
})

test('a quick second press before any ack still quits once', () => {
  const r = rig()
  r.key.press()
  r.advance(50)
  r.key.press()
  r.advance(SHOWN_MS)
  assert.deepEqual(r.quits, ['twice'])
})

test('the island cannot ask: one press quits', () => {
  const r = rig(false)
  r.key.press()
  assert.deepEqual(r.quits, ['once'])
  assert.deepEqual(r.asks, [])
})

test('the ask counts as drawn only when the island is ours and no notch app is open', () => {
  assert.equal(askDrawn({ islandVisible: true, otherOpen: false }), true)
  assert.equal(askDrawn({ islandVisible: false, otherOpen: false }), false)
  assert.equal(askDrawn({ islandVisible: true, otherOpen: true }), false)
})

test('main listens for the ack; the page sends it only when drawn', () => {
  const main = readFileSync(join(__dirname, '../src/main/features/quitKey.ts'), 'utf8')
  assert.match(main, /c\.handle\('quit:shown', \(\) => key\.shown\(\)\)/)
  const page = readFileSync(join(__dirname, '../src/renderer/src/features/quit-confirm/index.tsx'), 'utf8')
  assert.match(page, /if \(drawn\) ackShown\(\)/)
  assert.match(page, /b\.visible && b\.mode === 'quit-confirm'/)
})

test('quitting another way during the wait: the timer never quits', () => {
  const r = rig()
  r.key.press()
  r.key.stop()
  r.advance(SHOWN_MS * 2)
  assert.deepEqual(r.quits, [])
  r.key.press()
  r.key.shown()
  assert.deepEqual(r.quits, [])
  assert.equal(r.asks.length, 1)
})

test('after a quit, more presses do nothing: quit is called once', () => {
  const r = rig()
  r.key.press()
  r.key.press()
  r.key.press()
  r.advance(SHOWN_MS * 2)
  r.key.press()
  assert.deepEqual(r.quits, ['twice'])
})

test('after an unseen quit, a press does nothing', () => {
  const r = rig()
  r.key.press()
  r.advance(SHOWN_MS)
  r.key.press()
  assert.deepEqual(r.quits, ['unseen'])
})

test('main stops the quit key on before-quit', () => {
  const main = readFileSync(join(__dirname, '../src/main/features/quitKey.ts'), 'utf8')
  assert.match(main, /c\.app\.on\('before-quit', \(\) => key\.stop\(\)\)/)
})

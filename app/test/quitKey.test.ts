// G13 (demo test 1): the global quit key asks on the island first; a second press within 2 s quits.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { asksFirst, CONFIRM_MS, createQuitGate } from '../src/main/features/quitKey/gate'
import { askMs, quitAskText } from '../src/renderer/src/features/quit-confirm/text'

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

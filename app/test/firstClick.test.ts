// G5 (demo test 1): the click catcher under the island. Pure parts: when it catches, the box it covers, the point it hands on.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { catchBox, firstClickOn, FORWARD, sameBox, toOverlay, type CatchState } from '../src/main/features/firstClick/catcher'

// The "Before you start" sheet from island.log, 05:14:38: 567,0,594x215 in the notch.
const sheet = { x: 567, y: 0, w: 594, h: 215 }
const on: CatchState = { visible: true, hidden: false, passing: false, away: false, muted: false, coexist: false, shown: true, island: sheet }

test('an open sheet is caught over its whole box', () => {
  assert.deepEqual(catchBox(on), sheet)
})

test('the button the demo clicked (1040,180) is inside the caught box', () => {
  const b = catchBox(on)!
  assert.ok(1040 >= b.x && 1040 < b.x + b.w && 180 >= b.y && 180 < b.y + b.h)
})

test('nothing is caught when the overlay must stay click-through', () => {
  for (const k of ['hidden', 'passing', 'away', 'muted', 'coexist'] as const) assert.equal(catchBox({ ...on, [k]: true }), undefined, k)
  assert.equal(catchBox({ ...on, visible: false }), undefined)
  assert.equal(catchBox({ ...on, shown: false }), undefined)
})

test('a fractional island is inset to whole points, never wider than drawn', () => {
  const b = catchBox({ ...on, island: { x: 733.5, y: 0.4, w: 261, h: 32 } })!
  assert.deepEqual(b, { x: 734, y: 1, w: 260, h: 31 })
})

test('a tiny or broken box catches nothing', () => {
  assert.equal(catchBox({ ...on, island: { x: 10, y: 10, w: 2, h: 40 } }), undefined)
  assert.equal(catchBox({ ...on, island: { x: NaN, y: 0, w: 100, h: 40 } }), undefined)
})

test('sameBox', () => {
  assert.equal(sameBox(sheet, { ...sheet }), true)
  assert.equal(sameBox(sheet, { ...sheet, h: 216 }), false)
  assert.equal(sameBox(undefined, undefined), true)
  assert.equal(sameBox(sheet, undefined), false)
})

test('a press in the catcher lands at the same screen point in the overlay', () => {
  // Catcher at the sheet, overlay at the display origin: page point (473,180) is screen (1040,180).
  assert.deepEqual(toOverlay({ x: 567, y: 0 }, { x: 0, y: 0 }, { x: 473, y: 180 }), { x: 1040, y: 180 })
  // A second display to the left: the overlay starts at -1440.
  assert.deepEqual(toOverlay({ x: -900, y: 20 }, { x: -1440, y: 0 }, { x: 10.4, y: 5 }), { x: 550, y: 25 })
})

test('only press, release and move are handed on (no wheel)', () => {
  assert.deepEqual([...FORWARD].sort(), ['mouseDown', 'mouseMove', 'mouseUp'])
})

test('the catcher never takes focus or activates miyagi', () => {
  const src = readFileSync(join(__dirname, '../src/main/features/firstClick/window.ts'), 'utf8')
  assert.match(src, /focusable: false/)
  assert.match(src, /showInactive\(\)/)
  assert.doesNotMatch(src, /\.focus\(|app\.focus|\.show\(\)/)
})

test('the switch is off unless MIYAGI_FIRST_CLICK=1', () => {
  assert.equal(firstClickOn({}), false)
  for (const v of ['0', '', 'true', 'yes', ' 1']) assert.equal(firstClickOn({ MIYAGI_FIRST_CLICK: v }), false, v)
  assert.equal(firstClickOn({ MIYAGI_FIRST_CLICK: '1' }), true)
})

test('switch off: the catcher is never created, the poll does nothing with it', () => {
  const src = readFileSync(join(__dirname, '../src/main/features/overlay-raise.ts'), 'utf8')
  // The only createCatcher call sits behind the switch, and every use is optional-chained.
  assert.equal(src.match(/createCatcher\(/g)?.length, 1)
  assert.match(src, /const catcher = firstClickOn\(\) \? createCatcher\(\{[^}]*\}\) : undefined/)
  assert.doesNotMatch(src, /catcher\.(sync|destroy)\(/)
  assert.match(src, /catcher\?\.sync\(\s*catchBox\(/)
  // The window is made only inside createCatcher (lazily, on its first sync), nowhere else in the lane.
  const win = readFileSync(join(__dirname, '../src/main/features/firstClick/window.ts'), 'utf8')
  assert.equal(win.match(/new BrowserWindow\(/g)?.length, 1)
  assert.doesNotMatch(readFileSync(join(__dirname, '../src/main/features/firstClick/catcher.ts'), 'utf8'), /BrowserWindow/)
})

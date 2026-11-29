/**
 * Settings > Island (tester, Nov 28: "In the notch" showed on a Mac without a notch; MIC-106). The row judges the
 * island's display (main's layout.notch.island, the overlay's = the main display), never the Settings window's, and
 * offers "In the notch" only when the notch helper read a notch there (the only time main puts the island in it).
 * Main's islandFact turns the helper's reads + Electron's built-in flag into that fact. Pure, offline.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { islandAnchor, islandFact, stageNotch } from '../src/common/notch'
import { islandPlaces, NO_NOTCH_CAPTION, NOTCH_ELSEWHERE_CAPTION } from '../src/renderer/src/features/settings/islandPlace'
import { findableOn, searchSettings, type Findable } from '../src/renderer/src/features/settings/local'

const values = (o: ReturnType<typeof islandPlaces>): string[] => o.options.map((p) => p.value)
const words = (s: string): number => s.split(/\s+/).length

// The helper's layouts as main's notch service returns them (only the two fields islandFact reads).
const readNotch = { hasNotch: true, known: true }
const readPlain = { hasNotch: false, known: true }
const notRead = { hasNotch: false, known: false }

describe('islandFact: what main tells Settings about the main display', () => {
  test('a notched MacBook, read: a notch', () => {
    assert.deepEqual(islandFact({ internal: true }, readNotch), { hasNotch: true, known: true })
  })
  test('a Mac without a notch, read: no notch, known', () => {
    assert.deepEqual(islandFact({ internal: true }, readPlain), { hasNotch: false, known: true })
  })
  test('built-in display the helper has not read: not known (no notch would be a guess)', () => {
    assert.deepEqual(islandFact({ internal: true }, notRead), { hasNotch: false, known: false })
    assert.deepEqual(islandFact({ internal: true }, undefined), { hasNotch: false, known: false })
    // An older main or a display Electron can't classify: treated as built-in.
    assert.deepEqual(islandFact({}, undefined), { hasNotch: false, known: false })
  })
  test('lid closed on an external monitor: no notch, known even without the helper', () => {
    assert.deepEqual(islandFact({ internal: false }, notRead), { hasNotch: false, known: true })
    assert.deepEqual(islandFact({ internal: false }, undefined, []), { hasNotch: false, known: true })
  })
  test('external main display beside a notched MacBook: no notch here, one elsewhere', () => {
    assert.deepEqual(islandFact({ internal: false }, readPlain, [readNotch]), { hasNotch: false, known: true, elsewhere: true })
    // The MacBook not read yet: no claim about it.
    assert.deepEqual(islandFact({ internal: false }, readPlain, [notRead, undefined]), { hasNotch: false, known: true })
  })
  test('a notched MacBook as main display with an external beside it: the notch counts, the external does not', () => {
    assert.deepEqual(islandFact({ internal: true }, readNotch, [readPlain]), { hasNotch: true, known: true })
  })
  test('the fact never offers a notch main would not use: known notch is exactly when islandAnchor says notch', () => {
    const display = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 32, width: 1512, height: 950 } }
    const info = { id: 1, frame: { x: 0, y: 0, w: 1512, h: 982 }, visible: { x: 0, y: 0, w: 1512, h: 950 }, safeTop: 32, auxLeft: 662, auxRight: 662, scale: 2, builtin: true }
    assert.equal(islandAnchor(display, { mac: true, pref: 'notch', known: true, info }).place, 'notch')
    assert.equal(islandAnchor(display, { mac: true, pref: 'notch', known: false }).place, 'below')
    assert.equal(islandAnchor(display, { mac: true, pref: 'notch', known: true }).place, 'below')
  })
})

describe('Settings: island place follows the island display', () => {
  test('a notch (read): both places as a control, the pref selected', () => {
    const o = islandPlaces({ hasNotch: true, known: true }, 'below')
    assert.deepEqual(values(o), ['notch', 'below'])
    assert.equal(o.value, 'below')
    assert.equal(o.fixed, false)
    assert.equal(o.why, undefined)
  })
  test('no notch (known): only below the menu bar, as plain text, with a short reason', () => {
    const o = islandPlaces({ hasNotch: false, known: true }, 'notch')
    assert.deepEqual(values(o), ['below'])
    assert.equal(o.value, 'below')
    assert.ok(o.fixed)
    assert.equal(o.why, NO_NOTCH_CAPTION)
    assert.ok(words(NO_NOTCH_CAPTION) <= 12)
  })
  test('external main display, notch on the MacBook: says why miyagi is not in it', () => {
    const o = islandPlaces({ hasNotch: false, known: true, elsewhere: true }, 'notch')
    assert.deepEqual(values(o), ['below'])
    assert.equal(o.why, NOTCH_ELSEWHERE_CAPTION)
    assert.ok(words(NOTCH_ELSEWHERE_CAPTION) <= 12)
  })
  test('not known: below as plain text, no "no notch" claim, and never "Moving miyagi" forever', () => {
    // Main never puts the island in a notch it hasn't read, so "In the notch" could not act (Eyuel's Nov 28 bug).
    const o = islandPlaces({ hasNotch: false, known: false }, 'notch')
    assert.deepEqual(values(o), ['below'])
    assert.equal(o.value, 'below')
    assert.ok(o.fixed)
    assert.equal(o.why, undefined)
  })
  test('no island info yet (before the first layout, an older main): same as not known', () => {
    assert.deepEqual(values(islandPlaces(undefined, 'notch')), ['below'])
  })
  test('Settings on another display: only the island display counts', () => {
    // The Settings window sits on a notchless external display; the island is on the notched built-in one.
    const layout = { hasNotch: false, known: true, island: { hasNotch: true, known: true } }
    assert.deepEqual(values(islandPlaces(layout.island, 'notch')), ['notch', 'below'])
    // And the other way round: Settings on the notched display, the island on a notchless main display.
    const other = { hasNotch: true, known: true, island: { hasNotch: false, known: true, elsewhere: true } }
    assert.deepEqual(values(islandPlaces(other.island, 'notch')), ['below'])
  })
  test('the row renders a fixed offer as plain text, not a one-choice control', () => {
    const src = readFileSync(new URL('../src/renderer/src/features/settings/sections/General.tsx', import.meta.url), 'utf8')
    const row = src.slice(src.indexOf('export function IslandRow'), src.indexOf('export function General('))
    assert.match(row, /offer\.fixed \? \(\s*<Plain>/)
    assert.match(row, /caption=\{offer\.fixed \? offer\.why/)
  })
})

describe('the browser stage: ?island= for the MIC-106 shots', () => {
  test('default is the stage notch, known; each case maps to its fact', () => {
    assert.deepEqual(stageNotch(null, 1440).island, { hasNotch: true, known: true })
    assert.deepEqual(stageNotch('fake', 1440).island, { hasNotch: false, known: true })
    assert.deepEqual(stageNotch(null, 1440, 'none').island, { hasNotch: false, known: true })
    assert.deepEqual(stageNotch(null, 1440, 'elsewhere').island, { hasNotch: false, known: true, elsewhere: true })
    assert.deepEqual(stageNotch(null, 1440, 'unknown').island, { hasNotch: false, known: false })
  })
})

describe('Windows: the island row is Mac only, search too', () => {
  const items: Findable[] = [
    { id: 'island', panel: 'general', label: 'Island', caption: 'In the notch or below the menu bar.', keywords: 'notch', macOnly: true },
    { id: 'theme', panel: 'general', label: 'Theme', keywords: 'dark light' }
  ]
  test('a Mac finds it, Windows does not', () => {
    assert.deepEqual(searchSettings(findableOn(items, true), 'notch').map((i) => i.id), ['island'])
    assert.deepEqual(searchSettings(findableOn(items, false), 'notch'), [])
    assert.deepEqual(findableOn(items, false).map((i) => i.id), ['theme'])
  })
  test('the real index marks the island row Mac only', () => {
    const src = readFileSync(new URL('../src/renderer/src/features/settings/rows.tsx', import.meta.url), 'utf8')
    assert.match(src, /id: 'island'[^\n]*macOnly: true/)
  })
})

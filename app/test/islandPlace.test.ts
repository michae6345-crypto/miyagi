/**
 * Settings > Island (tester, Nov 28: "In the notch" showed on a Mac without a notch). The row judges the island's display
 * (main's layout.notch.island, the overlay's), never the Settings window's, and says "no notch" only when the notch
 * helper really read that display. Pure, offline.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { islandPlaces, NO_NOTCH_CAPTION } from '../src/renderer/src/features/settings/islandPlace'

const values = (o: ReturnType<typeof islandPlaces>): string[] => o.options.map((p) => p.value)

describe('Settings: island place follows the island display', () => {
  test('no notch (known): only below the menu bar, selected, with a short reason', () => {
    const o = islandPlaces({ hasNotch: false, known: true }, 'notch')
    assert.deepEqual(values(o), ['below'])
    assert.equal(o.value, 'below')
    assert.ok(o.noNotch)
    assert.ok(NO_NOTCH_CAPTION.split(/\s+/).length <= 12)
  })
  test('a notch (known): both places, the pref selected', () => {
    const o = islandPlaces({ hasNotch: true, known: true }, 'below')
    assert.deepEqual(values(o), ['notch', 'below'])
    assert.equal(o.value, 'below')
  })
  test('not known (helper not read yet, or failed): hasNotch false is a guess, both places', () => {
    const o = islandPlaces({ hasNotch: false, known: false }, 'notch')
    assert.deepEqual(values(o), ['notch', 'below'])
    assert.equal(o.value, 'notch')
    assert.ok(!o.noNotch)
  })
  test('no island info (browser stage, an older main): both places', () => {
    assert.deepEqual(values(islandPlaces(undefined, 'notch')), ['notch', 'below'])
  })
  test('Settings on another display: only the island display counts', () => {
    // The Settings window sits on a notchless external display; the island is on the notched built-in one.
    const layout = { hasNotch: false, known: true, island: { hasNotch: true, known: true } }
    assert.deepEqual(values(islandPlaces(layout.island, 'notch')), ['notch', 'below'])
    // And the other way round: Settings on the notched display, the island on a notchless main display.
    const other = { hasNotch: true, known: true, island: { hasNotch: false, known: true } }
    assert.deepEqual(values(islandPlaces(other.island, 'notch')), ['below'])
  })
})

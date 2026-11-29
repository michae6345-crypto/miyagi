/** Settings: light / dark is easy to find (Eyuel, Nov 28: "light mode was hard to find"). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { searchSettings, type Findable } from '../src/renderer/src/features/settings/local'

// rows.tsx pulls in React and the stores; read the theme row's words from the source instead of importing it.
const src = readFileSync(new URL('../src/renderer/src/features/settings/rows.tsx', import.meta.url), 'utf8')
const block = src.slice(src.indexOf("id: 'theme'"), src.indexOf("id: 'text-size'"))
const field = (name: string): string => new RegExp(`${name}: '([^']*)'`).exec(block)?.[1] ?? ''
const theme: Findable = { id: 'theme', panel: 'appearance', label: field('label'), caption: field('caption'), keywords: field('keywords') }
const others: Findable[] = [
  { id: 'text-size', panel: 'appearance', label: 'Text size', caption: 'Scales the home window and its pages.', keywords: 'font zoom appearance' },
  { id: 'island', panel: 'general', label: 'Island', caption: 'In the notch or below the menu bar.', keywords: 'notch pill place' }
]

test('the theme row is found first for light, dark, theme, appearance and the ways people ask', () => {
  assert.equal(theme.label, 'Theme')
  // Ties keep the list's order: the theme row comes before the other Appearance rows in SETTINGS.
  assert.ok(src.indexOf("id: 'theme'") < src.indexOf("id: 'text-size'"))
  for (const q of ['light', 'dark', 'theme', 'appearance', 'light mode', 'dark mode', 'night', 'colors']) {
    assert.equal(searchSettings([theme, ...others], q)[0]?.id, 'theme', q)
  }
})

test('its caption names both modes, short and calm', () => {
  assert.match(theme.caption ?? '', /light/i)
  assert.match(theme.caption ?? '', /dark/i)
  assert.ok((theme.caption ?? '').split(/\s+/).length <= 12)
})

test('Appearance stays the first group of General, theme its first row, the island row where it was', () => {
  const panels = readFileSync(new URL('../src/renderer/src/features/settings/v4/Panels.tsx', import.meta.url), 'utf8')
  const general = panels.slice(panels.indexOf('export function General4'))
  const groups = [...general.matchAll(/<Group label="([^"]+)">/g)].map((m) => m[1])
  assert.equal(groups[0], 'Appearance')
  const appearance = general.slice(general.indexOf('<Group label="Appearance">'), general.indexOf('<Group label="Startup">'))
  assert.match(appearance.trim().split('\n')[1] ?? '', /id="theme"/)
  // The theme row shows its caption (no empty override).
  assert.doesNotMatch(appearance, /id="theme" caption=""/)
  const startup = general.slice(general.indexOf('<Group label="Startup">'), general.indexOf('</Group>', general.indexOf('<Group label="Startup">')))
  assert.match(startup, /<IslandRow/)
})

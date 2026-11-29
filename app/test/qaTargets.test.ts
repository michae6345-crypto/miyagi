/**
 * Playwright QA leftovers, rechecked on Nov 28 (MIC-62, MIC-60):
 *   - every Hide button is at least 24 x 24 to click (the spotlight caption's was 20 x 20)
 *   - the lesson panel's Copy chip reads at 4.5:1 or better in light (its label ink was 4.25:1 over the code well)
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { themeCss } from '../src/renderer/src/core/theme'

const SRC = join(__dirname, '..', 'src', 'renderer', 'src')
const read = (p: string): string => readFileSync(join(SRC, p), 'utf8')

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : []
  })
}

describe('hit targets (MIC-62)', () => {
  test('the Hide button never draws a hit area under 24 px', () => {
    // Read as text: the module pulls in the bridge, which needs a window.
    const h = read('features/drawer/hideOverlays.tsx')
    assert.match(h, /export const MIN_HIT = 24\b/)
    assert.match(h, /const box = Math\.max\(MIN_HIT, size\)/)
    assert.match(h, /width: box, height: box/)
  })
  test('every HideButton call site asks for at least 24 px, as a number', () => {
    // Call sites only: the component's own file (its doc comment names the tag) is not one.
    const uses = tsxFiles(SRC)
      .filter((f) => !f.endsWith('hideOverlays.tsx'))
      .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<HideButton\b([^>]*)\/>/g)].map((m) => ({ f, attrs: m[1] })))
    assert.ok(uses.length >= 2, 'expected the spotlight and setup gate Hide buttons')
    for (const { f, attrs } of uses) {
      const raw = attrs.match(/size=\{([^}]*)\}/)?.[1]
      if (raw !== undefined) assert.match(raw, /^\d+$/, `${f}: HideButton size={${raw}} should be a number literal`)
      const size = Number(raw ?? 32)
      assert.ok(size >= 24, `${f}: HideButton size ${size}`)
    }
  })
  test('a bleed only moves the layout box: the hit area (width and height) is still the full box', () => {
    const h = read('features/drawer/hideOverlays.tsx')
    assert.match(h, /margin: bleed \? -bleed : undefined/)
    assert.doesNotMatch(h, /width: box - |height: box - /)
  })
  test('the spotlight caption keeps its one-line height: a 24 px hit area that takes 20 px of the row', () => {
    assert.match(read('features/spotlight/Spotlight.tsx'), /<HideButton size=\{24\} bleed=\{2\} part="spotlight-hide" \/>/)
  })
})

const lum = (c: number[]): number => {
  const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
}
/** The light value of a themed variable from themeCss(), as [r, g, b, a]. */
function light(name: string): number[] {
  const css = themeCss()
  const block = css.slice(css.indexOf(':root[data-appearance="light"]'))
  const m = block.match(new RegExp(`--${name}:\\s*(?:rgba?\\(([^)]+)\\)|#([0-9a-fA-F]{6}))`))
  assert.ok(m, `--${name} not found in the light block`)
  if (m[2]) return [0, 2, 4].map((i) => parseInt(m[2].slice(i, i + 2), 16)).concat(1)
  const p = m[1].split(',').map((s) => Number(s.trim()))
  return [p[0], p[1], p[2], p[3] ?? 1]
}
const over = (top: number[], bg: number[]): number[] => [0, 1, 2].map((i) => top[i] * top[3] + bg[i] * (1 - top[3]))
const ratio = (a: number[], b: number[]): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('light contrast of the lesson panel Copy chip (MIC-60)', () => {
  test('idle, the chip is in the body ink (tone.body), not the label ink', () => {
    const s = read('features/drawer/v2/StepBody.tsx')
    assert.match(s, /color: result === 'idle' \? tone\.body : tone\.text/)
    assert.match(read('features/drawer/v2/ui.tsx'), /body: fill\.keycapText/)
  })
  for (const [where, base] of [
    ['the white panel', [255, 255, 255]],
    ['the cream pane', [246, 246, 243]]
  ] as const) {
    test(`its ink is at least 4.5:1 on the chip over the code well, on ${where}`, () => {
      // The panel, then the code well (s-well), then the chip's own fill (f-button), then the ink (f-keycap-text).
      const bg = over(light('f-button'), over(light('s-well'), [...base]))
      const ink = over(light('f-keycap-text'), bg)
      const r = ratio(ink, bg)
      assert.ok(r >= 4.5, `${r.toFixed(2)}:1`)
    })
  }
})

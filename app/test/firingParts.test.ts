/**
 * diagrams/Firing.tsx `parts` (arch-map, Nov 29). Offline, server-rendered (no DOM):
 *   - WITHOUT parts the markup is byte-identical to the Firing before the hook (a hash of the 1-4-4-1 preview frame from
 *     mock/scenarios/architecture-map.json's stepam1 diagram, reduced motion so every neuron is lit and nothing ticks);
 *   - WITH parts: one transparent rect per element (data-arch-el layer:k, weights:k, weights) on top, the svg marked
 *     data-arch-drawing, elements outside `lit` at DIM, 'weights' lighting every band, `hot` a touch stronger, the hit
 *     rects taking the mouse (role=button, focusable, named from the labels, Enter / Space) only when onPart is given,
 *     and 'weights' (the middle band's ring) never taking it;
 *   - wide: no 588 px cap, the data's labels over the columns and the band instead of "hidden k".
 * Run alone: cd app && node --import tsx --import ./test/setup.mjs --test test/firingParts.test.ts
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Vite-only modules (import.meta.glob scenarios, the feature registry, assets) resolve to small stand-ins.
const dir = mkdtempSync(join(tmpdir(), 'firing-parts-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport const getFeatures = () => []\nexport default ""')
// diagrams/store pulls in cards/panel, which reads import.meta.glob at load: a stand-in that routes nothing.
const STUBS: Record<string, string> = {
  '/src/renderer/src/features/cards/panel.ts': stub(
    'cards-panel.mjs',
    [
      'export const drawerExport = () => undefined',
      'export const panelStore = () => undefined',
      'export const isRouted = () => false',
      'export const panelShown = () => false',
      'export const usePanelShown = () => false',
      'export const useRoutedAway = () => false'
    ].join('\n')
  )
}
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    const r = next(specifier, context)
    const swap = Object.entries(STUBS).find(([end]) => r.url.endsWith(end))
    return swap ? { url: swap[1], shortCircuit: true } : r
  }
})

// A fake bridge and window. Reduced motion: motion's useReducedMotion reads window.matchMedia once, at its first call.
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = { platform: { os: 'darwin', keys: {}, pillTop: 0 }, onEvent: noop, onStatus: noop, on: noop, onFeature: noop, emit: () => {}, ready: () => {}, send: () => {}, invoke: () => Promise.resolve(null) }
g.window = {
  tut,
  location: { search: '', hash: '#/overlay' },
  devicePixelRatio: 2,
  innerWidth: 1440,
  innerHeight: 900,
  addEventListener: () => {},
  removeEventListener: () => {},
  matchMedia: (q: string) => ({ matches: /reduce/.test(q), addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {} })
}
g.document = { documentElement: { dataset: { route: 'overlay' }, classList: { add: () => {}, remove: () => {} } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, querySelector: () => null, hidden: false }
g.location = { search: '' }
// A server render reads every zustand store through useSyncExternalStore's server snapshot (the state at creation):
// render the stores as they are now instead, as the overlay's live render would.
{
  const R = require('react') as { useSyncExternalStore: <T>(s: (cb: () => void) => () => void, get: () => T, server?: () => T) => T }
  const orig = R.useSyncExternalStore
  R.useSyncExternalStore = (s, get) => orig(s, get, get)
}
// tsx compiles .tsx with the classic runtime (React.createElement on the global). The wrapper keeps the props of every
// element rect drawn, so the handlers can be called without a DOM.
type Props = Record<string, unknown> & { onClick?: () => void; onKeyDown?: (e: { key: string; preventDefault: () => void }) => void }
let drawn: Record<string, Props> = {}
g.React = {
  ...React,
  createElement: (type: unknown, props: Props | null, ...kids: unknown[]) => {
    if (type === 'rect' && typeof props?.['data-arch-el'] === 'string') drawn[props['data-arch-el'] as string] = props
    return (React.createElement as (...a: unknown[]) => unknown)(type, props, ...kids)
  }
}

const { Firing } = require('../src/renderer/src/features/diagrams/Firing') as typeof import('../src/renderer/src/features/diagrams/Firing')
const { DIM, networkElements } = require('../src/renderer/src/features/arch-map/types') as typeof import('../src/renderer/src/features/arch-map/types')
type FiringParts = import('../src/renderer/src/features/arch-map/types').FiringParts

type Item = { type: string; payload: { kind?: string; data?: Record<string, unknown> } }
const scenario = JSON.parse(readFileSync(new URL('../mock/scenarios/architecture-map.json', import.meta.url), 'utf8')) as { segments: Record<string, Item[]> }
const data = scenario.segments.stepam1.find((e) => e.type === 'diagram' && e.payload.kind === 'network')?.payload.data as Record<string, unknown>

const render = (props: { parts?: FiringParts } = {}): string => {
  drawn = {}
  return renderToStaticMarkup(React.createElement(Firing, { data, compact: true, ...props }))
}
const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

/** The markup of Firing before the parts hook (2a23735a), stepam1's frame, reduced motion. */
const BEFORE = { length: 6474, sha256: '0beec4604a4df071ab1c41e05f8c7c528cfce2092e596c26a3e5d51f12ef9c45' }

const LABELS = { 'layer:0': 'Input x', 'layer:1': 'Hidden layer 1', weights: 'Weights', 'layer:2': 'Hidden layer 2', 'layer:3': 'Output y' }
const ELEMENTS = networkElements(4)

/** Every element group's opacity, by its data-arch-g name (an element may have several groups: one strength each). */
function strengths(html: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const m of html.matchAll(/<g data-arch-g="([^"]+)" style="opacity:([0-9.]+)/g)) {
    const v = Number(m[2])
    assert.ok(out[m[1]] === undefined || out[m[1]] === v, `${m[1]}: one strength, saw ${out[m[1]]} and ${v}`)
    out[m[1]] = v
  }
  return out
}
const rects = (html: string): { el: string; tag: string }[] => [...html.matchAll(/<rect[^>]*data-arch-el="([^"]+)"[^>]*>/g)].map((m) => ({ el: m[1], tag: m[0] }))
const svgTag = (html: string): string => html.match(/<svg[^>]*>/)?.[0] ?? ''
const num = (tag: string, attr: string): number => Number(tag.match(new RegExp(` ${attr}="([^"]+)"`))?.[1])
const box = (tag: string): { x: number; y: number; w: number; h: number } => ({ x: num(tag, 'x'), y: num(tag, 'y'), w: num(tag, 'width'), h: num(tag, 'height') })
const circlesAt = (html: string, cx: number): string[] => [...html.matchAll(/<circle cx="([0-9.]+)"[^>]*r="17"[^>]*>/g)].filter((m) => Number(m[1]) === cx).map((m) => m[0])

describe('Firing without parts', () => {
  test('the scenario frame is the 1-4-4-1 preview', () => {
    assert.deepEqual(data.layers, [1, 4, 4, 1])
    assert.equal((data.frames as unknown[]).length, 3)
  })

  test('renders byte-identical markup to the Firing before the hook', () => {
    const html = render()
    assert.ok(html.startsWith('<div data-part="nn-firing"'), html.slice(0, 80))
    assert.equal(html.length, BEFORE.length)
    assert.equal(sha(html), BEFORE.sha256)
  })

  test('parts undefined is the same as no prop', () => {
    assert.equal(render({ parts: undefined }), render())
  })
})

describe('Firing with parts', () => {
  test('one transparent rect per element, after everything drawn, the svg marked', () => {
    const html = render({ parts: {} })
    const rs = rects(html)
    assert.deepEqual(rs.map((r) => r.el).sort(), [...ELEMENTS].sort())
    for (const r of rs) assert.match(r.tag, /fill="transparent"/)
    const firstRect = html.indexOf('<rect')
    assert.ok(firstRect > html.lastIndexOf('<circle'), 'rects sit on top of the neurons')
    assert.ok(firstRect > html.lastIndexOf('<line'), 'and of the edges')
    assert.ok(firstRect > html.lastIndexOf('<text', html.indexOf('</svg>')), 'and of the names')
    assert.match(svgTag(html), /data-arch-drawing=""/)
    // Not wide: the drawing keeps its size, its viewBox and its "hidden k" captions.
    assert.match(svgTag(html), /viewBox="0 0 508 236"/)
    assert.match(svgTag(html), /max-width:588px/)
    assert.match(html, />hidden 1</)
    assert.match(html, />hidden 2</)
  })

  test('without onPart no rect takes the mouse or the keyboard', () => {
    const html = render({ parts: { labels: LABELS } })
    for (const r of rects(html)) {
      assert.match(r.tag, /pointer-events:none/, r.el)
      assert.doesNotMatch(r.tag, /role="button"|tabindex/, r.el)
    }
    assert.match(svgTag(html), /role="img"/)
  })

  test('the rects: columns padded R+6 (input with its x), bands inset R+6 over both columns, weights = the middle band', () => {
    const html = render({ parts: {} })
    const at = Object.fromEntries(rects(html).map((r) => [r.el, box(r.tag)]))
    // Columns 146 apart from x 35; four neurons 49 apart around y 112 (38.5 .. 185.5); R 17, so the pad is 23.
    assert.deepEqual(at['layer:1'], { x: 158, y: 15.5, w: 46, h: 193 })
    assert.deepEqual(at['layer:2'], { x: 304, y: 15.5, w: 46, h: 193 })
    assert.equal(at['layer:0'].x, 0, 'the input column reaches its x name (clamped to the drawing)')
    assert.deepEqual([at['layer:0'].y, at['layer:0'].h], [89, 46])
    assert.equal(at['layer:3'].x, 450)
    assert.equal(at['layer:3'].x + at['layer:3'].w, 508, 'the output column reaches its y name (clamped)')
    assert.deepEqual(at['weights:0'], { x: 58, y: 15.5, w: 100, h: 193 })
    assert.deepEqual(at['weights:1'], { x: 204, y: 15.5, w: 100, h: 193 })
    assert.deepEqual(at['weights:2'], { x: 350, y: 15.5, w: 100, h: 193 })
    assert.deepEqual(at.weights, at['weights:1'])
    // Columns and bands only touch: a point is in exactly one clickable rect.
    const clickable = ELEMENTS.filter((e) => e !== 'weights').map((e) => at[e]).sort((a, b) => a.x - b.x)
    for (let i = 1; i < clickable.length; i++) assert.equal(clickable[i].x, clickable[i - 1].x + clickable[i - 1].w)
  })

  test('lit undefined: everything at full strength', () => {
    const s = strengths(render({ parts: {} }))
    for (const el of ELEMENTS.filter((e) => e !== 'weights')) assert.equal(s[el], 1, el)
  })

  test('a lit column: the rest at DIM', () => {
    const s = strengths(render({ parts: { lit: ['layer:1'] } }))
    assert.equal(s['layer:1'], 1)
    for (const el of ['layer:0', 'layer:2', 'layer:3', 'weights:0', 'weights:1', 'weights:2']) assert.equal(s[el], DIM, el)
  })

  test("'weights' lights every band and no column", () => {
    const s = strengths(render({ parts: { lit: ['weights'] } }))
    for (const el of ['weights:0', 'weights:1', 'weights:2']) assert.equal(s[el], 1, el)
    for (const el of ['layer:0', 'layer:1', 'layer:2', 'layer:3']) assert.equal(s[el], DIM, el)
  })

  test("'weights:k' lights only band k", () => {
    const s = strengths(render({ parts: { lit: ['weights:2', 'layer:3'] } }))
    assert.equal(s['weights:2'], 1)
    assert.equal(s['layer:3'], 1)
    assert.equal(s['weights:0'], DIM)
    assert.equal(s['weights:1'], DIM)
    assert.equal(s['layer:2'], DIM)
  })

  test('hot: its neurons ringed brighter, its edges a touch stronger; nothing else changes', () => {
    const plain = render({ parts: {} })
    const hot = render({ parts: { hot: 'layer:2' } })
    const cx2 = 327
    for (const c of circlesAt(hot, cx2)) assert.match(c, /stroke="var\(--c-text\)" stroke-width="1.75"/)
    for (const c of circlesAt(hot, 181)) assert.match(c, /stroke="rgba\(255,255,255,.55\)" stroke-width="1.25"/)
    assert.equal(circlesAt(plain, cx2).length, 4)
    for (const c of circlesAt(plain, cx2)) assert.match(c, /stroke-width="1.25"/)
    const edgeOpacity = (html: string): number[] => [...html.matchAll(/<line [^>]*stroke-opacity="([0-9.]+)"/g)].map((m) => Number(m[1]))
    const before = edgeOpacity(plain)
    const after = edgeOpacity(render({ parts: { hot: 'weights' } }))
    assert.equal(before.length, after.length)
    assert.ok(after.every((v, i) => v >= before[i]) && after.some((v, i) => v > before[i]), "'weights' hot strengthens the bands")
    assert.ok(after.every((v) => v <= 1))
  })

  test('onPart: the columns and bands are buttons named from the labels; Enter, Space and a click call it', () => {
    const calls: string[] = []
    const html = render({ parts: { labels: LABELS, onPart: (el) => calls.push(el) } })
    assert.match(svgTag(html), /role="group"/)
    const tags = Object.fromEntries(rects(html).map((r) => [r.el, r.tag]))
    for (const el of ELEMENTS.filter((e) => e !== 'weights')) {
      assert.match(tags[el], /role="button"/, el)
      assert.match(tags[el], /tabindex="0"/, el)
      assert.match(tags[el], /cursor:pointer/, el)
    }
    assert.match(tags['layer:1'], /aria-label="Hidden layer 1"/)
    assert.match(tags['weights:0'], /aria-label="Weights"/, "a band without its own label is named after 'weights'")
    assert.match(tags.weights, /pointer-events:none/, "'weights' only measures")
    assert.doesNotMatch(tags.weights, /role="button"/)

    drawn['layer:1'].onClick?.()
    drawn['weights:2'].onClick?.()
    let prevented = 0
    const key = (k: string): { key: string; preventDefault: () => void } => ({ key: k, preventDefault: () => void prevented++ })
    drawn['layer:0'].onKeyDown?.(key('Enter'))
    drawn['layer:3'].onKeyDown?.(key(' '))
    drawn['layer:2'].onKeyDown?.(key('a'))
    assert.deepEqual(calls, ['layer:1', 'weights:2', 'layer:0', 'layer:3'])
    assert.equal(prevented, 2)
    assert.equal(drawn.weights.onClick, undefined)
  })

  test('the tab order runs left to right', () => {
    const html = render({ parts: { onPart: () => {} } })
    const order = rects(html).filter((r) => /tabindex/.test(r.tag)).map((r) => r.el)
    assert.deepEqual(order, ['layer:0', 'weights:0', 'layer:1', 'weights:1', 'layer:2', 'weights:2', 'layer:3'])
  })
})

describe('Firing wide (the board)', () => {
  test('no 588 cap, the labels over the columns and the middle band, no "hidden k"', () => {
    const html = render({ parts: { wide: true, labels: LABELS } })
    const svg = svgTag(html)
    assert.doesNotMatch(svg, /max-width/)
    assert.doesNotMatch(html, />hidden \d</)
    const labels = [...html.matchAll(/<text x="([0-9.]+)" y="(-?[0-9.]+)" text-anchor="middle" font-size="12"[^>]*>([^<]+)</g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      text: m[3]
    }))
    assert.deepEqual(labels.map((l) => l.text).sort(), Object.values(LABELS).sort())
    const at = Object.fromEntries(labels.map((l) => [l.text, l]))
    const cols = Object.fromEntries(rects(html).map((r) => [r.el, box(r.tag)]))
    const center = (el: string): number => cols[el].x + cols[el].w / 2
    for (const [el, text] of Object.entries(LABELS)) {
      if (el === 'weights') continue
      assert.ok(Math.abs(at[text].x - center(el)) < 0.01 || el === 'layer:0' || el === 'layer:3', `${text} over its column`)
    }
    assert.equal(at.Weights.x, center('weights:1'), 'Weights over the middle band')
    // One row, above every rect (a ring round a column clears its label), inside the viewBox.
    const ys = new Set(labels.map((l) => l.y))
    assert.equal(ys.size, 1, 'nn1 labels fit on one row')
    const top = Math.min(...Object.values(cols).map((c) => c.y))
    assert.ok([...ys][0] <= top - 8)
    const [, vy] = svg.match(/viewBox="0 (-?[0-9.]+) /) ?? []
    assert.ok(Number(vy) <= [...ys][0] - 12)
  })

  test('wide without labels for a hidden column keeps its caption; a crowded band label rises a row', () => {
    const html = render({ parts: { wide: true, labels: { 'layer:1': 'Hidden layer 1', 'layer:2': 'Hidden layer 2', 'layer:3': 'Output y', 'weights:2': 'Back through W3 and more' } } })
    assert.doesNotMatch(html, />hidden 1</)
    assert.doesNotMatch(html, />hidden 2</)
    const y = (text: string): number => Number(html.match(new RegExp(`<text x="[0-9.]+" y="(-?[0-9.]+)"[^>]*>${text}<`))?.[1])
    assert.ok(y('Back through W3 and more') < y('Hidden layer 2'), 'the band label rose above the column labels')
    const partial = render({ parts: { wide: true, labels: { 'layer:1': 'Hidden layer 1' } } })
    assert.doesNotMatch(partial, />hidden 1</)
    assert.match(partial, />hidden 2</)
  })

  test("bon's loop round any element clears every label (the board at 0.8x to 1.2x, any perch, any wobble)", () => {
    const { reach } = require('../src/renderer/src/features/buddy/marks') as typeof import('../src/renderer/src/features/buddy/marks')
    for (const labels of [LABELS, { ...LABELS, 'weights:2': 'Back through W3 and more' }]) {
      const html = render({ parts: { wide: true, labels } })
      const ys = [...html.matchAll(/<text x="[0-9.]+" y="(-?[0-9.]+)" text-anchor="middle" font-size="12"/g)].map((m) => Number(m[1]))
      // The lowest label's bottom (its baseline plus the descenders of a 12 px face).
      const lowest = Math.max(...ys) + 3
      for (const { el, tag } of rects(html)) {
        const b = box(tag)
        for (const s of [0.8, 1, 1.2]) {
          const px = { x: b.x * s, y: b.y * s, w: b.w * s, h: b.h * s }
          for (const [from, key] of [
            [{ x: px.x + px.w + 40, y: px.y + px.h / 2 }, `id:arch:s:${el}:1`],
            [{ x: px.x - 60, y: px.y - 80 }, `id:arch:s:${el}:2`],
            [{ x: px.x + px.w / 2, y: px.y + px.h + 50 }, `id:arch:s:${el}:3`]
          ] as const) {
            const r = reach(from, px, key, { x: 0, y: 1 })
            const loopTop = Math.min(...r.spine.filter((_, i) => r.at[i] >= r.split).map((p) => p.y)) / s
            assert.ok(loopTop - lowest >= 2, `${el} at ${s}x: the loop reaches ${loopTop.toFixed(1)}, the labels end at ${lowest}`)
          }
        }
      }
    }
  })

  test('labels in one row never touch, even bold (a band label crowded by its columns rises)', () => {
    const crowded = { ...LABELS, 'weights:0': 'Into hidden layer 1', 'weights:2': 'Out to the output' }
    const html = render({ parts: { wide: true, labels: crowded, hot: 'weights:0' } })
    const placed = [...html.matchAll(/<text x="([0-9.]+)" y="(-?[0-9.]+)" text-anchor="middle" font-size="12"[^>]*>([^<]+)</g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      w: m[3].length * 6.6 * 1.08
    }))
    assert.equal(placed.length, Object.keys(crowded).length)
    for (const a of placed)
      for (const b of placed) {
        if (a === b || a.y !== b.y) continue
        assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2, `labels at ${a.x} and ${b.x} touch`)
      }
  })

  test('with parts the black card pins the island inks (data-theme="dark"); without, no theme attribute', () => {
    assert.match(render({ parts: { wide: true, labels: LABELS } }), /^<div data-part="nn-firing" data-theme="dark"/)
    assert.match(render({ parts: {} }), /^<div data-part="nn-firing" data-theme="dark"/)
    assert.doesNotMatch(render(), /data-theme/)
  })

  test('hot label stronger, labels dim with their element', () => {
    const html = render({ parts: { wide: true, labels: LABELS, lit: ['layer:2'], hot: 'layer:2' } })
    assert.match(html, /font-weight="600" fill="var\(--c-text\)"[^>]*>Hidden layer 2</)
    assert.match(html, /fill="var\(--c-label\)"[^>]*>Hidden layer 1</)
    assert.equal(strengths(html)['layer:1'], DIM)
    assert.equal(strengths(html).weights, DIM)
    assert.equal(strengths(render({ parts: { wide: true, labels: LABELS, lit: ['weights:1'] } })).weights, 1, 'a lit band keeps the Weights label lit')
  })
})

describe('the small flyout controls (arch-map/FlyoutRow)', () => {
  const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
  const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
  // Load order as the app's (the drawer feature first): diagrams/store reads the cards store at load.
  require('../src/renderer/src/features/drawer/store')
  const { useDiagram } = require('../src/renderer/src/features/diagrams/store') as typeof import('../src/renderer/src/features/diagrams/store')
  const { useArchMap, initial, flyoutRect } = require('../src/renderer/src/features/arch-map/store') as typeof import('../src/renderer/src/features/arch-map/store')
  const { ArchExplain, ArchExpand } = require('../src/renderer/src/features/arch-map/FlyoutRow') as typeof import('../src/renderer/src/features/arch-map/FlyoutRow')

  type Step = NonNullable<ReturnType<typeof useLesson.getState>['step']>
  type Shown = NonNullable<ReturnType<typeof useDiagram.getState>['diagram']>
  const step = scenario.segments.stepam1.find((e) => e.type === 'step.started')?.payload as unknown as Step
  const network = scenario.segments.stepam1.find((e) => e.type === 'diagram')?.payload as unknown as Shown
  const explain = (): string => renderToStaticMarkup(React.createElement(ArchExplain))
  const expand = (): string => renderToStaticMarkup(React.createElement(ArchExpand))

  beforeEach(() => {
    dispatch({ type: 'engine.hello', payload: { version: 'test', capabilities: ['code.locate'] } } as never)
    useArchMap.setState({ ...initial, connected: true })
    useLesson.setState({ step })
    useDiagram.setState({ diagram: network, open: true })
  })

  test('connected, with parts, on the live network: the sky option, the hint and the Larger view icon', () => {
    const row = explain()
    assert.match(row, /data-part="arch-explain-small"/)
    assert.match(row, /data-option="explain"/, 'an OptionButton in the Explain pastel')
    assert.match(row, />Explain the diagram</)
    assert.match(row, />Click a part to see its code\.</)
    const icon = expand()
    assert.match(icon, /^<button type="button" data-part="arch-expand"/)
    assert.match(icon, /aria-label="Larger view"/)
    assert.match(icon, /title="Larger view"/)
  })

  test('not connected (the probe found nothing yet): nothing, exactly as before', () => {
    useArchMap.setState({ connected: false })
    assert.equal(explain(), '')
    assert.equal(expand(), '')
  })

  test('a step without parts: nothing', () => {
    useLesson.setState({ step: { ...step, diagramParts: undefined } })
    assert.equal(explain(), '')
    assert.equal(expand(), '')
  })

  test('another diagram in the flyout (not the live network): nothing', () => {
    useDiagram.setState({ diagram: { ...network, kind: 'graph', data: { series: [] } } as unknown as Shown })
    assert.equal(explain(), '')
    assert.equal(expand(), '')
  })

  test("flyoutRect (the store's, the one the controls use): undefined when no flyout is on the page", () => {
    assert.equal(flyoutRect(), undefined)
  })
})

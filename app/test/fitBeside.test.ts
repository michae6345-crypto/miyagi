/**
 * "Fit VS Code beside" (Nov 28, snap beside; Adrian Nov 15, A12, Eyuel Nov 26 + 28, plan #301): the lesson panel offers
 * it only while the lesson's VS Code window (engine layout.editor) reaches under the open panel, and pressing it sends
 * layout.fit, only to an engine that lists it in engine.hello. Golden screens: shared/layout-cases.json.
 * Offline: no engine, no window.
 */
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'fit-beside-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

const sent: { type: string; payload: unknown }[] = []
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: (m: { type: string; payload: unknown }) => void sent.push(m),
  invoke: (): Promise<unknown> => Promise.resolve(null)
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'overlay' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '' }

const { dispatch } = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const { useLesson } = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')
const { useDock } = require('../src/renderer/src/core/dock') as typeof import('../src/renderer/src/core/dock')
const fit = require('../src/renderer/src/features/drawer/v2/fitBeside') as typeof import('../src/renderer/src/features/drawer/v2/fitBeside')
const { V2_COMMANDS } = require('../src/common/wire') as typeof import('../src/common/wire')

type Case = { name: string; expect: { lesson: { editor: number[]; panel: number[] } }; visible: number[] }
const CASES = (JSON.parse(readFileSync(join(__dirname, '../../shared/layout-cases.json'), 'utf8')) as { cases: Case[] }).cases
const R = (a: number[]): { x: number; y: number; w: number; h: number } => ({ x: a[0], y: a[1], w: a[2], h: a[3] })
const ev = (type: string, payload: Record<string, unknown>): void => dispatch({ type, payload } as never)

describe('the button shows only while VS Code reaches under the panel', () => {
  for (const c of CASES) {
    test(c.name, () => {
      const panel = R(c.expect.lesson.panel)
      assert.equal(fit.fitOffered({ rect: R(c.expect.lesson.editor) }, panel), false, 'laid out beside the panel: no button')
      assert.equal(fit.fitOffered({ rect: R(c.visible) }, panel), true, 'maximized under the panel: the button')
      assert.equal(fit.fitOffered({ rect: R(c.visible), fullscreen: true }, panel), true, 'full screen covers it too')
      assert.equal(fit.fitOffered({ rect: R(c.visible) }, panel, false), false, 'panel collapsed: nothing to fit beside')
    })
  }

  test('an edge touching the panel, or nothing known, is no overlap', () => {
    const panel = { x: 1064, y: 52, w: 360, h: 762 }
    assert.equal(fit.fitOffered({ rect: { x: 0, y: 69, w: 1064 + fit.FIT_MIN_OVERLAP - 1, h: 761 } }, panel), false)
    assert.equal(fit.fitOffered({}, panel), false)
    assert.equal(fit.fitOffered(undefined, panel), false)
    assert.equal(fit.fitOffered({ rect: { x: 0, y: 0, w: 1440, h: 900 } }, undefined), false)
  })

  test('the label is calm and short', () => {
    assert.ok(fit.FIT_LABEL.split(' ').length <= 4 && !/cursor/i.test(fit.FIT_LABEL))
  })
})

describe('layout.editor and layout.fit on the wire', () => {
  beforeEach(() => {
    sent.length = 0
    ev('lesson.ended', { reason: 'test' })
  })

  test('layout.editor feeds the store; a lesson end clears it', () => {
    ev('layout.editor', { rect: { x: 0, y: 25, w: 1440, h: 805 }, fullscreen: false })
    const neo = CASES[0]
    assert.equal(fit.fitOffered(fit.useEditorLayout.getState(), R(neo.expect.lesson.panel)), true)
    ev('layout.editor', {})
    assert.equal(fit.useEditorLayout.getState().rect, undefined, 'unreadable: the button hides')
    ev('layout.editor', { rect: { x: 0, y: 25, w: 1440, h: 805 } })
    ev('lesson.ended', { reason: 'test' })
    assert.equal(fit.useEditorLayout.getState().rect, undefined)
  })

  test('pressing it sends layout.fit only to an engine that lists it', () => {
    assert.ok((V2_COMMANDS as readonly string[]).includes('layout.fit'))
    useLesson.setState({ hello: { version: 't', contract: 'x', capabilities: ['panel.state'] } } as never)
    assert.equal(fit.fitBeside(), false)
    assert.deepEqual(sent, [])
    useLesson.setState({ hello: { version: 't', contract: 'x', capabilities: ['panel.state', 'layout.fit'] } } as never)
    assert.equal(fit.fitBeside(), true)
    assert.deepEqual(sent.map((m) => [m.type, m.payload]), [['layout.fit', {}]])
  })

  test('the dock the header reads is the panel rect', () => {
    const neo = CASES[0]
    useDock.setState({ open: true, collapsed: false, rect: R(neo.expect.lesson.panel) })
    ev('layout.editor', { rect: R(neo.visible) })
    const d = useDock.getState()
    assert.equal(fit.fitOffered(fit.useEditorLayout.getState(), d.rect, d.open && !d.collapsed), true)
    useDock.setState({ collapsed: true })
    const c = useDock.getState()
    assert.equal(fit.fitOffered(fit.useEditorLayout.getState(), c.rect, c.open && !c.collapsed), false)
  })
})

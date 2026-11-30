/**
 * features/explain-select ("Explain what I highlight", Nov 28), offline:
 *
 *   model   the chip sits just under the highlighted code and steps off the lesson panel; the panel opens in the RIGHT
 *           column (under the lesson panel, or over its lower part), never over the editor or the selection, on a
 *           1440x900 laptop and a 2560x1440 wide screen
 *   store   off by default (selection.watch {on: false}); selection.seen shows the chip only when on; the chip sends one
 *           selection.explain; the answer lands in the panel; Simpler / More ask about the same selection; a stale
 *           answer is ignored; {cleared} hides the chip, not the panel; it works the same while a step is done
 * No model is called: the app only sends commands, and only on a click.
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/explainSelect.test.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'explain-select-'))
writeFileSync(join(dir, 'scenarios.mjs'), 'export const scenarios = {}')
const SCENARIOS = pathToFileURL(join(dir, 'scenarios.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier)) return { url: SCENARIOS, shortCircuit: true }
    return next(specifier, context)
  }
})

type Sent = { type: string; payload: Record<string, unknown> }
const sent: Sent[] = []
const store = new Map<string, string>()
const keyListeners = new Set<unknown>()
const g = globalThis as Record<string, unknown>
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k)
}
g.window = {
  tut: {
    platform: { os: 'darwin', keys: {}, pillTop: 0 },
    onEvent: () => () => {},
    onStatus: () => () => {},
    on: () => () => {},
    emit: () => {},
    ready: () => {},
    send: (m: Sent) => void sent.push(m),
    invoke: (): Promise<unknown> => Promise.resolve(null),
    onFeature: () => () => {}
  },
  addEventListener: (t: string, fn: unknown) => void (t === 'keydown' && keyListeners.add(fn)),
  removeEventListener: (t: string, fn: unknown) => void (t === 'keydown' && keyListeners.delete(fn))
}
g.document = { hasFocus: () => true }
g.location = { hash: '', search: '', pathname: '/' }

const M = require('../src/renderer/src/features/explain-select/model') as typeof import('../src/renderer/src/features/explain-select/model')
const S = require('../src/renderer/src/features/explain-select/store') as typeof import('../src/renderer/src/features/explain-select/store')
const bus = require('../src/renderer/src/core/bus') as typeof import('../src/renderer/src/core/bus')
const lesson = require('../src/renderer/src/core/lesson') as typeof import('../src/renderer/src/core/lesson')

const CAPS = ['selection.watch', 'selection.explain']
const msg = (type: string, payload: unknown): void => bus.dispatch({ type, payload } as never)
const hello = (caps: string[] = CAPS): void => msg('engine.hello', { version: 't', contract: '2026-11-20', capabilities: caps })
const of = (type: string): Sent[] => sent.filter((m) => m.type === type)

const LAPTOP: import('../src/renderer/src/features/explain-select/model').View = { width: 1440, height: 900, workArea: { x: 0, y: 25, w: 1440, h: 875 } }
const WIDE: import('../src/renderer/src/features/explain-select/model').View = { width: 2560, height: 1440, workArea: { x: 0, y: 25, w: 2560, h: 1415 } }
/** The lesson panel docked on the right (core/dock panelRect: 360 wide, 16 in, top 52). */
const dockOf = (v: typeof LAPTOP, h = 300): { x: number; y: number; w: number; h: number } => ({ x: v.workArea.w - 16 - 360, y: 52, w: 360, h })

const SEL = {
  selId: 'sel-1',
  source: 'vscode' as const,
  title: 'About `def forward(self, x):…`',
  text: 'def forward(self, x):\n    return self.net(x)',
  chars: 44,
  relPath: 'net.py',
  startLine: 12,
  endLine: 13,
  rect: { x: 300, y: 400, w: 640, h: 40 }
}

describe('model: placement', () => {
  for (const [name, v] of [['laptop 1440x900', LAPTOP], ['wide 2560x1440', WIDE]] as const) {
    test(`${name}: the panel opens in the right column, under the lesson panel, never over the editor`, () => {
      const dock = dockOf(v)
      const p = M.panelSpot(v, dock, 200)
      assert.equal(p.x, dock.x, 'same column as the lesson panel')
      assert.equal(p.w, 360)
      assert.ok(p.y >= dock.y + dock.h, 'under the panel')
      assert.ok(p.y + p.h <= v.workArea.y + v.workArea.h - 16 + 0.5, 'inside the work area')
      assert.ok(!M.overlaps(p, SEL.rect), 'never over the selection')
      // The editor beside the panel (layout.fit: VS Code ends where the panel column starts)
      const editor = { x: 0, y: 25, w: dock.x - 10, h: v.workArea.h }
      assert.ok(!M.overlaps(p, editor), 'never over the editor')
    })
    test(`${name}: no lesson panel: the top of the right column`, () => {
      const p = M.panelSpot(v, undefined, 200)
      assert.equal(p.x, v.workArea.w - 16 - 360)
      assert.equal(p.y, M.COLUMN_TOP)
    })
    test(`${name}: the chip sits just under the selection's right end, inside the screen`, () => {
      const c = M.chipSpot(v, SEL.rect, [], dockOf(v))
      assert.equal(c.y, SEL.rect.y + SEL.rect.h + 4)
      assert.equal(c.x, SEL.rect.x + SEL.rect.w - M.CHIP_W)
      assert.ok(!M.overlaps({ ...c, w: M.CHIP_W, h: M.CHIP_H }, SEL.rect), 'never over the highlighted code')
    })
  }
  test("a tall lesson panel: the explanation stays in its column and never covers the panel's header or footer", () => {
    const dock = dockOf(LAPTOP, 830)
    const p = M.panelSpot(LAPTOP, dock, 300)
    assert.equal(p.x, dock.x)
    assert.equal(p.w, dock.w)
    assert.ok(p.y >= dock.y + M.DOCK_HEADER, 'header clear')
    assert.ok(p.y + p.h <= dock.y + dock.h - M.DOCK_FOOTER, 'Next step / Check stay clickable')
  })
  test('1280x800, a tall code step: the explanation ends above the panel\'s Check button (measured), never on it', () => {
    const v = { width: 1280, height: 800, workArea: { x: 0, y: 25, w: 1280, h: 775 } }
    const dock = { x: 1280 - 16 - 360, y: 52, w: 360, h: 690 }
    const check = { x: dock.x + 16, y: 380, w: 328, h: 44 }
    const p = M.panelSpot(v, dock, 300, [check])
    assert.ok(!M.overlaps(p, check), 'Check stays clickable')
    assert.equal(p.x, dock.x)
    assert.ok(p.h >= 96)
  })
  test('no room under the panel: the largest free gap between its controls, never left of the right column', () => {
    const dock = dockOf(LAPTOP, 830)
    const controls = [
      { x: dock.x + 16, y: dock.y + 60, w: 328, h: 30 }, // Show me / Hint near the top
      { x: dock.x + 16, y: dock.y + 560, w: 328, h: 44 } // Check my work
    ]
    const p = M.panelSpot(LAPTOP, dock, 240, controls)
    assert.equal(p.x, dock.x, 'in the column: VS Code fit beside the panel is never covered')
    for (const c of controls) assert.ok(!M.overlaps(p, c), 'controls stay clickable')
    assert.ok(p.y > dock.y + 60 + 30 && p.y + p.h < dock.y + 560)
  })
  test('a crowded panel: still in the column, in its largest gap', () => {
    const dock = dockOf(LAPTOP, 830)
    const controls = Array.from({ length: 12 }, (_, i) => ({ x: dock.x + 16, y: dock.y + 60 + i * 60, w: 328, h: 44 }))
    const p = M.panelSpot(LAPTOP, dock, 240, controls)
    assert.equal(p.x, dock.x)
    assert.ok(p.h >= 96)
  })
  test('a little room under the panel is used (it scrolls)', () => {
    const dock = dockOf(LAPTOP, 700)
    const p = M.panelSpot(LAPTOP, dock, 300)
    assert.ok(p.y >= dock.y + dock.h && p.h >= 96)
  })
  test('a dragged or wider lesson panel: the explanation follows its real column', () => {
    const dock = { x: 900, y: 80, w: 380, h: 240 }
    const p = M.panelSpot(LAPTOP, dock, 200)
    assert.equal(p.x, 900)
    assert.equal(p.w, 380)
  })
  test('no rect and no room under the panel: the chip sits left of it, never on it', () => {
    const dock = dockOf(LAPTOP, 830)
    const c = M.chipSpot(LAPTOP, undefined, [], dock)
    assert.ok(!M.overlaps({ ...c, w: M.CHIP_W, h: M.CHIP_H }, dock))
  })
  test('stepping off one reserved rect re-checks the others', () => {
    const a = { x: 1000, y: 100, w: 400, h: 400 }
    const b = { x: 800, y: 100, w: 190, h: 400 }
    const c = M.chipSpot(LAPTOP, { x: 900, y: 200, w: 400, h: 20 }, [a, b])
    const box = { ...c, w: M.CHIP_W, h: M.CHIP_H }
    assert.ok(!M.overlaps(box, a) && !M.overlaps(box, b))
  })
  test('the chip steps left off the lesson panel', () => {
    const dock = dockOf(LAPTOP)
    const under = { x: 700, y: 120, w: 700, h: 30 } // a selection whose right end runs under the panel
    const c = M.chipSpot(LAPTOP, under, [dock], dock)
    assert.ok(c.x + M.CHIP_W <= dock.x, 'left of the panel')
  })
  test('the chip near the bottom goes above the selection', () => {
    const low = { x: 300, y: 860, w: 400, h: 20 }
    const c = M.chipSpot(LAPTOP, low)
    assert.ok(c.y + M.CHIP_H <= low.y)
  })
  test('no rect (no Accessibility): the chip waits in the right column', () => {
    const dock = dockOf(LAPTOP)
    const c = M.chipSpot(LAPTOP, undefined, [], dock)
    assert.equal(c.y, dock.y + dock.h + 10)
    assert.ok(c.x >= dock.x)
    const free = M.chipSpot(WIDE, undefined)
    assert.ok(free.x >= M.columnX(WIDE))
  })
})

function fresh(on = true): void {
  S.setOn(on)
  S.resetExplainSelect()
  lesson.useLesson.setState({ lesson: undefined, building: false, stepId: undefined, connected: true })
  hello()
  sent.length = 0
}

describe('store', () => {
  beforeEach(() => fresh())

  test('off by default: a hello sends nothing (the engine starts off), and selections are ignored', () => {
    store.delete(S.KEY)
    S.setOn(false)
    sent.length = 0
    hello()
    assert.equal(of('selection.watch').length, 0)
    S.setOn(true)
    sent.length = 0
    hello() // on: every hello says so (a restarted engine starts off)
    assert.deepEqual(of('selection.watch').map((m) => m.payload), [{ on: true }])
    S.setOn(false)
    sent.length = 0
    msg('selection.seen', SEL)
    assert.equal(S.useExplainSelect.getState().sel, undefined)
  })

  test('the Esc listener exists only while the setting is on', () => {
    S.setOn(true)
    assert.equal(keyListeners.size, 1)
    S.setOn(false)
    assert.equal(keyListeners.size, 0)
    S.setOn(true)
    assert.equal(keyListeners.size, 1)
  })

  test('the switch tells the engine, and an older engine is never asked', () => {
    S.setOn(false)
    S.setOn(true)
    assert.deepEqual(of('selection.watch').map((m) => m.payload), [{ on: false }, { on: true }])
    sent.length = 0
    hello(['health.get'])
    S.setOn(true)
    assert.equal(of('selection.watch').length, 0)
  })

  test('highlight -> chip -> one explain -> lines in the panel -> Simpler / More on the same selection', () => {
    msg('selection.seen', SEL)
    assert.equal(S.useExplainSelect.getState().sel?.selId, 'sel-1')
    S.explain('plain', 'chip')
    S.explain('plain', 'chip') // a double click: still one ask
    const asks = of('selection.explain')
    assert.equal(asks.length, 1)
    assert.equal(asks[0].payload.selId, 'sel-1')
    assert.equal(asks[0].payload.style, 'plain')
    const st = S.useExplainSelect.getState()
    assert.equal(st.sel, undefined, 'the chip goes once pressed')
    assert.equal(st.ask?.pending, true)
    const askId = String(asks[0].payload.askId)
    msg('selection.explanation', { askId, selId: 'sel-1', pending: true })
    msg('selection.explanation', { askId, selId: 'sel-1', title: SEL.title, lines: ['It runs the input through the net.', 'It returns the output.'] })
    assert.deepEqual(S.useExplainSelect.getState().ask?.lines, ['It runs the input through the net.', 'It returns the output.'])
    S.explain('simpler')
    S.explain('more')
    assert.deepEqual(of('selection.explain').slice(1).map((m) => [m.payload.selId, m.payload.style]), [['sel-1', 'simpler'], ['sel-1', 'more']])
  })

  test('works after a step is done and between steps (it never reads or changes the lesson)', () => {
    lesson.useLesson.setState({ stepId: 's3', connected: true } as never)
    msg('step.passed', { stepId: 's3' })
    const before = JSON.stringify(lesson.useLesson.getState().stepId)
    msg('selection.seen', SEL)
    S.explain('plain', 'chip')
    const askId = String(of('selection.explain')[0].payload.askId)
    msg('step.started', { stepId: 's4', index: 3, title: 'Next', instructions: '' }) // Next step while Claude answers
    msg('selection.explanation', { askId, selId: 'sel-1', title: SEL.title, lines: ['Still shown after Next step.'] })
    assert.deepEqual(S.useExplainSelect.getState().ask?.lines, ['Still shown after Next step.'])
    assert.equal(of('action').length, 0, 'never an action (no card, no lesson status)')
    assert.ok(before)
  })

  test('a stale answer is ignored; {cleared} hides the chip but keeps the panel', () => {
    msg('selection.seen', SEL)
    S.explain('plain', 'chip')
    const askId = String(of('selection.explain')[0].payload.askId)
    msg('selection.explanation', { askId: 'old', selId: 'sel-0', lines: ['no'] })
    assert.equal(S.useExplainSelect.getState().ask?.lines, undefined)
    msg('selection.explanation', { askId, selId: 'sel-1', lines: ['yes'] })
    msg('selection.seen', { ...SEL, selId: 'sel-2' })
    msg('selection.seen', { cleared: true })
    const st = S.useExplainSelect.getState()
    assert.equal(st.sel, undefined)
    assert.deepEqual(st.ask?.lines, ['yes'])
  })

  test('Try again asks about the selection the panel shows, not a newer one', () => {
    msg('selection.seen', SEL)
    S.explain('plain', 'chip')
    const askId = String(of('selection.explain')[0].payload.askId)
    msg('selection.explanation', { askId, selId: 'sel-1', error: 'failed' })
    msg('selection.seen', { ...SEL, selId: 'sel-9' }) // the learner selected something else meanwhile
    S.explain('plain')
    assert.equal(of('selection.explain')[1].payload.selId, 'sel-1')
  })

  test("another card's close (the shared dismiss) leaves the explanation open", () => {
    msg('selection.seen', SEL)
    S.explain('plain', 'chip')
    bus.emitUi('dismiss')
    assert.ok(S.useExplainSelect.getState().ask, 'still open')
  })

  test('an error shows a calm line; Try again asks once more; X closes; off clears everything', () => {
    msg('selection.seen', SEL)
    S.explain('plain', 'chip')
    const askId = String(of('selection.explain')[0].payload.askId)
    msg('selection.explanation', { askId, selId: 'sel-1', error: 'failed' })
    assert.equal(S.useExplainSelect.getState().ask?.error, 'failed')
    S.explain('plain')
    assert.equal(of('selection.explain').length, 2)
    S.close()
    assert.equal(S.useExplainSelect.getState().ask, undefined)
    msg('selection.seen', SEL)
    S.setOn(false)
    const st = S.useExplainSelect.getState()
    assert.equal(st.sel, undefined)
    assert.equal(st.ask, undefined)
  })
})

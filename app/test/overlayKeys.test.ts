/**
 * Honest keys on the overlay (a11y lane, Nov 28). The Electron overlay window (the island, the lesson panel, every card
 * on them) is focusable: false, so Esc never reaches it: Esc goes to VS Code. Its surfaces must not show an Esc keycap
 * or put "(Esc)" in a label (VoiceOver reads it), and a card whose only way out was Esc needs a visible one.
 * The launcher, Settings and the app windows take the keyboard and keep Esc; so does the browser stage.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { describePlatform, overlayWindowOptions } from '../src/main/platform'

const mac = describePlatform('darwin')
const SRC = join(__dirname, '..', 'src')
const read = (p: string): string => readFileSync(join(SRC, p), 'utf8')
/** Code only: comment lines may name what this guards against. */
const code = (text: string): string =>
  text
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')

// The renderer's bridge imports mock/scenarios (import.meta.glob, Vite only): an empty stand-in.
const dir = mkdtempSync(join(tmpdir(), 'overlay-keys-'))
writeFileSync(join(dir, 'empty.mjs'), 'export const scenarios = {}\nexport default ""')
const EMPTY = pathToFileURL(join(dir, 'empty.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios(\/index)?(\.ts)?$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

/** Electron globals for the renderer modules: window.tut (so isElectron), a location whose hash is the route. */
function electronPage(hash: string): { location: { search: string; hash: string } } {
  const g = globalThis as unknown as Record<string, unknown>
  const noop = (): (() => void) => () => {}
  const tut = {
    platform: { ...mac },
    onEvent: noop,
    onStatus: noop,
    on: noop,
    emit: () => {},
    ready: () => {},
    send: () => {},
    onFeature: noop,
    invoke: () => Promise.resolve(null)
  }
  g.window = { tut, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
  g.document = { documentElement: { dataset: {} }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined } }
  const location = { search: '', hash }
  g.location = location
  return { location }
}

// Before any renderer module loads: bridge.ts reads window.tut once (isElectron).
const page = electronPage('')
const keysModule = (): Promise<typeof import('../src/renderer/src/core/keys')> => import('../src/renderer/src/core/keys')

describe('the overlay never shows a key that cannot reach it', () => {
  test('the overlay window is never key (the premise)', () => {
    assert.equal(overlayWindowOptions({ x: 0, y: 0, width: 10, height: 10 }).focusable, false)
  })

  test('keyReaches: Esc is dropped in the Electron overlay only', async () => {
    const { keyReaches } = await keysModule()
    assert.equal(keyReaches('dismiss', { electron: true, route: 'overlay' }), false)
    for (const route of ['launcher', 'settings', 'library', 'progress', 'account', 'onboarding'])
      assert.equal(keyReaches('dismiss', { electron: true, route }), true, `${route} takes the keyboard`)
    assert.equal(keyReaches('dismiss', { electron: false, route: 'stage' }), true, 'the stage emits dismiss on its own Esc')
    // Global shortcuts reach miyagi whatever window has the keyboard.
    for (const k of ['launcher', 'explain', 'hint', 'show_me', 'diagram', 'back'] as const) assert.equal(keyReaches(k, { electron: true, route: 'overlay' }), true, k)
  })

  test('liveKeyLabel follows the window: no Esc on the overlay, Esc in the launcher', async () => {
    const keys = await keysModule()
    page.location.hash = ''
    assert.equal(keys.liveKeyLabel('dismiss'), undefined, 'index.html with no route is the overlay')
    assert.equal(keys.liveKeyLabel('explain'), mac.keys.explain, 'a global shortcut still shows')
    page.location.hash = '#/overlay'
    assert.equal(keys.liveKeyLabel('dismiss'), undefined)
    page.location.hash = '#/launcher'
    assert.equal(keys.liveKeyLabel('dismiss'), mac.keys.dismiss)
    page.location.hash = '#/settings'
    assert.equal(keys.liveKeyLabel('dismiss'), mac.keys.dismiss)
  })

  test('every label reader goes through keyReaches (useKey, useKeys, liveKeyLabel)', () => {
    const src = code(read('renderer/src/core/keys.ts'))
    // effectiveLabel is called in one place only: the `label` helper that asks keyReaches first.
    assert.equal(src.match(/effectiveLabel\(/g)?.length, 1, 'one effectiveLabel call')
    assert.match(src, /keyReaches\(k, here\(\)\) \? effectiveLabel\(/)
    for (const fn of ['liveKeyLabel', 'useKey', 'labels']) assert.match(src, new RegExp(`${fn}[\\s\\S]*?label\\(k, `), fn)
  })

  test('a button keeps even padding when its keycap does not render', () => {
    const src = code(read('renderer/src/core/ui/buttons.tsx'))
    assert.match(src, /const keyed = !!useKey\(keyName\)/)
    assert.match(src, /paddingRight: keyed \?/)
    assert.doesNotMatch(src, /paddingRight: keyName \?/)
  })
})

describe('a card whose only way out was Esc has a visible one', () => {
  test('ambient: the explain card has a ✕ that closes it (and tells the engine to forget the error)', () => {
    const src = code(read('renderer/src/features/ambient/Cards.tsx'))
    assert.match(src, /<Header title=\{where\}[^>]*onClose=\{closeExplain\}/)
    assert.match(src, /\{onClose && <Close label="Close" onClick=\{onClose\} \/>\}/)
    assert.match(code(read('renderer/src/features/ambient/Lines.tsx')), /export function Close\(/)
  })

  test('the lesson panel still collapses without Esc: its header has the collapse and hide buttons', () => {
    const src = code(read('renderer/src/features/drawer/v2/Header.tsx'))
    assert.match(src, /aria-label="Collapse to the pill"/)
    assert.match(src, /onClick=\{hideAllOverlays\}/)
  })

  test('the completion panel keeps its ✕ beside the Esc keycap', () => {
    const src = code(read('renderer/src/features/complete/Panel.tsx'))
    assert.match(src, /<Keycap k="dismiss" size="sm" \/>\s*<CloseButton \/>/)
  })
})

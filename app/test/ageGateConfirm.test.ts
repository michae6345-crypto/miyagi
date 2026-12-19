// MIC-185: one wrong year in the age step saved a block until the learner's 13th birthday, and the blocked screen had
// only Quit. Now an under-13 date asks once ("You were born in 2016?" Yes / Change it) before anything is saved, and the
// blocked screen offers support@miyagi.study (a mailto through main's open:external, main/safeOpen.ts).
// Offline: the renderer pieces run on a stub window and bridge (as stepNav.test.ts); nothing is sent anywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const dir = mkdtempSync(join(tmpdir(), 'age-confirm-'))
const stub = (name: string, source: string): string => (writeFileSync(join(dir, name), source), pathToFileURL(join(dir, name)).href)
const EMPTY = stub('empty.mjs', 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
// account/model reads Vite-only import.meta.env at load (the v2 cloud flag, not what this file checks): the same module
// with that one flag off, so the blocked screen's TextLink (account/ui) loads.
const MODEL = '/src/renderer/src/features/account/model.ts'
const modelSource = readFileSync(join(import.meta.dirname, '..', MODEL), 'utf8')
  .replace(/^import \{ isElectron \} from '..\/..\/bridge'$/m, 'const isElectron = true')
  .replace(/import\.meta\.env\.VITE_MIYAGI_V2_CLOUD === '1'/, 'false')
const MODEL_STUB = stub('account-model.ts', modelSource)
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    const r = next(specifier, context)
    return r.url.endsWith(MODEL) ? { url: MODEL_STUB, shortCircuit: true } : r
  }
})
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
/** Every bridge call the renderer makes (agegate:set would be a save). */
const invoked: { channel: string; payload: unknown }[] = []
const tut = {
  platform: { os: 'darwin', keys: {}, pillTop: 0 },
  onEvent: noop,
  onStatus: noop,
  on: noop,
  onFeature: noop,
  emit: () => {},
  ready: () => {},
  send: () => {},
  invoke: (channel: string, payload: unknown) => (invoked.push({ channel, payload }), Promise.resolve(null))
}
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
g.document ??= { documentElement: { dataset: { route: 'home' } }, getElementById: () => ({}), createElement: () => ({}), head: { prepend: () => undefined }, addEventListener: () => {}, hidden: false }
g.location ??= { search: '', hash: '' }
g.React = React

const { birthdayStep, ConfirmYear, COPY } = require('../src/renderer/src/features/agegate/Steps') as typeof import('../src/renderer/src/features/agegate/Steps')
const { Blocked, BLOCKED_COPY, SUPPORT_MAILTO, SupportLine } = require('../src/renderer/src/features/agegate/Blocked') as typeof import('../src/renderer/src/features/agegate/Blocked')
const { decide } = require('../src/renderer/src/features/agegate/age') as typeof import('../src/renderer/src/features/agegate/age')
const { isAllowedUrl } = require('../src/main/safeOpen') as typeof import('../src/main/safeOpen')

const today = { y: 2026, m: 12, d: 19 }
const child = { y: 2016, m: 5, d: 4 } // 10
const teen = { y: 2011, m: 5, d: 4 } // 15
const adult = { y: 1990, m: 5, d: 4 }
const words = (s: string): number => s.trim().split(/\s+/).length

type El = React.ReactElement<Record<string, unknown>>
/** Every element in a tree built by hook-free components (calls function components that take no hooks). */
function elements(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out)
    return out
  }
  if (!React.isValidElement(node)) return out
  const el = node as El
  out.push(el)
  elements(el.props.children, out)
  return out
}

// ---- 1) the year check before an under-13 block --------------------------------------------------------------------

test('an under-13 year asks to confirm first: nothing is done (so nothing saved) until Yes', () => {
  assert.equal(decide(child, today).kind, 'blocked', 'the date is under 13 (the rule itself, MIC-28, is unchanged)')
  const asked = birthdayStep('pick', { kind: 'submit', pick: child }, child, today)
  assert.deepEqual(asked, { phase: 'confirm' }, 'a submit only asks')
  assert.equal(asked.done, undefined)
  const yes = birthdayStep('confirm', { kind: 'yes' }, child, today)
  assert.deepEqual(yes.done, child, 'Yes hands the date on: AgeFirst decides and saves the block')
})

test('Change it goes back to the pickers with nothing done; the next submit asks again', () => {
  const back = birthdayStep('confirm', { kind: 'change' }, child, today)
  assert.deepEqual(back, { phase: 'pick' })
  // Fixed the year: an adult goes straight on, no extra step.
  const fixed = { ...child, y: 1996 }
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: fixed }, fixed, today), { phase: 'pick', done: fixed })
  // Still under 13: asked again.
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: child }, child, today), { phase: 'confirm' })
})

test('13 and up are unchanged: no year check, done at once', () => {
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: teen }, teen, today), { phase: 'pick', done: teen })
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: adult }, adult, today), { phase: 'pick', done: adult })
  // Exactly 13 today is not under 13.
  const thirteen = { y: 2013, m: 12, d: 19 }
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: thirteen }, thirteen, today).done, thirteen)
})

test('no half date gets through: an invalid submit stays, and Yes without the check does nothing', () => {
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: { y: 2016, m: 2 } }, { y: 2016, m: 2 }, today), { phase: 'pick' })
  assert.deepEqual(birthdayStep('pick', { kind: 'submit', pick: { y: 2027, m: 1, d: 1 } }, { y: 2027, m: 1, d: 1 }, today), { phase: 'pick' }, 'a future day')
  assert.equal(birthdayStep('pick', { kind: 'yes' }, child, today).done, undefined, 'Yes only counts on the year check')
})

test('the year check: the question names the year; Yes and Change it press the right handlers, no bridge call', () => {
  assert.equal(COPY.confirmTitle(2016), 'You were born in 2016?')
  for (const s of [COPY.confirmTitle(2016), COPY.confirmYes, COPY.confirmChange]) assert.ok(words(s) <= 12, s)
  const pressed: string[] = []
  const before = invoked.length
  const tree = elements(ConfirmYear({ onYes: () => pressed.push('yes'), onChange: () => pressed.push('change') }))
  const button = (label: string): El => {
    const el = tree.find((e) => e.props.label === label)
    assert.ok(el, `a ${label} button`)
    return el
  }
  ;(button('Change it').props.onClick as () => void)()
  assert.deepEqual(pressed, ['change'])
  ;(button('Yes').props.onClick as () => void)()
  assert.deepEqual(pressed, ['change', 'yes'])
  assert.equal(invoked.length, before, 'the buttons themselves save nothing')
  const html = renderToStaticMarkup(React.createElement(ConfirmYear, { onYes: () => {}, onChange: () => {} }))
  assert.match(html, /data-age-confirm-yes/)
  assert.match(html, />Yes</)
  assert.match(html, />Change it</)
})

// ---- 2) a way to reach us from the blocked screen ------------------------------------------------------------------

test('the blocked screen shows "Typed the wrong year? Email support@miyagi.study" beside Quit', () => {
  const html = renderToStaticMarkup(React.createElement(Blocked))
  assert.match(html, /data-age-support/)
  assert.match(html, /Typed the wrong year\? Email <button[^>]*>support@miyagi\.study<\/button>/)
  assert.match(html, /Quit miyagi/)
  assert.ok(words(BLOCKED_COPY.supportLead + BLOCKED_COPY.supportAddress) <= 12)
  assert.doesNotMatch(html, /Miyagi/, 'lowercase brand')
})

test('the support link opens a plain mailto through open:external (not window.open), and main allows it', async () => {
  assert.equal(SUPPORT_MAILTO, 'mailto:support@miyagi.study')
  const link = elements(SupportLine()).find((e) => typeof e.props.onClick === 'function')
  assert.ok(link, 'a link to press')
  invoked.length = 0
  ;(link.props.onClick as () => void)()
  await Promise.resolve()
  assert.deepEqual(invoked, [{ channel: 'open:external', payload: 'mailto:support@miyagi.study' }])
  assert.equal(isAllowedUrl(SUPPORT_MAILTO), true, 'main/safeOpen opens it (a plain address)')
})

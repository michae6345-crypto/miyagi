/**
 * Luke's report (Dec): the VS Code step errored with no way forward; opening VS Code by hand, then the button again,
 * worked. The renderer side of the fix: what the store does with main's install answer (onboarding/store.ts), and
 * that the row it leads to always has a next step and a skip (rowsDerive.ts, steps.ts canSkip).
 * Electron's preload is a stub here: window.tut answers invoke from `answers` and records send.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/companionRecovery.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { HealthItem } from '../../shared/contracts/events'

import { answers, features, invoked, sent } from './fakes/recordingTut'
import { runAction, useOnboarding } from '../src/renderer/src/features/onboarding/store'
import { deriveRows } from '../src/renderer/src/features/onboarding/rowsDerive'
import { canSkip } from '../src/renderer/src/features/onboarding/steps'
import { stepRail } from '../src/renderer/src/features/onboarding/setupRail'

// The companion row as the engine really sends it (server/orchestrator/health.py from_probes).
const COMP: HealthItem = { id: 'companion', label: 'VS Code companion', state: 'missing', fix: 'install_companion', required: true } as HealthItem
const row = () => {
  const s = useOnboarding.getState()
  return deriveRows({ ...s, health: { items: [COMP] }, connected: true, os: 'mac' }).find((r) => r.id === 'companion')!
}
const reset = () => {
  useOnboarding.setState({ installing: false, opening: false, companionError: undefined, asked: {} })
  invoked.length = 0
  sent.length = 0
}
const words = (s: string) => s.split(/\s+/).length

test('a failed install: the row says open VS Code once, offers it, and can be skipped', async () => {
  reset()
  answers['onboarding:install-companion'] = () => ({ ok: false, reason: 'failed' })
  await runAction('install-companion', COMP)
  assert.equal(useOnboarding.getState().companionError, 'failed')
  const r = row()
  assert.equal(r.state, 'notyet')
  assert.equal(r.detail, 'Open VS Code once, then try again.')
  assert.equal(r.action?.id, 'open-vscode')
  assert.equal(r.action?.label, 'Open VS Code')
  assert.ok(canSkip(r), 'never a dead end: Skip for now')
  assert.equal(stepRail(r)?.lines[0][0], 'Open VS Code')
  assert.ok(words(r.detail) <= 12)
})

test('no VS Code CLI found while the engine sees VS Code: the same recovery', async () => {
  reset()
  answers['onboarding:install-companion'] = () => ({ ok: false, reason: 'no-vscode' })
  await runAction('install-companion', COMP)
  assert.equal(row().action?.id, 'open-vscode')
  assert.ok(canSkip(row()))
})

test('Open VS Code: main opens it and installs again; the row shows Opening while it waits, then watches', async () => {
  reset()
  useOnboarding.setState({ companionError: 'failed' })
  let finish: (v: unknown) => void = () => undefined
  answers['onboarding:open-vscode'] = () => new Promise((r) => (finish = r))
  const p = runAction('open-vscode', COMP)
  features['onboarding:companion']?.({ state: 'opening' })
  assert.equal(row().word, 'Opening VS Code')
  assert.equal(row().detail, 'Click Open if macOS asks.')
  assert.ok(canSkip(row()), 'skippable while it waits')
  finish({ ok: true })
  await p
  assert.deepEqual(invoked, ['onboarding:open-vscode'])
  assert.equal(useOnboarding.getState().companionError, undefined)
  assert.equal(useOnboarding.getState().opening, false)
  assert.equal(row().state, 'watching')
})

test('Open VS Code that still fails: Try again and Skip, never the same dead end', async () => {
  reset()
  answers['onboarding:open-vscode'] = () => ({ ok: false, reason: 'failed' })
  await runAction('open-vscode', COMP)
  const r = row()
  assert.equal(useOnboarding.getState().companionError, 'again')
  assert.equal(r.action?.label, 'Try again')
  assert.ok(canSkip(r))
  assert.ok(words(r.detail) <= 12)
})

test("nothing bundled (dev, the stage): falls back to the engine's install_companion fix", async () => {
  reset()
  answers['onboarding:install-companion'] = () => ({ ok: false, reason: 'no-vsix' })
  await runAction('install-companion', COMP)
  const action = sent.find((m) => (m as { type?: string }).type === 'action') as { payload?: { kind?: string; text?: string } } | undefined
  assert.deepEqual(action?.payload, { kind: 'install', text: 'companion' }, 'the fix the engine really sends (was matched as "install")')
  assert.equal(useOnboarding.getState().installing, true)
  // Older mocks say fix "install": still the fallback.
  reset()
  await runAction('install-companion', { ...COMP, fix: 'install' } as HealthItem)
  assert.ok(sent.some((m) => (m as { type?: string }).type === 'action'))
})

test('a real install failure never sends the engine an install action', async () => {
  reset()
  answers['onboarding:install-companion'] = () => ({ ok: false, reason: 'failed' })
  await runAction('install-companion', COMP)
  assert.ok(!sent.some((m) => (m as { type?: string }).type === 'action'))
})

test('done clears the error; a connected companion wins over any error', () => {
  reset()
  useOnboarding.setState({ companionError: 'failed' })
  features['onboarding:companion']?.({ state: 'done' })
  assert.equal(useOnboarding.getState().companionError, undefined)
  useOnboarding.setState({ companionError: 'again' })
  const s = useOnboarding.getState()
  const ok = deriveRows({ ...s, health: { items: [{ ...COMP, state: 'ok', running: true } as HealthItem] }, connected: true, os: 'mac' }).find((r) => r.id === 'companion')!
  assert.equal(ok.state, 'passed')
})

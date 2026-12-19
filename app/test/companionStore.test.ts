/**
 * What the onboarding store does with main's companion install answer (onboarding/store.ts installCompanion): a real
 * failure shows Try again and Skip (MIC-172), and only the dev cases fall back to the engine's own fix, by the name
 * the engine really sends (health.py: install_companion).
 * Electron's preload is a stub here: window.tut answers invoke from `answers` and records send.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/companionStore.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { HealthItem } from '../../shared/contracts/events'

import { answers, sent } from './fakes/recordingTut'
import { runAction, useOnboarding } from '../src/renderer/src/features/onboarding/store'
import { deriveRows } from '../src/renderer/src/features/onboarding/rowsDerive'
import { canSkip } from '../src/renderer/src/features/onboarding/steps'

// The companion row as the engine really sends it (server/orchestrator/health.py from_probes).
const COMP = { id: 'companion', label: 'VS Code companion', state: 'missing', fix: 'install_companion', required: true } as HealthItem
const row = () => {
  const s = useOnboarding.getState()
  return deriveRows({ ...s, health: { items: [COMP] }, connected: true, os: 'mac' }).find((r) => r.id === 'companion')!
}
const reset = () => {
  useOnboarding.setState({ installing: false, companionFailed: false, asked: {} })
  sent.length = 0
}
const actions = () => sent.filter((m) => (m as { type?: string }).type === 'action') as Array<{ payload?: { kind?: string; text?: string } }>

test("nothing bundled (dev, the stage): falls back to the engine's install_companion fix", async () => {
  reset()
  answers['onboarding:install-companion'] = () => ({ ok: false, reason: 'no-vsix' })
  await runAction('install-companion', COMP)
  assert.deepEqual(actions()[0]?.payload, { kind: 'install', text: 'companion' }, 'the fix the engine really sends (was matched as "install")')
  assert.equal(useOnboarding.getState().installing, true)
  // Older mocks say fix "install": still the fallback.
  reset()
  await runAction('install-companion', { ...COMP, fix: 'install' } as HealthItem)
  assert.equal(actions().length, 1)
})

test('a real install failure never sends the engine an install action: Try again and Skip instead', async () => {
  for (const reason of ['failed', 'no-vscode']) {
    reset()
    answers['onboarding:install-companion'] = () => ({ ok: false, reason })
    await runAction('install-companion', COMP)
    assert.equal(actions().length, 0, reason)
    assert.equal(useOnboarding.getState().companionFailed, true, reason)
    const r = row()
    assert.notEqual(r.word, 'Watching', reason)
    assert.equal(r.action?.label, 'Try again', reason)
    assert.ok(canSkip(r), reason)
  }
})

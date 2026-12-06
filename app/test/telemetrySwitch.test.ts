/**
 * Settings changes wait for Apply (settings/draft.ts), except a privacy step back: turning "Share crash reports and
 * usage" OFF is saved at once (prefs:set reaches main, which reads prefs.json on every telemetry tick). Turning it on
 * still waits for Apply. Both Settings panels (sections/Privacy.tsx, v4/Panels.tsx) use the same switch handler.
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/telemetrySwitch.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'

const invoked: Array<[string, unknown]> = []
const data: Record<string, string> = {}
const g = globalThis as Record<string, unknown>
g.localStorage = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = String(v)), removeItem: (k: string) => void delete data[k] }
g.window = {
  tut: {
    platform: { os: 'mac', keys: {}, pillTop: 0 },
    onEvent: () => () => {},
    onStatus: () => () => {},
    on: () => () => {},
    onFeature: () => () => {},
    emit: () => {},
    ready: () => {},
    send: () => {},
    // main's prefs:set answers with the merged prefs, as main/prefs.ts does
    invoke: (channel: string, arg?: unknown): Promise<unknown> => {
      invoked.push([channel, arg])
      return Promise.resolve(channel === 'prefs:set' ? { ...P.usePrefs.getState(), ...(arg as object) } : null)
    }
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
}
g.location ??= { hash: '', search: '', pathname: '/' }

const P = require('../src/renderer/src/core/prefs') as typeof import('../src/renderer/src/core/prefs')
const D = require('../src/renderer/src/features/settings/draft') as typeof import('../src/renderer/src/features/settings/draft')

const sets = (): unknown[] => invoked.filter(([c]) => c === 'prefs:set').map(([, a]) => a)
const staged = (): number => Object.keys(D.useDraft.getState().prefs).length

describe('Share crash reports and usage', () => {
  beforeEach(() => {
    D.discardDraft()
    invoked.length = 0
  })

  test('turning it off is saved at once, with no Apply', () => {
    P.usePrefs.setState({ shareTelemetry: true })
    D.stageShareTelemetry(false)
    assert.equal(P.usePrefs.getState().shareTelemetry, false, 'off right away in this window')
    assert.deepEqual(sets(), [{ shareTelemetry: false }], 'and sent to main, which saves prefs.json')
    assert.equal(staged(), 0, 'nothing left waiting for Apply')
  })

  test('turning it on waits for Apply', () => {
    P.usePrefs.setState({ shareTelemetry: false })
    D.stageShareTelemetry(true)
    assert.equal(P.usePrefs.getState().shareTelemetry, false, 'not on yet')
    assert.deepEqual(sets(), [])
    assert.equal(staged(), 1)
    D.applyDraft()
    assert.equal(P.usePrefs.getState().shareTelemetry, true)
    assert.deepEqual(sets(), [{ shareTelemetry: true }])
  })

  test('on, then off before Apply: never on, and Apply has nothing left to turn on', () => {
    P.usePrefs.setState({ shareTelemetry: false })
    D.stageShareTelemetry(true)
    D.stageShareTelemetry(false)
    assert.equal(staged(), 0)
    D.applyDraft()
    assert.equal(P.usePrefs.getState().shareTelemetry, false)
    assert.ok(!sets().some((p) => (p as { shareTelemetry?: boolean }).shareTelemetry === true))
  })

  test('off does not apply the learner’s other staged changes', () => {
    P.usePrefs.setState({ shareTelemetry: true, launchAtLogin: false })
    D.stagePrefs({ launchAtLogin: true })
    D.stageShareTelemetry(false)
    assert.deepEqual(D.useDraft.getState().prefs, { launchAtLogin: true }, 'still staged')
    assert.deepEqual(sets(), [{ shareTelemetry: false }])
  })

  test('both Settings panels use it', () => {
    const dir = join(__dirname, '../src/renderer/src/features/settings')
    for (const f of ['sections/Privacy.tsx', 'v4/Panels.tsx']) {
      const src = readFileSync(join(dir, f), 'utf8')
      assert.match(src, /label="Share crash reports and usage" on=\{share === true\} onChange=\{stageShareTelemetry\}/, f)
      assert.doesNotMatch(src, /stagePrefs\(\{ shareTelemetry/, f)
    }
  })
})

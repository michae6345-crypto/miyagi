/**
 * Social is off for launch (common/flags.ts SOCIAL_ENABLED = false, ship review Dec 6): with the flag off, main never
 * calls miyagi-cloud's /v1/social (no handler reaches it, no pass is counted or synced, nothing on sign-in, no timer),
 * and the home window has no Friends or Leaderboards page, sidebar row or shortcut. The same steps with the flag on
 * do reach /v1/social, so the check can fail.
 *
 * Run from app/: node --import tsx --import ./test/setup.mjs --test --test-force-exit test/socialOff.test.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { SOCIAL_ENABLED } from '../src/common/flags'
import socialFeature, { CHANNELS, setupSocial, type SocialSetup } from '../src/main/features/social'
import type { MainContext } from '../src/main/context'

// The renderer's shell store pulls in Vite-only modules (the feature registry, assets): empty stand-ins.
const stubs = mkdtempSync(join(tmpdir(), 'social-off-'))
writeFileSync(join(stubs, 'empty.mjs'), 'export const scenarios = {}\nexport const defineFeature = (f) => f\nexport default ""')
const EMPTY = pathToFileURL(join(stubs, 'empty.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (/(^|\/)mock\/scenarios$/.test(specifier) || (context.parentURL?.includes('/src/renderer/') && /(^|\/)registry$/.test(specifier))) return { url: EMPTY, shortCircuit: true }
    if (/\.(svg|png|jpe?g|webp|css|mp3|wav|woff2?)(\?.*)?$|\?(raw|url|inline)$/.test(specifier)) return { url: EMPTY, shortCircuit: true }
    return next(specifier, context)
  }
})

/** Every argument a renderer call could carry, so each channel has a well-formed call to make. */
const ARGS: Record<string, unknown> = {
  patch: { name: 'Sam', global: true, band: '13-17', bon: { skin: 'sky', level: 2 } },
  add: { code: 'K7QM4ZXP' },
  accept: { id: 'u_maya000000' },
  remove: { id: 'u_maya000000' },
  block: { id: 'u_maya000000' },
  unblock: { id: 'u_maya000000' },
  history: { id: 'u_maya000000', after: 3 },
  send: { id: 'u_maya000000', text: 'hi' },
  read: { id: 'u_maya000000', upto: 4 },
  report: { id: 'u_maya000000', reason: 'spam' },
  board: { board: 'league', week: 'this' }
}

type Rig = {
  ctx: Pick<MainContext, 'app' | 'engine' | 'handle'>
  handlers: Map<string, (...a: unknown[]) => unknown>
  emit: (m: unknown) => void
  dir: string
}

function rig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'social-off-data-'))
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const listeners: Array<(m: unknown) => void> = []
  const ctx = {
    app: { getPath: () => dir },
    engine: { onEvent: (fn: (m: unknown) => void) => void listeners.push(fn) },
    handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn)
  } as unknown as Pick<MainContext, 'app' | 'engine' | 'handle'>
  return { ctx, handlers, emit: (m) => listeners.forEach((fn) => fn(m)), dir }
}

/** Everything that could reach the cloud: every call, counted passes, a sign-in, every timer firing. */
async function exercise(r: Rig, hooks: { signIn: Array<() => void>; timers: Array<() => void> }): Promise<unknown[]> {
  const answers: unknown[] = []
  for (const ch of CHANNELS) {
    const fn = r.handlers.get(`social:${ch}`)
    if (fn) answers.push(await fn(ARGS[ch] ?? {}))
  }
  for (let i = 0; i < 3; i++) r.emit({ type: 'step.passed', payload: { counted: true } })
  for (const fn of hooks.signIn) fn()
  for (const fn of hooks.timers) fn()
  await new Promise((done) => setTimeout(done, 20))
  return answers
}

describe('social off (common/flags.ts SOCIAL_ENABLED)', () => {
  let calls: string[]
  let realFetch: typeof fetch
  beforeEach(() => {
    calls = []
    realFetch = globalThis.fetch
    // Anything that reaches for the network at all is recorded (and answered, so a bug shows as a call, not a throw).
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test('the flag ships off', () => {
    assert.equal(SOCIAL_ENABLED, false)
  })

  const setup = (enabled: boolean, hooks: { signIn: Array<() => void>; timers: Array<() => void> }): SocialSetup => ({
    enabled,
    deps: { fetch: (i, init) => fetch(i, init), base: () => 'https://cloud.test', token: async () => 'token', refresh: async () => 'token' },
    isSignedIn: () => true,
    onSignedIn: (fn) => void hooks.signIn.push(fn),
    every: (fn) => void hooks.timers.push(fn)
  })

  test('off: no call to /v1/social, nothing counted, nothing on sign-in, no timer', async () => {
    const r = rig()
    const hooks = { signIn: [] as Array<() => void>, timers: [] as Array<() => void> }
    setupSocial(r.ctx, setup(SOCIAL_ENABLED, hooks))
    const answers = await exercise(r, hooks)
    assert.deepEqual(calls, [])
    assert.equal(hooks.signIn.length, 0, 'no sign-in hook')
    assert.equal(hooks.timers.length, 0, 'no polling timer')
    assert.ok(!existsSync(join(r.dir, 'social-activity.json')), 'no step counts kept')
    // The renderer still gets an answer to every call: its pages read it as "off".
    assert.equal(answers.length, CHANNELS.length)
    for (const a of answers) assert.deepEqual(a, { error: 'social_unavailable' })
    rmSync(r.dir, { recursive: true, force: true })
  })

  test('the real feature, as main loads it: no network at all', async () => {
    const r = rig()
    socialFeature.setup(r.ctx as MainContext)
    await exercise(r, { signIn: [], timers: [] })
    assert.deepEqual(calls, [])
    assert.ok(!existsSync(join(r.dir, 'social-activity.json')))
    rmSync(r.dir, { recursive: true, force: true })
  })

  test('on (the control): the same steps do reach /v1/social', async () => {
    const r = rig()
    const hooks = { signIn: [] as Array<() => void>, timers: [] as Array<() => void> }
    setupSocial(r.ctx, setup(true, hooks))
    await exercise(r, hooks)
    assert.ok(calls.some((u) => u === 'https://cloud.test/v1/social/me'), 'a profile call')
    assert.ok(calls.some((u) => u === 'https://cloud.test/v1/social/activity'), 'the activity sync')
    assert.ok(existsSync(join(r.dir, 'social-activity.json')))
    rmSync(r.dir, { recursive: true, force: true })
  })

  test('the home window: no Friends or Leaderboards page, row or shortcut', async () => {
    const g = globalThis as Record<string, unknown>
    const data: Record<string, string> = {}
    g.localStorage ??= { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v), removeItem: (k: string) => void delete data[k] }
    g.window ??= {
      tut: { platform: { os: 'mac', keys: {}, pillTop: 0 }, onEvent: () => () => {}, onStatus: () => () => {}, on: () => () => {}, onFeature: () => () => {}, emit: () => {}, ready: () => {}, send: () => {}, invoke: () => Promise.resolve(null) },
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
    }
    g.location ??= { hash: '', search: '', pathname: '/' }
    const shell = await import('../src/renderer/src/features/shell/store')
    const ids = shell.PAGES.map((p) => p.id)
    assert.deepEqual(ids, ['home', 'lessons', 'skills', 'progress', 'settings', 'account'], '⌘1..⌘6 keep their pages')
    assert.equal(shell.isPage('friends'), false)
    assert.equal(shell.isPage('leaderboards'), false)
    shell.setPage('friends')
    shell.setPage('leaderboards')
    assert.equal(shell.useShell.getState().page, 'home')
    assert.ok(!shell.useShell.getState().visited.some((p) => shell.SOCIAL_PAGES.includes(p)))
  })
})

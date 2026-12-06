/**
 * Ship check: what a Mac build from main must carry for the demo, and the dev-only switches a built app must never
 * turn on. Read-only and offline: no bundle is built (scripts/bundle-engine.mjs is read as text, pruneSrc runs on a
 * temp tree), nothing is fetched, no engine starts. The engine side of the same check is scripts/tests/test_ship_flags.py.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { describe, test } from 'node:test'
// @ts-expect-error plain .mjs build script, no types
import * as bt from '../scripts/bundle-target.mjs'
import { DEFAULT_RELEASE_REPO, OFFICIAL_RELEASE_REPO, sourceForRun } from '../src/renderer/src/features/updates/manifest'
import { enginePins, launchPins, pythonEnv } from '../src/main/localEngine'
import { offlineSafe } from '../src/main/offlineSafe'

const APP = join(__dirname, '..')
const REPO = join(APP, '..')
const read = (p: string): string => readFileSync(join(REPO, p), 'utf8')
const tracked = (p: string): boolean => {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', p], { cwd: REPO, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const bundleScript = readFileSync(join(APP, 'scripts', 'bundle-engine.mjs'), 'utf8')
/** bundle-engine.mjs's PATHS: what `git archive` puts in Resources/engine/src. */
const PATHS: string[] = JSON.parse((bundleScript.match(/const PATHS = (\[[^\]]*\])/)?.[1] ?? '[]').replace(/'/g, '"'))

/** Everything the neural-net demo and the Blender example read at run time (paths in the repo = paths in engine/src). */
const DEMO_ASSETS = [
  'demo/cache/lessons/text-nn-from-scratch.json', // curated.LESSON_FILE
  'demo/nn-start.py', // curated.STARTER_FILE
  'demo/cache/stage/nn-runs.json', // stage.RUNS_FILE
  'demo/cache/coach/nn4.json', // stage.COACH_FILE
  ...[1, 2, 3, 4, 5, 6].flatMap((n) => ['explain', 'hint0', 'hint1', 'answer'].map((k) => `demo/cache/cards/nn${n}-${k}.json`)),
  ...[1, 2, 3, 4, 5, 6].map((n) => `demo/cache/diagrams/nn${n}-network.json`),
  'blender-addon/start_bridge.py', // server/workspace/blender_ext.py
  'blender-addon/dump_scene.py',
  'blender-addon/miyagi_bridge/__init__.py',
  'blender-addon/miyagi_bridge/blender_manifest.toml',
]

describe('the engine bundle carries the demo', () => {
  test('bundle-engine.mjs archives the engine, the demo cache and the Blender add-on', () => {
    for (const p of ['server', 'shared', 'cli', 'demo', 'blender-addon']) assert.ok(PATHS.includes(p), `PATHS has ${p}: ${PATHS.join(', ')}`)
  })

  test('every demo asset is git-tracked (git archive ships tracked files only) and under a bundled path', () => {
    for (const a of DEMO_ASSETS) {
      assert.ok(tracked(a), `${a} is tracked`)
      assert.ok(PATHS.includes(a.split('/')[0]), `${a} is under a bundled path`)
      assert.doesNotThrow(() => (a.endsWith('.json') ? JSON.parse(read(a)) : read(a)), `${a} reads`)
    }
  })

  test('the curated lesson and engine paths still name these files', () => {
    assert.match(read('server/orchestrator/curated.py'), /DEMO_CACHE \/ "lessons" \/ "text-nn-from-scratch\.json"/)
    assert.match(read('server/orchestrator/curated.py'), /REPO_ROOT \/ "demo" \/ "nn-start\.py"/)
    assert.match(read('server/orchestrator/stage.py'), /DEMO_CACHE \/ "stage" \/ "nn-runs\.json"/)
    assert.match(read('server/orchestrator/config.py'), /DEMO_CACHE = REPO_ROOT \/ "demo" \/ "cache"/)
  })

  test('no .gitattributes drops a bundled path from git archive', () => {
    const files = execFileSync('git', ['ls-files', '.gitattributes', '*/.gitattributes'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean)
    for (const f of files) assert.ok(!/export-ignore/.test(read(f)), `${f} has export-ignore`)
  })

  test('pruneSrc drops engine tests only, never the demo cache or the add-on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-ship-'))
    try {
      const keep = ['demo/cache/lessons/text-nn-from-scratch.json', 'demo/cache/tests/kept.json', 'blender-addon/tests/kept.py', 'server/orchestrator/curated.py']
      for (const f of [...keep, 'server/tests/test_x.py', 'server/conftest.py']) {
        mkdirSync(join(dir, f, '..'), { recursive: true })
        writeFileSync(join(dir, f), 'x')
      }
      bt.pruneSrc(dir)
      for (const f of keep) assert.ok(existsSync(join(dir, f)), `${f} kept`)
      assert.ok(!existsSync(join(dir, 'server', 'tests')), 'server/tests pruned')
      assert.ok(!existsSync(join(dir, 'server', 'conftest.py')), 'conftest pruned')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the VS Code companion: everything extension.js needs is a top-level file the .vsix packs', () => {
    const pkg = JSON.parse(read('vscode-ext/package.json')) as { name: string; publisher: string; version: string; main: string; icon?: string; dependencies?: object }
    assert.ok(pkg.name && pkg.publisher && /^\d+\.\d+\.\d+$/.test(pkg.version))
    // The version the companion reports (/health, ready) is the one the .vsix is named for and the app compares.
    assert.equal(/^const VERSION = '([^']+)';$/m.exec(read('vscode-ext/extension.js'))?.[1], pkg.version, 'extension.js VERSION = package.json version')
    assert.equal(pkg.main.replace(/^\.\//, ''), 'extension.js', 'bundleCompanion packs extension.js')
    assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, 'no npm dependencies (the .vsix has no node_modules)')
    for (const f of ['extension.js', ...(pkg.icon ? [pkg.icon] : [])]) assert.ok(tracked(`vscode-ext/${f}`), `vscode-ext/${f} tracked`)
    // Only node built-ins and vscode: a relative require would be missing from the .vsix.
    for (const m of read('vscode-ext/extension.js').matchAll(/require\(['"]([^'"]+)['"]\)/g)) assert.ok(!m[1].startsWith('.'), `extension.js requires ${m[1]}`)
  })

  test('electron-builder copies the engine and the companion into Resources', () => {
    const yml = readFileSync(join(APP, 'electron-builder.yml'), 'utf8')
    const mac = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\ndmg:'))
    assert.match(mac, /- from: build\/engine\n\s+to: engine\n/)
    assert.match(mac, /- from: build\/engine\/vscode\n\s+to: vscode\n/)
    assert.ok(!/LSEnvironment/.test(yml), 'no LSEnvironment: a built app gets no env switches from its Info.plist')
  })
})

describe('updates, versions', () => {
  test('the update check reads adrian-erlikhman/miyagi, and a packaged build ignores the environment', () => {
    assert.equal(OFFICIAL_RELEASE_REPO, 'adrian-erlikhman/miyagi')
    assert.equal(DEFAULT_RELEASE_REPO, 'adrian-erlikhman/miyagi')
    const s = sourceForRun(true, { MIYAGI_RELEASE_REPO: 'someone/else', MIYAGI_UPDATE_URL: 'off' }, 'mac')
    assert.equal(s?.url, 'https://api.github.com/repos/adrian-erlikhman/miyagi/releases/tags/mac')
  })

  test('package.json and package-lock.json name the same version', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { version: string }
    const lock = JSON.parse(readFileSync(join(APP, 'package-lock.json'), 'utf8')) as { version: string; packages: Record<string, { version?: string }> }
    assert.equal(lock.version, pkg.version)
    assert.equal(lock.packages[''].version, pkg.version)
  })
})

describe('dev-only switches stay off in a built app', () => {
  const DANGEROUS = ['DEMO', 'MIYAGI_STAGE', 'MIYAGI_DEBUG_ROUTES', 'MIYAGI_SKIP_LOGIN', 'MIYAGI_VOICE', 'MIYAGI_ALLOW_OPUS', 'MIYAGI_OFFLINE_SAFE']

  test('the engine env a packaged app builds from a clean env sets none of them, and keeps Gemini off', (t) => {
    if (offlineSafe({})) return t.skip('this Mac has ~/miyagi/offline-safe (DEMO=1 on purpose)')
    const env = pythonEnv({}, '/nonexistent/miyagi/engine', '/nonexistent/python3', 8787, true)
    for (const k of DANGEROUS) assert.equal(env[k], undefined, `${k} is not set`)
    assert.equal(env.LESSON_ENGINE, 'claude', 'Gemini is never called')
    assert.equal(env.ORCH_AUTOSTART, '0')
    assert.equal(env.ORCH_AUTO_RESUME, '0')
    for (const k of DANGEROUS) {
      assert.equal(enginePins({}, true)[k], undefined)
      assert.equal(launchPins({})[k], undefined)
    }
  })

  test('offline-safe is off without its env var or marker file', () => {
    assert.equal(offlineSafe({}, mkdtempSync(join(tmpdir(), 'miyagi-home-'))), false)
  })

  test('nothing in the app or its build scripts turns a dev switch on', () => {
    const files: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d)) {
        const p = join(d, e)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx|mjs|js|sh)$/.test(e) && !/\.check\.ts$/.test(e)) files.push(p)
      }
    }
    for (const d of ['src', 'scripts']) walk(join(APP, d))
    const pkg = readFileSync(join(APP, 'package.json'), 'utf8')
    const scripts = JSON.stringify((JSON.parse(pkg) as { scripts: object }).scripts)
    const names = DANGEROUS.filter((k) => k !== 'MIYAGI_OFFLINE_SAFE').join('|')
    const assign = new RegExp(`(process\\.env\\.(${names})\\s*=[^=])|(\\b(${names}):\\s*'1')|(\\bexport\\s+(${names})=1)`)
    for (const f of files) {
      const src = readFileSync(f, 'utf8').replace(/^\s*(\*|\/\/|#).*$/gm, '')
      // offlineSafe.ts sets DEMO=1 on purpose (the hidden live-demo mode, coach stubbed, checks real).
      if (relative(APP, f) === join('src', 'main', 'offlineSafe.ts')) continue
      assert.ok(!assign.test(src), `${relative(APP, f)} sets a dev switch`)
    }
    assert.ok(!new RegExp(`\\b(${names})=1`).test(scripts), 'package.json scripts set a dev switch')
  })
})

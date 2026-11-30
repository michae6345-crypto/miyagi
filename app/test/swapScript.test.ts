/**
 * The auto-install swap helper (features/updates/install.ts swapScript), run for real with /bin/bash in a temp folder.
 * Nothing outside that folder is touched: the bundles are fake (a Contents/Info.plist and a marker file), and
 * codesign, pgrep, open, PlistBuddy, mv, rm and ditto are fakes on a PATH put first. The file tools log every call
 * and refuse (exit 97, an OUTSIDE line) any path outside the temp folder before handing over to the real tool; the
 * others never call anything real. Each test checks the log for OUTSIDE and for paths outside the folder.
 *
 *   swaps                 the old app aside, the staged one in place, the old one and the staging removed, one log line
 *   relaunch              open runs only when asked (Restart), and only on the bundle
 *   already newer         an hourly ship or a dragged dmg got there first: staging removed, the app left alone
 *   restore on failure    the move of the staged app fails: the old one goes back
 *   a new instance        something runs from the bundle again: give up, keep the staging for the next quit
 *   checks                a staged app that fails codesign is removed; an old pid that never ends keeps everything;
 *                         bad arguments touch nothing
 */
import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { APP_DR, APP_ID, swapArgs, swapScript } from '../src/renderer/src/features/updates/install'

type World = {
  root: string
  bundle: string
  staged: string
  stageDir: string
  updates: string
  script: string
  ctl: (name: string, on?: boolean) => void
  calls: () => string[]
  run: (o: { pid: number; relaunch: boolean; version?: string; staged?: string; bundle?: string; onStart?: (pid: number) => void }) => Promise<{ code: number; stderr: string }>
}

function plist(id: string, version: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0">',
    '<dict>',
    '  <key>CFBundleIdentifier</key>',
    `  <string>${id}</string>`,
    '  <key>CFBundleShortVersionString</key>',
    `  <string>${version}</string>`,
    '</dict>',
    '</plist>',
    ''
  ].join('\n')
}

function makeBundle(at: string, version: string, marker: string, id = APP_ID): void {
  mkdirSync(join(at, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(join(at, 'Contents', 'Info.plist'), plist(id, version))
  writeFileSync(join(at, 'Contents', 'MacOS', 'marker'), marker)
}

const version = (bundle: string): string => /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/.exec(readFileSync(join(bundle, 'Contents', 'Info.plist'), 'utf8'))?.[1] ?? ''
const marker = (bundle: string): string => readFileSync(join(bundle, 'Contents', 'MacOS', 'marker'), 'utf8')

/** A fake tool: a bash script that logs its call and does what `body` says. */
function fake(bin: string, name: string, body: string): void {
  const f = join(bin, name)
  writeFileSync(f, `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "$FAKE_ROOT/calls.log"\n${body}\n`)
  chmodSync(f, 0o755)
}

/** Refuse any absolute path argument outside the temp folder (logged as OUTSIDE), then run the real tool. */
const guarded = (name: string, real: string, extra = ''): string => `for a in "$@"; do
  case "$a" in
    -*) ;;
    "$FAKE_ROOT"/*) ;;
    /*) printf 'OUTSIDE %s %s\\n' "${name}" "$a" >> "$FAKE_ROOT/calls.log"; exit 97 ;;
  esac
done
${extra}
exec ${real} "$@"`

function makeWorld(): World {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'miyagi-swap-')))
  const bin = join(root, 'bin')
  const ctlDir = join(root, 'ctl')
  mkdirSync(bin)
  mkdirSync(ctlDir)
  const bundle = join(root, 'Applications', 'miyagi.app')
  const updates = join(root, 'userData', 'updates')
  const stageDir = join(updates, '0.1.5')
  const staged = join(stageDir, 'miyagi.app')
  makeBundle(bundle, '0.1.1', 'old')
  makeBundle(staged, '0.1.5', 'new')
  const script = join(updates, 'swap.sh')
  writeFileSync(script, swapScript(), { mode: 0o700 })

  // busy-after-sign: miyagi is opened again while the slow deep codesign runs (pgrep sees it from then on).
  fake(bin, 'codesign', '[ -f "$FAKE_ROOT/ctl/codesign-fail" ] && exit 3\n[ -f "$FAKE_ROOT/ctl/busy-after-sign" ] && : > "$FAKE_ROOT/ctl/pgrep-busy"\nexit 0')
  fake(bin, 'pgrep', '[ -f "$FAKE_ROOT/ctl/pgrep-busy" ] && { echo 99999; exit 0; }\nexit 1')
  fake(bin, 'open', guarded('open', '/usr/bin/true'))
  fake(
    bin,
    'PlistBuddy',
    `${guarded('PlistBuddy', '/usr/bin/true').replace(/\nexec .*$/, '')}
key="\${2#Print :}"
v="$(/usr/bin/grep -A1 "<key>$key</key>" "$3" 2>/dev/null | /usr/bin/sed -n 's:.*<string>\\(.*\\)</string>.*:\\1:p' | /usr/bin/head -1)"
[ -n "$v" ] || exit 1
printf '%s\\n' "$v"`
  )
  // mv-slow: the move of the staged app takes a second (a logout signal can land in it); in-mv says it started.
  fake(
    bin,
    'mv',
    guarded(
      'mv',
      '/bin/mv',
      '[ -f "$FAKE_ROOT/ctl/mv-fail-staged" ] && [ "${1:-}" = "$FAKE_STAGED" ] && exit 1\n[ -f "$FAKE_ROOT/ctl/mv-slow" ] && [ "${1:-}" = "$FAKE_STAGED" ] && { : > "$FAKE_ROOT/ctl/in-mv"; /bin/sleep 1; }'
    )
  )
  fake(bin, 'rm', guarded('rm', '/bin/rm'))
  fake(bin, 'ditto', guarded('ditto', '/usr/bin/ditto'))

  return {
    root,
    bundle,
    staged,
    stageDir,
    updates,
    script,
    ctl: (name, on = true) => (on ? writeFileSync(join(ctlDir, name), '') : rmSync(join(ctlDir, name), { force: true })),
    calls: () => (existsSync(join(root, 'calls.log')) ? readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []),
    run: (o) =>
      new Promise((resolve) => {
        const args = swapArgs({ pid: o.pid, bundle: o.bundle ?? bundle, staged: o.staged ?? staged, version: o.version ?? '0.1.5', relaunch: o.relaunch })
        const env = {
          // The fakes first; no /usr/sbin or /usr/libexec, so nothing real can stand in for a fake.
          PATH: `${bin}:/usr/bin:/bin`,
          HOME: join(root, 'home'),
          LC_ALL: 'C',
          FAKE_ROOT: root,
          FAKE_STAGED: o.staged ?? staged,
          SWAP_TICK: '0.05',
          SWAP_PID_TICKS: '40',
          SWAP_QUIET_TICKS: '2',
          SWAP_BUSY_TICKS: '8'
        }
        const cp = execFile('/bin/bash', [script, ...args], { env, timeout: 20_000 }, (err, _stdout, stderr) => {
          const code = !err ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1
          resolve({ code, stderr: String(stderr) })
        })
        if (cp.pid) o.onStart?.(cp.pid)
      })
  }
}

/** A process that ends after `ms` (the quitting miyagi). Node reaps it, so kill -0 sees it go. */
function quitting(ms: number): ChildProcess {
  return spawn('/bin/sleep', [String(ms / 1000)], { stdio: 'ignore' })
}

let w: World
const children: ChildProcess[] = []
beforeEach(() => {
  w = makeWorld()
})
afterEach(() => {
  for (const c of children.splice(0)) c.kill('SIGKILL')
  // Every call stayed inside the temp folder.
  const calls = w.calls()
  assert.deepEqual(
    calls.filter((l) => l.startsWith('OUTSIDE')),
    [],
    'a fake was asked to act outside the temp folder'
  )
  for (const l of calls) for (const p of l.split(' ').filter((t) => t.startsWith('/'))) assert.ok(p.startsWith(w.root), `${l} names a path outside the temp folder`)
  rmSync(w.root, { recursive: true, force: true })
})

const swapLog = (): string => (existsSync(join(w.updates, 'swap.log')) ? readFileSync(join(w.updates, 'swap.log'), 'utf8') : '')
const opens = (): string[] => w.calls().filter((l) => l.startsWith('open '))
const siblings = (): string[] => readdirSync(join(w.root, 'Applications'))

describe('the swap helper, for real in a temp folder', () => {
  test('swaps once the old miyagi quits: the staged app in place, the old one and the staging gone, one log line', async () => {
    const old = quitting(300)
    children.push(old)
    const r = await w.run({ pid: old.pid!, relaunch: false })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(version(w.bundle), '0.1.5')
    assert.equal(marker(w.bundle), 'new')
    assert.deepEqual(siblings(), ['miyagi.app'], 'no .old copy left')
    assert.equal(existsSync(w.stageDir), false, 'staging removed')
    assert.match(swapLog(), /installed 0\.1\.5 over 0\.1\.1\n$/)
    assert.equal(swapLog().trim().split('\n').length, 1)
    assert.deepEqual(opens(), [], 'no relaunch unless asked')
    const sign = w.calls().find((l) => l.startsWith('codesign '))
    assert.ok(sign?.includes('--verify --deep --strict'), sign)
    assert.ok(sign?.includes(`-R=${APP_DR}`), 'the staged app is checked against our requirement')
    assert.equal(statSync(w.script).mode & 0o777, 0o700)
  })

  test('relaunch: open runs once, on the bundle, only when asked', async () => {
    const r = await w.run({ pid: 999_999, relaunch: true })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(marker(w.bundle), 'new')
    assert.deepEqual(opens(), [`open ${w.bundle}`])
  })

  test('already as new or newer (an hourly ship got there first): staging removed, the app left alone, relaunch kept', async () => {
    for (const have of ['0.1.5', '0.2.0', '1.0.0']) {
      makeBundle(w.bundle, have, 'shipped')
      makeBundle(w.staged, '0.1.5', 'new')
      const r = await w.run({ pid: 999_999, relaunch: true })
      assert.equal(r.code, 0, r.stderr)
      assert.equal(version(w.bundle), have)
      assert.equal(marker(w.bundle), 'shipped')
      assert.equal(existsSync(w.stageDir), false)
      assert.match(swapLog(), new RegExp(`removed 0\\.1\\.5: ${have.replace(/\./g, '\\.')} is installed\\n$`))
    }
    assert.equal(opens().length, 3, 'the learner asked for Restart: miyagi opens again')
  })

  test('a prerelease of the same version sorts below it: swapped', async () => {
    makeBundle(w.bundle, '0.1.5-beta.1', 'beta')
    const r = await w.run({ pid: 999_999, relaunch: false })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(marker(w.bundle), 'new', '0.1.5-beta.1 < 0.1.5: swapped')
  })

  test('restore on failure: the staged app does not move, the old one goes back', async () => {
    w.ctl('mv-fail-staged')
    const r = await w.run({ pid: 999_999, relaunch: true })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(version(w.bundle), '0.1.1')
    assert.equal(marker(w.bundle), 'old')
    assert.deepEqual(siblings(), ['miyagi.app'], 'the .old copy went back in place')
    assert.match(swapLog(), /kept 0\.1\.1: the swap to 0\.1\.5 failed\n$/)
    assert.deepEqual(opens(), [`open ${w.bundle}`], 'Restart still brings miyagi back (the old one)')
  })

  test('a logout signal between the two moves is ignored: the swap still finishes', async () => {
    w.ctl('mv-slow')
    let helper = 0
    const done = w.run({ pid: 999_999, relaunch: false, onStart: (pid) => (helper = pid) })
    const inMv = join(w.root, 'ctl', 'in-mv')
    const end = Date.now() + 10_000
    while (!existsSync(inMv) && Date.now() < end) await new Promise((r) => setTimeout(r, 20))
    assert.ok(existsSync(inMv), 'the helper reached the move of the staged app')
    process.kill(helper, 'SIGTERM')
    const r = await done
    assert.equal(r.code, 0, `the helper was not killed mid-swap: ${r.stderr}`)
    assert.equal(marker(w.bundle), 'new')
    assert.deepEqual(siblings(), ['miyagi.app'], 'no .old copy left behind')
    assert.match(swapLog(), /installed 0\.1\.5 over 0\.1\.1\n$/)
  })

  test('a new instance runs from the bundle: give up, keep the staging for the next quit, open nothing', async () => {
    w.ctl('pgrep-busy')
    const r = await w.run({ pid: 999_999, relaunch: true })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.staged), true, 'staging kept')
    assert.match(swapLog(), /kept 0\.1\.5: miyagi is running again\n$/)
    assert.deepEqual(opens(), [])
    const pgrep = w.calls().find((l) => l.startsWith('pgrep '))
    assert.ok(pgrep?.includes('-f --'), pgrep)
    assert.ok(pgrep?.includes('/Contents/'), 'it looks for processes running from the bundle')
  })

  test('miyagi is opened again during the checks: no swap, the running app and the staging kept', async () => {
    w.ctl('busy-after-sign')
    const r = await w.run({ pid: 999_999, relaunch: true })
    assert.equal(r.code, 0, r.stderr)
    assert.ok(w.calls().some((l) => l.startsWith('codesign ')), 'it got past the first wait')
    assert.equal(marker(w.bundle), 'old', 'the running copy was not moved')
    assert.equal(existsSync(w.staged), true, 'staging kept for the next quit')
    assert.equal(marker(w.staged), 'new')
    assert.deepEqual(siblings(), ['miyagi.app'], 'no .old copy')
    const touched = w.calls().filter((l) => /^(mv|rm|ditto) /.test(l) && (l.includes(w.bundle) || l.includes(w.stageDir)))
    assert.deepEqual(touched, [], 'the bundle and the staging were not moved or removed (only the log was written)')
    assert.match(swapLog(), /kept 0\.1\.5: miyagi is running again\n$/)
    assert.deepEqual(opens(), [], 'it is running already')
  })

  test('the staged app fails codesign: staging removed, the app left alone', async () => {
    w.ctl('codesign-fail')
    const r = await w.run({ pid: 999_999, relaunch: false })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.stageDir), false)
    assert.match(swapLog(), /removed 0\.1\.5: it failed its check\n$/)
  })

  test('the staged app is another version than asked, or not ours: removed', async () => {
    makeBundle(w.staged, '0.1.6', 'new')
    await w.run({ pid: 999_999, relaunch: false })
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.stageDir), false)
    makeBundle(w.staged, '0.1.5', 'new', 'com.example.other')
    await w.run({ pid: 999_999, relaunch: false })
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.stageDir), false)
  })

  test('the installed app is not ours: nothing replaced', async () => {
    makeBundle(w.bundle, '0.1.1', 'someone else', 'com.example.other')
    await w.run({ pid: 999_999, relaunch: false })
    assert.equal(marker(w.bundle), 'someone else')
    assert.match(swapLog(), /no miyagi at/)
  })

  test('the old miyagi never quits (a quit that was called off): everything kept', async () => {
    const stuck = quitting(10_000)
    children.push(stuck)
    const r = await w.run({ pid: stuck.pid!, relaunch: true })
    assert.equal(r.code, 0, r.stderr)
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.staged), true)
    assert.match(swapLog(), new RegExp(`kept 0\\.1\\.5: miyagi \\(${stuck.pid}\\) did not quit\\n$`))
    assert.deepEqual(opens(), [])
  })

  test('bad arguments: exit 2 and nothing touched', async () => {
    const cases: Parameters<World['run']>[0][] = [
      { pid: 999_999, relaunch: false, bundle: 'Applications/miyagi.app' },
      { pid: 999_999, relaunch: false, bundle: `${w.root}/Applications/../Applications/miyagi.app` },
      { pid: 999_999, relaunch: false, bundle: `${w.root}/Applications/miyagi` },
      { pid: 999_999, relaunch: false, version: '0.1.6' }, // the staging folder is not named after it
      { pid: 999_999, relaunch: false, version: '0.1.5; rm -rf ~' },
      { pid: 999_999, relaunch: false, staged: join(w.root, 'elsewhere', '0.1.5', 'miyagi.app') }
    ]
    for (const c of cases) {
      const r = await w.run(c)
      assert.equal(r.code, 2, JSON.stringify(c))
    }
    assert.equal(marker(w.bundle), 'old')
    assert.equal(existsSync(w.staged), true)
    assert.equal(swapLog(), '')
    assert.deepEqual(w.calls(), [], 'no tool ran at all')
  })

  test('the log keeps its last 50 lines', async () => {
    writeFileSync(join(w.updates, 'swap.log'), Array.from({ length: 80 }, (_, i) => `old line ${i}`).join('\n') + '\n')
    await w.run({ pid: 999_999, relaunch: false })
    const lines = swapLog().trim().split('\n')
    assert.equal(lines.length, 50)
    assert.equal(lines[0], 'old line 31')
    assert.match(lines.at(-1)!, /installed 0\.1\.5 over 0\.1\.1$/)
  })
})

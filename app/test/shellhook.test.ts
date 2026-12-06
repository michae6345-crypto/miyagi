/**
 * Exact Terminal checks (Dec 6): main's zsh hook installer. Pure rules with fakes, then the real thing where zsh
 * exists: install into a temp home, a real interactive zsh reads that .zshrc, and its commands are recorded only
 * while the lesson flag names a live engine (a killed engine's flag is ignored); Turn off leaves the .zshrc as it was.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { HOOK_ZSH, install, nodeDeps, RC_END, RC_START, refreshHook, remove, status, withoutBlock, type ShellDeps } from '../src/main/features/shellhook'

function fakeDeps(files: Record<string, string>, over: Partial<ShellDeps> = {}): ShellDeps {
  return {
    platform: 'darwin',
    home: '/Users/me',
    env: { SHELL: '/bin/zsh' },
    now: () => 1700000000000,
    read: (p) => (p in files ? files[p] : null),
    write: (p, t) => void (files[p] = t),
    remove: (p) => void delete files[p],
    resolve: (p) => p,
    ...over
  }
}

describe('shell hook: rules', () => {
  test('only zsh on a Mac (or Linux) is supported; bash and Windows say so', () => {
    assert.equal(status(fakeDeps({})).supported, true)
    assert.equal(status(fakeDeps({}, { env: { SHELL: '/bin/bash' } })).supported, false)
    assert.match(install(fakeDeps({}, { env: { SHELL: '/bin/bash' } })).error ?? '', /bash is not supported/)
    assert.equal(status(fakeDeps({}, { platform: 'win32' })).supported, false)
  })
  test('install: the hook, one block, a backup of the old .zshrc; twice is still one block', () => {
    const files: Record<string, string> = { '/Users/me/.zshrc': 'export PATH=/opt/bin:$PATH' }
    const d = fakeDeps(files)
    assert.deepEqual(install(d), { ok: true })
    assert.equal(files['/Users/me/.miyagi/shell/hook.zsh'], HOOK_ZSH)
    assert.equal(files['/Users/me/.miyagi/shell/zshrc.backup-1700000000000'], 'export PATH=/opt/bin:$PATH')
    const rc = files['/Users/me/.zshrc']
    assert.ok(rc.startsWith('export PATH=/opt/bin:$PATH\n\n' + RC_START))
    assert.match(rc, /\[\[ -f "\$HOME\/\.miyagi\/shell\/hook\.zsh" \]\] && source "\$HOME\/\.miyagi\/shell\/hook\.zsh"/)
    install(d)
    assert.equal(files['/Users/me/.zshrc'].split(RC_START).length, 2)
    assert.equal(Object.keys(files).filter((f) => f.includes('backup')).length, 1)
    assert.deepEqual(status(d), { supported: true, shell: 'zsh', installed: true, rc: '~/.zshrc' })
  })
  test('remove: the .zshrc exactly as it was, hook files gone', () => {
    const before = '# mine\nalias ll="ls -l"\n'
    const files: Record<string, string> = { '/Users/me/.zshrc': before }
    const d = fakeDeps(files)
    install(d)
    files['/Users/me/.miyagi/shell/commands.log'] = 'x'
    remove(d)
    assert.equal(files['/Users/me/.zshrc'], before)
    assert.ok(!('/Users/me/.miyagi/shell/hook.zsh' in files) && !('/Users/me/.miyagi/shell/commands.log' in files))
    assert.equal(status(d).installed, false)
  })
  test('no .zshrc yet: one is made with just the block; ZDOTDIR is honoured', () => {
    const files: Record<string, string> = {}
    install(fakeDeps(files, { env: { SHELL: '/bin/zsh', ZDOTDIR: '/Users/me/.config/zsh' } }))
    assert.ok(files['/Users/me/.config/zsh/.zshrc'].startsWith(RC_START))
  })
  test('an install from an older build gets this build\'s hook on launch; off stays off', () => {
    const files: Record<string, string> = { '/Users/me/.zshrc': '' }
    const d = fakeDeps(files)
    install(d)
    files['/Users/me/.miyagi/shell/hook.zsh'] = '# an older hook: [[ -e "$_miyagi_dir/active" ]]'
    assert.equal(refreshHook(d), true)
    assert.equal(files['/Users/me/.miyagi/shell/hook.zsh'], HOOK_ZSH)
    assert.equal(refreshHook(d), false, 'already current')
    remove(d)
    assert.equal(refreshHook(d), false)
    assert.ok(!('/Users/me/.miyagi/shell/hook.zsh' in files), 'Turn off is never undone')
  })
  test('a block someone half-deleted is left alone', () => {
    assert.equal(withoutBlock(`a\n${RC_START}\nsource x\n`), `a\n${RC_START}\nsource x\n`)
    assert.equal(withoutBlock(`a\n\n${RC_START}\nx\n${RC_END}\nb\n`), 'a\nb\n')
  })
})

const zsh = ['/bin/zsh', '/usr/bin/zsh'].find((p) => existsSync(p))

describe('shell hook: a real zsh', { skip: zsh ? false : 'zsh is not installed' }, () => {
  test('records commands only while a lesson runs, and Turn off restores .zshrc', () => {
    const home = mkdtempSync(join(tmpdir(), 'miyagi-zsh-'))
    const real = join(home, 'dotfiles', 'zshrc')
    mkdirSync(join(home, 'dotfiles'))
    writeFileSync(real, 'export MINE=1\n')
    symlinkSync(real, join(home, '.zshrc')) // a dotfiles repo's link survives
    const d: ShellDeps = { ...nodeDeps(), platform: 'darwin', home, env: { SHELL: zsh! } }
    assert.deepEqual(install(d), { ok: true })
    assert.match(readFileSync(real, 'utf8'), /^export MINE=1\n\n# >>> miyagi/)
    const shellDir = join(home, '.miyagi', 'shell')
    const run = (script: string): void => {
      const r = spawnSync(zsh!, ['-i'], { input: script + '\nexit\n', env: { HOME: home, PATH: process.env.PATH, ZDOTDIR: home, TERM: 'dumb' }, encoding: 'utf8', timeout: 20000 })
      assert.equal(r.error, undefined)
    }
    run('echo before') // no lesson: nothing recorded
    assert.ok(!existsSync(join(shellDir, 'commands.log')))
    // A flag the engine left behind when it was killed (its pid is gone): still nothing recorded.
    const gone = spawnSync('true').pid
    const now = Math.floor(Date.now() / 1000)
    writeFileSync(join(shellDir, 'active'), `${gone} ${now}\n`)
    run('echo orphaned')
    assert.ok(!existsSync(join(shellDir, 'commands.log')))
    // A live engine's flag (server/workspace/shell_hook.py set_active: "<pid> <epoch seconds>"); this test stands in.
    writeFileSync(join(shellDir, 'active'), `${process.pid} ${now}\n`)
    mkdirSync(join(home, 'lesson'))
    run(`cd ${join(home, 'lesson')}\necho hi\nfalse\nprint -r -- "café"`)
    const log = readFileSync(join(shellDir, 'commands.log'))
    const text = log.toString('utf8')
    assert.match(text, /^M1 0 [\d.]+ [\d.]+ \d+ 7\n.*\/lessonecho hi$/m)
    assert.match(text, /^M1 1 [\d.]+ [\d.]+ \d+ 5\n.*\/lessonfalse$/m)
    assert.match(text, /^M1 0 [\d.]+ [\d.]+ \d+ 19\n.*print -r -- "café"$/m) // 19 bytes: é is two
    assert.deepEqual(remove(d), { ok: true })
    assert.equal(readFileSync(real, 'utf8'), 'export MINE=1\n')
    assert.ok(!existsSync(join(shellDir, 'hook.zsh')))
    run('echo after') // a shell after Turn off: works, records nothing
    assert.ok(!existsSync(join(shellDir, 'commands.log')))
  })
})

describe('shell hook: never noisy in the learner\'s terminal', { skip: zsh ? false : 'zsh is not installed' }, () => {
  test('a flag deleted between the check and the read prints nothing', () => {
    // The hook's own read line, run where the flag is gone (the race: the lesson ended between [[ -r ]] and read).
    const line = HOOK_ZSH.split('\n').find((l) => l.includes('read -r pid t'))!.trim()
    assert.equal(line, '{ read -r pid t < "$_miyagi_dir/active"; } 2>/dev/null')
    const dir = mkdtempSync(join(tmpdir(), 'miyagi-zsh-race-'))
    const r = spawnSync(zsh!, ['-f', '-c', `_miyagi_dir=${dir}; local pid= t=; ${line}; print -r -- "rc=$? pid=$pid"`], { encoding: 'utf8', timeout: 20000 })
    assert.equal(r.stderr, '')
    assert.equal(r.stdout.trim(), 'rc=1 pid=')
  })
})

describe('shell hook: a learner\'s own zsh options', { skip: zsh ? false : 'zsh is not installed' }, () => {
  test('setopt noclobber: the log is still created and written', () => {
    const home = mkdtempSync(join(tmpdir(), 'miyagi-zsh-noclobber-'))
    writeFileSync(join(home, '.zshrc'), 'setopt noclobber\n')
    const d: ShellDeps = { ...nodeDeps(), platform: 'darwin', home, env: { SHELL: zsh! } }
    assert.deepEqual(install(d), { ok: true })
    const shellDir = join(home, '.miyagi', 'shell')
    writeFileSync(join(shellDir, 'active'), `${process.pid} ${Math.floor(Date.now() / 1000)}\n`)
    const r = spawnSync(zsh!, ['-i'], { input: 'echo one\necho two\nexit\n', env: { HOME: home, PATH: process.env.PATH, ZDOTDIR: home, TERM: 'dumb' }, encoding: 'utf8', timeout: 20000 })
    assert.equal(r.error, undefined)
    assert.doesNotMatch(r.stderr, /file exists|no such file/i)
    const text = readFileSync(join(shellDir, 'commands.log'), 'utf8')
    assert.match(text, /echo one$/m)
    assert.match(text, /echo two$/m)
  })
})

describe('the consent section (features/apps/TerminalChecks)', () => {
  test('nothing changes before Allow: off -> asking only on Turn on; on, no zsh and no main each say so', async () => {
    const { viewOf } = await import('../src/renderer/src/features/apps/model')
    const st = { supported: true, shell: 'zsh', installed: false, rc: '~/.zshrc' }
    assert.equal(viewOf(undefined, false), 'loading')
    assert.equal(viewOf(null, false), 'gone')
    assert.equal(viewOf(st, false), 'off')
    assert.equal(viewOf(st, true), 'asking')
    assert.equal(viewOf({ ...st, installed: true }, false), 'on')
    assert.equal(viewOf({ ...st, supported: false, shell: 'bash' }, true), 'unsupported')
  })
})

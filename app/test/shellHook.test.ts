/**
 * shellHook (integrations, Dec 6): the consent step for Terminal.app / iTerm2. One guarded line goes into the
 * learner's rc file only when they turn it on, and comes out again when they turn it off; nothing else changes.
 */
import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { RC_LINES, RC_MARK, setHook, status, targets, withLine, withoutLine } from '../src/main/features/shellHook'
import { TERMINAL_HOOK } from '../src/renderer/src/features/settings/v4/facts'

const home = (): string => mkdtempSync(join(tmpdir(), 'miyagi-hook-'))
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length

describe('rc text', () => {
  test('adds the line once, at the end, and removes only it', () => {
    const before = 'export PATH=/opt/bin:$PATH\nalias ll="ls -l"'
    const on = withLine(before, 'zsh')
    assert.equal(on, `${before}\n${RC_LINES.zsh}\n`)
    assert.equal(withLine(on, 'zsh'), on)
    assert.equal(withoutLine(on), `${before}\n`)
    assert.equal(withoutLine(before), before)
  })
  test('the line is guarded and names the engine-written hook', () => {
    assert.match(RC_LINES.zsh, /^\[ -f "\$HOME\/\.miyagi\/shell-hook\.zsh" \] && \. "\$HOME\/\.miyagi\/shell-hook\.zsh"/)
    assert.ok(RC_LINES.bash.endsWith(RC_MARK))
  })
  test('bash users get ~/.bash_profile too (Terminal starts login shells)', () => {
    assert.deepEqual(targets('/h', '/bin/zsh').map((t) => t.file), ['/h/.zshrc'])
    assert.deepEqual(targets('/h', '/bin/bash').map((t) => t.file), ['/h/.zshrc', '/h/.bash_profile'])
  })
})

describe('turning it on and off', () => {
  test('on writes the line, off takes it out, the rest of the file stays', () => {
    const h = home()
    writeFileSync(join(h, '.zshrc'), 'export A=1\n', { mode: 0o600 })
    assert.deepEqual(status(h), { on: false, files: [] })
    assert.equal(setHook(true, h, '/bin/zsh').on, true)
    assert.equal(readFileSync(join(h, '.zshrc'), 'utf8'), `export A=1\n${RC_LINES.zsh}\n`)
    assert.equal(lstatSync(join(h, '.zshrc')).mode & 0o777, 0o600)
    assert.deepEqual(setHook(false, h, '/bin/zsh'), { on: false, files: [] })
    assert.equal(readFileSync(join(h, '.zshrc'), 'utf8'), 'export A=1\n')
  })
  test('a dotfile that is a symlink is written through, the link kept', () => {
    const h = home()
    writeFileSync(join(h, 'dotfiles-zshrc'), 'echo hi\n')
    symlinkSync(join(h, 'dotfiles-zshrc'), join(h, '.zshrc'))
    setHook(true, h, '/bin/zsh')
    assert.ok(lstatSync(join(h, '.zshrc')).isSymbolicLink())
    assert.match(readFileSync(join(h, 'dotfiles-zshrc'), 'utf8'), /miyagi shell hook/)
  })
  test('the Settings row is short and says what it does', () => {
    assert.ok(words(TERMINAL_HOOK.caption) <= 12 && words(TERMINAL_HOOK.label) <= 12)
    assert.match(TERMINAL_HOOK.caption, /zshrc/)
  })
})

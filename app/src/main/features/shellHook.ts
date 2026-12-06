/**
 * Main-process feature: shellHook (integrations, Dec 6; docs/INTEGRATIONS.md #1). Terminal.app / iTerm2 lessons read
 * the commands the learner runs and their exit codes from a small shell hook, only with their consent.
 *
 * The engine writes the hook scripts (~/.miyagi/shell-hook.zsh / .bash, server/workspace/shell_hook.py); they log only
 * while a lesson runs. This feature is the consent step: it adds ONE guarded line to the learner's shell config when
 * they turn "Read Terminal commands" on in Settings, and removes it when they turn it off. Nothing writes an rc file
 * any other way. The line is RC_LINES below, the same text as shell_hook.rc_line (a pytest test compares them).
 *
 *   zsh  (the Mac's default): ~/.zshrc, made if missing
 *   bash (only when $SHELL is bash): ~/.bash_profile (Terminal and iTerm2 start login shells), made if missing
 *   off: the line goes from ~/.zshrc, ~/.bash_profile and ~/.bashrc, whatever else they hold stays as it was
 *
 * A dotfile that is a symlink is written through to its target. Writes are atomic (temp file, then rename) and keep
 * the file's mode.
 *
 * Handles (renderer → main):
 *   shellHook:status → HookStatus { on, files }
 *   shellHook:set    (on: boolean) → HookStatus
 */
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineMainFeature } from '../context'

export const RC_MARK = '# miyagi shell hook'
export const RC_LINES = {
  zsh: `[ -f "$HOME/.miyagi/shell-hook.zsh" ] && . "$HOME/.miyagi/shell-hook.zsh"  ${RC_MARK}`,
  bash: `[ -f "$HOME/.miyagi/shell-hook.bash" ] && . "$HOME/.miyagi/shell-hook.bash"  ${RC_MARK}`
} as const
export type Shell = keyof typeof RC_LINES
export type HookStatus = { on: boolean; files: string[] }

/** The rc text with miyagi's line added once at the end (unchanged when it is there already). */
export function withLine(text: string, shell: Shell): string {
  if (hasLine(text)) return text
  const body = text === '' || text.endsWith('\n') ? text : `${text}\n`
  return `${body}${RC_LINES[shell]}\n`
}

/** The rc text without miyagi's line; every other line kept as it was. */
export function withoutLine(text: string): string {
  if (!hasLine(text)) return text
  return text
    .split('\n')
    .filter((l) => !l.includes(RC_MARK))
    .join('\n')
}

export const hasLine = (text: string): boolean => text.split('\n').some((l) => l.includes(RC_MARK))

/** The files the line goes in for this learner's shells. */
export function targets(home: string, shellEnv: string | undefined): Array<{ shell: Shell; file: string }> {
  const out: Array<{ shell: Shell; file: string }> = [{ shell: 'zsh', file: join(home, '.zshrc') }]
  if ((shellEnv ?? '').endsWith('bash')) out.push({ shell: 'bash', file: join(home, '.bash_profile') })
  return out
}

/** Every file the line could be in (turning it off looks in all of them). */
export const allFiles = (home: string): string[] => ['.zshrc', '.bash_profile', '.bashrc'].map((f) => join(home, f))

function read(file: string): string | undefined {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  } catch {
    return undefined
  }
}

function write(file: string, text: string): void {
  let real = file
  try {
    real = realpathSync(file)
  } catch {
    /* a new file */
  }
  const mode = existsSync(real) ? statSync(real).mode & 0o777 : 0o644
  const tmp = `${real}.miyagi-tmp`
  writeFileSync(tmp, text, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, real)
}

export function status(home = homedir()): HookStatus {
  const files = allFiles(home).filter((f) => hasLine(read(f) ?? ''))
  return { on: files.length > 0, files }
}

/** Turn the hook on (the learner said yes) or off. Throws when a file can't be written: the row says so. */
export function setHook(on: boolean, home = homedir(), shellEnv = process.env.SHELL): HookStatus {
  if (on) {
    for (const t of targets(home, shellEnv)) {
      const text = read(t.file) ?? ''
      const next = withLine(text, t.shell)
      if (next !== text) write(t.file, next)
    }
  } else {
    for (const f of allFiles(home)) {
      const text = read(f)
      if (text !== undefined && hasLine(text)) write(f, withoutLine(text))
    }
  }
  return status(home)
}

export default defineMainFeature({
  id: 'shellHook',
  setup(ctx) {
    ctx.handle('shellHook:status', () => status())
    ctx.handle('shellHook:set', (on: unknown) => setHook(on === true))
  }
})

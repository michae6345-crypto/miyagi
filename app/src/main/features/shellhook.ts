/**
 * Main-process side of exact Terminal checks (Dec 6, integrations; the founder's call: "yes, with a consent screen").
 * The renderer (features/apps, the VS Code app page) asks the learner first; only their Turn on reaches install().
 *
 * Handles (bridge.invoke from any window):
 *   shellhook:status   → ShellStatus: can it work here (zsh on a Mac), is it on, which file it changes
 *   shellhook:install  → { ok, error? }: writes ~/.miyagi/shell/hook.zsh and one marked block in ~/.zshrc
 *   shellhook:remove   → { ok, error? }: takes the block out of ~/.zshrc and deletes the hook, its flag and its log
 *
 * The hook (HOOK_ZSH) records each command's exit code and folder, and only while the engine says a lesson runs
 * (~/.miyagi/shell/active holds the engine's pid and the time; a flag whose engine is gone or that is over 4 hours old
 * is ignored); the engine reads the records (server/workspace/shell_hook.py: the format M1 is defined there too) and
 * empties the log when the lesson ends. The hook sees no output and sends nothing itself; the engine grades a
 * lesson-folder run like VS Code's (features/apps/TerminalChecks.tsx says so).
 * On launch an install from an older build gets this build's hook file (refreshHook); the ~/.zshrc block is unchanged.
 *
 * ~/.zshrc ($ZDOTDIR/.zshrc when set) is backed up before the first change (~/.miyagi/shell/zshrc.backup-<time>),
 * written through a symlink (a dotfiles repo keeps its link), and the block only sources the hook when the file is
 * there, so a learner who deletes ~/.miyagi never gets a broken shell. Install twice: one block. No subprocess.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { defineMainFeature } from '../context'

export const RC_START = '# >>> miyagi: exact Terminal checks (remove from miyagi > VS Code > Terminal) >>>'
export const RC_END = '# <<< miyagi <<<'

/**
 * The hook. Records "M1 <exit> <t0> <t1> <cwd bytes> <cmd bytes>\n<cwd><cmd>\n" while a lesson runs: the flag
 * (~/.miyagi/shell/active, "<engine pid> <epoch seconds>", written by server/workspace/shell_hook.py set_active) names
 * a live engine and is under 4 hours (14400 s) old. An engine killed mid-lesson never takes its flag down, so the hook
 * checks both itself: builtins only (a stat, a read, kill -0), no subprocess on any prompt. While a lesson runs the
 * engine rewrites the flag every 15 minutes (shell_hook.REFRESH_S), so a long lesson never ages out.
 */
export const HOOK_ZSH = `# miyagi shell hook (format M1). While a miyagi lesson runs (only then: ~/.miyagi/shell/active names the running
# engine and is under 4 hours old) it notes each command you run, its exit code and folder, so miyagi can check a step
# exactly, the same way as your code. The log stays on this Mac and is emptied when the lesson ends. Turn it off in
# miyagi: VS Code > Terminal > Turn off.
[[ -n \${_MIYAGI_HOOKED-} ]] && return 0
typeset -g _MIYAGI_HOOKED=1
typeset -g _miyagi_dir="\${MIYAGI_SHELL_DIR:-$HOME/.miyagi/shell}"
zmodload zsh/datetime 2>/dev/null
_miyagi_on() {
  [[ -r "$_miyagi_dir/active" ]] || return 1
  local pid= t=
  { read -r pid t < "$_miyagi_dir/active"; } 2>/dev/null
  [[ -n $pid && -n $t && $pid$t != *[^0-9]* ]] || return 1
  (( pid > 1 && \${EPOCHSECONDS:-0} - t < 14400 )) && kill -0 $pid 2>/dev/null
}
_miyagi_preexec() {
  _miyagi_on || return 0
  typeset -g _miyagi_cmd="$1" _miyagi_t0="\${EPOCHREALTIME:-$EPOCHSECONDS}" _miyagi_cwd="$PWD"
}
_miyagi_precmd() {
  local code=$?
  [[ -n \${_miyagi_cmd+x} ]] || return $code
  local cmd="$_miyagi_cmd" t0="$_miyagi_t0" cwd="$_miyagi_cwd"
  unset _miyagi_cmd _miyagi_t0 _miyagi_cwd
  if _miyagi_on; then
    local LC_ALL=C
    printf 'M1 %s %s %s %s %s\\n%s%s\\n' "$code" "$t0" "\${EPOCHREALTIME:-$EPOCHSECONDS}" "\${#cwd}" "\${#cmd}" \\
      "$cwd" "$cmd" >>| "$_miyagi_dir/commands.log" 2>/dev/null
  fi
  return $code
}
autoload -Uz add-zsh-hook && add-zsh-hook preexec _miyagi_preexec && add-zsh-hook precmd _miyagi_precmd
`

export type ShellStatus = {
  /** zsh on macOS (or Linux): the hook works here. Windows, bash, fish: it doesn't (VS Code's terminal still does). */
  supported: boolean
  shell: string
  installed: boolean
  /** The file the block goes in, with ~ for the home folder ("~/.zshrc"). */
  rc: string
}

export type ShellDeps = {
  platform: string
  home: string
  /** $SHELL, and $ZDOTDIR when set. */
  env: { SHELL?: string; ZDOTDIR?: string }
  now: () => number
  read: (p: string) => string | null
  /** Write the whole file (atomically where it can), creating its folder. */
  write: (p: string, text: string, mode?: number) => void
  remove: (p: string) => void
  /** The file a path finally points at (a symlinked ~/.zshrc), or the path itself. */
  resolve: (p: string) => string
}

const dirOf = (d: ShellDeps): string => join(d.home, '.miyagi', 'shell')
const rcOf = (d: ShellDeps): string => join(d.env.ZDOTDIR || d.home, '.zshrc')
const tilde = (d: ShellDeps, p: string): string => (p.startsWith(d.home + '/') ? '~' + p.slice(d.home.length) : p)

/** The block ~/.zshrc gets: it sources the hook only when the file is there. */
export function rcBlock(hookPath: string, home: string): string {
  const shown = hookPath.startsWith(home + '/') ? '$HOME' + hookPath.slice(home.length) : hookPath
  return `${RC_START}\n[[ -f "${shown}" ]] && source "${shown}"\n${RC_END}\n`
}

/** The rc text without our block (and without the blank line install put before it); unchanged when there is none. */
export function withoutBlock(text: string): string {
  const start = text.indexOf(RC_START)
  if (start < 0) return text
  const endAt = text.indexOf(RC_END, start)
  if (endAt < 0) return text // a half block someone edited: leave the file alone
  let end = endAt + RC_END.length
  if (text[end] === '\n') end += 1
  let head = text.slice(0, start)
  if (head.endsWith('\n\n')) head = head.slice(0, -1)
  return head + text.slice(end)
}

export function status(d: ShellDeps): ShellStatus {
  const shell = basename(d.env.SHELL || '')
  const supported = (d.platform === 'darwin' || d.platform === 'linux') && shell === 'zsh'
  const rc = rcOf(d)
  const installed = d.read(join(dirOf(d), 'hook.zsh')) !== null && (d.read(d.resolve(rc)) ?? '').includes(RC_START)
  return { supported, shell: shell || 'unknown', installed, rc: tilde(d, rc) }
}

export function install(d: ShellDeps): { ok: boolean; error?: string } {
  const st = status(d)
  if (!st.supported) return { ok: false, error: st.shell === 'zsh' ? 'not on this system' : `${st.shell} is not supported (zsh only)` }
  try {
    const hook = join(dirOf(d), 'hook.zsh')
    d.write(hook, HOOK_ZSH, 0o600)
    const rc = d.resolve(rcOf(d))
    const before = d.read(rc)
    const clean = withoutBlock(before ?? '')
    const after = (clean && !clean.endsWith('\n') ? clean + '\n' : clean) + (clean ? '\n' : '') + rcBlock(hook, d.home)
    if (after !== before) {
      if (before !== null && !before.includes(RC_START)) d.write(join(dirOf(d), `zshrc.backup-${d.now()}`), before, 0o600)
      d.write(rc, after)
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export function remove(d: ShellDeps): { ok: boolean; error?: string } {
  try {
    const rc = d.resolve(rcOf(d))
    const before = d.read(rc)
    if (before !== null) {
      const after = withoutBlock(before)
      if (after !== before) d.write(rc, after)
    }
    for (const f of ['hook.zsh', 'active', 'commands.log']) d.remove(join(dirOf(d), f))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** An install made by an older build: its hook file becomes this build's HOOK_ZSH. Nothing when it is off. */
export function refreshHook(d: ShellDeps): boolean {
  const hook = join(dirOf(d), 'hook.zsh')
  const cur = d.read(hook)
  if (cur === null || cur === HOOK_ZSH || !status(d).installed) return false
  d.write(hook, HOOK_ZSH, 0o600)
  return true
}

/** The real file system. */
export function nodeDeps(): ShellDeps {
  return {
    platform: process.platform,
    home: homedir(),
    env: { SHELL: process.env.SHELL, ZDOTDIR: process.env.ZDOTDIR },
    now: () => Date.now(),
    read: (p) => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return null
      }
    },
    write: (p, text, mode) => {
      mkdirSync(dirname(p), { recursive: true, mode: 0o700 })
      // keep the file's own permissions; a new file gets `mode` (0644 for an rc file)
      let keep: number | undefined
      try {
        keep = lstatSync(p).mode & 0o777
      } catch {
        keep = undefined
      }
      const tmp = `${p}.miyagi-tmp`
      writeFileSync(tmp, text, { mode: mode ?? keep ?? 0o644 })
      if (keep !== undefined && mode === undefined) chmodSync(tmp, keep)
      renameSync(tmp, p)
    },
    remove: (p) => rmSync(p, { force: true }),
    resolve: (p) => {
      try {
        return existsSync(p) ? realpathSync(p) : p
      } catch {
        return p
      }
    }
  }
}

export default defineMainFeature({
  id: 'shellhook',
  setup(ctx) {
    ctx.handle('shellhook:status', () => status(nodeDeps()))
    ctx.handle('shellhook:install', () => install(nodeDeps()))
    ctx.handle('shellhook:remove', () => remove(nodeDeps()))
    try {
      refreshHook(nodeDeps())
    } catch {
      console.warn('[shellhook] could not update the hook file')
    }
  }
})

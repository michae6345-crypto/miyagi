/**
 * Finding VS Code's own CLI, per platform, with injected env and fs so it is unit-testable on any OS.
 *
 * macOS: the `code` script inside Visual Studio Code.app (works even if `code` was never added to PATH): /Applications
 * and ~/Applications (findCodeCli), then a Microsoft-signed copy in ~/Downloads or wherever Spotlight finds one
 * (findMacCodeCliElsewhere, async: it asks mdfind and codesign).
 * Windows: VS Code's `code.cmd` lives in <root>\bin; we find it on PATH or at the two standard install roots, then run
 * the real thing, <root>\Code.exe with ELECTRON_RUN_AS_NODE=1 on resources\app\out\cli.js. That avoids spawning a .cmd
 * (Node refuses to without a shell) and needs no shell quoting. If only code.cmd is usable, it runs through cmd.exe.
 */
import { posix, win32 } from 'node:path'

export type CliDeps = {
  platform: string
  env: NodeJS.ProcessEnv
  home: string
  exists: (p: string) => boolean
  readdir: (p: string) => string[]
}

export type CodeCli = {
  file: string
  /** Put before the caller's own arguments (cli.js path, or the cmd.exe /c wrapper). */
  prefix: string[]
  /** Extra environment for this CLI (ELECTRON_RUN_AS_NODE on Windows). */
  extraEnv: Record<string, string>
  /** cmd.exe wrapper: the whole command line is built by `build`, passed verbatim. */
  viaCmd?: string
}

const envGet = (env: NodeJS.ProcessEnv, key: string): string | undefined => {
  const hit = Object.keys(env).find((k) => k.toLowerCase() === key.toLowerCase())
  return hit ? env[hit] || undefined : undefined
}

/** <root>\bin\code.cmd candidates, in the order the spec lists them. */
export function windowsCodeCmds(deps: CliDeps): string[] {
  const { env, exists } = deps
  const out: string[] = []
  for (const dir of (envGet(env, 'PATH') ?? '').split(';')) {
    const d = dir.trim().replace(/^"|"$/g, '')
    if (d) out.push(win32.join(d, 'code.cmd'))
  }
  const local = envGet(env, 'LOCALAPPDATA')
  if (local) out.push(win32.join(local, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'))
  for (const k of ['ProgramFiles', 'ProgramFiles(x86)']) {
    const pf = envGet(env, k)
    if (pf) out.push(win32.join(pf, 'Microsoft VS Code', 'bin', 'code.cmd'))
  }
  return out.filter((p, i, a) => a.indexOf(p) === i && exists(p))
}

/** resources\app\out\cli.js under an install root: directly, or under a version folder (newer per-user installs). */
function cliJsIn(root: string, deps: CliDeps): string | undefined {
  const rel = win32.join('resources', 'app', 'out', 'cli.js')
  const direct = win32.join(root, rel)
  if (deps.exists(direct)) return direct
  try {
    for (const sub of deps.readdir(root)) {
      const p = win32.join(root, sub, rel)
      if (deps.exists(p)) return p
    }
  } catch {
    /* unreadable root: no cli.js */
  }
  return undefined
}

const MAC_APP = 'Visual Studio Code.app'
const MAC_CLI_IN_APP = 'Contents/Resources/app/bin/code'
export const VSCODE_BUNDLE_ID = 'com.microsoft.VSCode'
/** Microsoft's Apple team: a copy outside Applications runs only with Microsoft's signature (MacElsewhereDeps.trusted). */
export const MICROSOFT_TEAM_ID = 'UBF8T346G9'
/** The Spotlight query for VS Code by bundle id (server/workspace/editor.py _app_path asks the same). */
export const SPOTLIGHT_QUERY = `kMDItemCFBundleIdentifier == '${VSCODE_BUNDLE_ID}'`

export function findCodeCli(deps: CliDeps): CodeCli | undefined {
  if (deps.platform === 'darwin') {
    const rel = posix.join(MAC_APP, MAC_CLI_IN_APP)
    const file = [posix.join('/Applications', rel), posix.join(deps.home, 'Applications', rel)].find((p) => deps.exists(p))
    return file ? { file, prefix: [], extraEnv: {} } : undefined
  }
  if (deps.platform !== 'win32') return undefined
  const cmds = windowsCodeCmds(deps)
  for (const cmd of cmds) {
    const root = win32.dirname(win32.dirname(cmd))
    const exe = win32.join(root, 'Code.exe')
    const js = deps.exists(exe) ? cliJsIn(root, deps) : undefined
    if (js) return { file: exe, prefix: [js], extraEnv: { ELECTRON_RUN_AS_NODE: '1' } }
  }
  if (cmds[0]) return { file: cmds[0], prefix: [], extraEnv: {}, viaCmd: envGet(deps.env, 'ComSpec') ?? 'cmd.exe' }
  return undefined
}

/**
 * Where else a Visual Studio Code.app may be on a Mac (findCodeCli checks the two Applications folders first):
 * ~/Downloads (a browser unzips it there and many never move it), then Spotlight's answers. Never a mounted volume
 * or a translocated copy (both go away), never a relative path or one with `..`.
 */
export function macAppCandidates(home: string, spotlight: readonly string[]): string[] {
  const standard = ['/Applications', posix.join(home, 'Applications')].map((r) => posix.join(r, MAC_APP))
  const out = [posix.join(home, 'Downloads', MAC_APP), ...spotlight.map((l) => l.trim())]
  return out.filter(
    (p, i, a) =>
      p.startsWith('/') && p.endsWith('.app') && !p.split('/').includes('..') && !p.startsWith('/Volumes/') && !p.includes('/AppTranslocation/') && !standard.includes(p) && a.indexOf(p) === i
  )
}

export type MacElsewhereDeps = {
  home: string
  exists: (p: string) => boolean
  /** mdfind's answer lines for SPOTLIGHT_QUERY ([] when it fails). */
  spotlight: () => Promise<string[]>
  /**
   * The bundle is signed by Microsoft (codesign against MICROSOFT_TEAM_ID). A bundle id is just a string anyone can
   * put in an Info.plist, so a copy outside Applications runs only once this says yes.
   */
  trusted: (app: string) => Promise<boolean>
}

/** VS Code's CLI in a copy outside the Applications folders (Luke's case: freshly downloaded, never moved). */
export async function findMacCodeCliElsewhere(d: MacElsewhereDeps): Promise<CodeCli | undefined> {
  const tryApps = async (apps: string[]): Promise<CodeCli | undefined> => {
    for (const app of apps) {
      const file = posix.join(app, MAC_CLI_IN_APP)
      if (d.exists(file) && (await d.trusted(app).catch(() => false))) return { file, prefix: [], extraEnv: {} }
    }
    return undefined
  }
  // Downloads first: no Spotlight query when the usual spot answers.
  const tried = macAppCandidates(d.home, [])
  const hit = await tryApps(tried)
  if (hit) return hit
  const found = await d.spotlight().catch(() => [] as string[])
  return tryApps(macAppCandidates(d.home, found).filter((a) => !tried.includes(a)))
}

/** The .app a Mac CLI path sits in (…/Visual Studio Code.app/Contents/Resources/app/bin/code), or undefined. */
export function macAppOf(cliFile: string): string | undefined {
  const i = cliFile.indexOf(`.app/${MAC_CLI_IN_APP}`)
  return i > 0 && cliFile.endsWith(MAC_CLI_IN_APP) ? cliFile.slice(0, i + 4) : undefined
}

/** execFile arguments for one CLI call. The cmd.exe route passes one verbatim command line. */
export function cliInvocation(cli: CodeCli, args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (!cli.viaCmd) return { file: cli.file, args: [...cli.prefix, ...args], verbatim: false }
  const q = (s: string) => `"${s.replace(/"/g, '')}"`
  return { file: cli.viaCmd, args: ['/d', '/s', '/c', `"${[cli.file, ...args].map(q).join(' ')}"`], verbatim: true }
}

/** Only what VS Code's CLI needs: never our keys or the engine token. */
export function cliEnvFor(platform: string, env: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  if (platform === 'win32') {
    const sys = envGet(env, 'SystemRoot') ?? 'C:\\Windows'
    out.PATH = `${win32.join(sys, 'System32')};${sys}`
    for (const k of ['SystemRoot', 'windir', 'ComSpec', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'USERNAME', 'ProgramFiles', 'ProgramData']) {
      const v = envGet(env, k)
      if (v) out[k] = v
    }
  } else {
    out.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
    for (const k of ['HOME', 'USER', 'LOGNAME', 'LANG', 'TMPDIR']) if (env[k]) out[k] = env[k]
  }
  return { ...out, ...extra }
}

/** A log label that never carries a path: the .vsix location names the user's profile folder. */
export function stepLabel(arg: string | undefined): string {
  if (!arg) return ''
  return /[\\/]|\.vsix$/i.test(arg) ? '(bundled companion)' : arg
}

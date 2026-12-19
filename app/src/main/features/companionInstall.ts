/**
 * The one way the miyagi VS Code companion is installed (MIC-145). Two callers share it so they can't drift apart:
 * the setup row's "Install in VS Code" (onboarding.ts, onboarding:install-companion) and the quiet update of an older
 * companion (localEngine.ts, A12). Pure of electron: the CLI call, the file system and the broadcast are injected, so
 * node tests stub them (test/companionInstall.test.ts).
 *
 * Only three things are ever installed, all through VS Code's own CLI (vscodeCli.ts, never another editor's):
 * our bundled .vsix, then ms-python.python and ms-toolsai.jupyter (the lessons run Python and notebooks there).
 */
import { basename, join } from 'node:path'
import type { CodeCli } from './vscodeCli'

export const COMPANION_ID = 'miyagi.companion'
/** Lessons run Python and notebooks in VS Code: installed from the Marketplace with the companion. */
export const COMPANION_EXTENSIONS = ['ms-python.python', 'ms-toolsai.jupyter'] as const
const VSIX_RE = /^miyagi[A-Za-z0-9._-]*\.vsix$/
export const VSIX_TIMEOUT_MS = 120_000
export const EXTENSION_TIMEOUT_MS = 300_000

/** One VS Code CLI call → did it exit 0. Never rejects. */
export type CliRun = (args: string[], timeoutMs: number) => Promise<boolean>
export type InstallStep = 'companion' | (typeof COMPANION_EXTENSIONS)[number]

export type InstallOpts = {
  /** Our .vsix. Left out: the companion is already current, only the extensions are looked at. */
  vsix?: string
  /** Skip an extension VS Code already has. */
  has?: (id: string) => boolean
  /** The quiet update: just our .vsix, never a Marketplace extension (no network). */
  companionOnly?: boolean
  /** Before each CLI call (progress lines). */
  onStep?: (step: InstallStep) => void
}

/** ok: the companion's own install worked (or there was none to do). The two extensions are best effort. */
export async function installCompanionExtensions(run: CliRun, o: InstallOpts = {}): Promise<{ ok: boolean }> {
  if (o.vsix) {
    o.onStep?.('companion')
    if (!(await run(['--install-extension', o.vsix, '--force'], VSIX_TIMEOUT_MS))) return { ok: false }
  }
  if (o.companionOnly) return { ok: true }
  for (const id of COMPANION_EXTENSIONS) {
    if (o.has?.(id)) continue
    o.onStep?.(id)
    await run(['--install-extension', id], EXTENSION_TIMEOUT_MS)
  }
  return { ok: true }
}

export type Fs = { exists: (p: string) => boolean; readFile: (p: string) => string; readdir: (p: string) => string[] }

/** companion.json (bundle-engine.mjs writes it next to the .vsix): a plain .vsix file name in that folder, nothing else. */
export function readCompanionManifest(dir: string, fs: Fs): { id: string; version: string; vsix: string } | null {
  try {
    const m = JSON.parse(fs.readFile(join(dir, 'companion.json'))) as { id?: unknown; version?: unknown; file?: unknown }
    if (m.id !== COMPANION_ID || typeof m.version !== 'string' || typeof m.file !== 'string') return null
    if (basename(m.file) !== m.file || !/^[\w.-]+\.vsix$/.test(m.file)) return null
    const vsix = join(dir, m.file)
    return fs.exists(vsix) ? { id: m.id, version: m.version, vsix } : null
  } catch {
    return null
  }
}

/** The .vsix in Resources/vscode: the manifest's, else the first miyagi*.vsix there. undefined: this build has none. */
export function findBundledVsix(dir: string, fs: Fs): string | undefined {
  const named = readCompanionManifest(dir, fs)
  if (named) return named.vsix
  try {
    if (!fs.exists(dir)) return undefined
    const name = fs.readdir(dir).find((f) => VSIX_RE.test(f))
    return name ? join(dir, name) : undefined
  } catch {
    return undefined
  }
}

export type InstallReply = { ok: boolean; reason?: 'no-vsix' | 'no-vscode' | 'failed' }
export type CompanionState = 'installing' | 'done' | 'failed' | 'opening'

/**
 * The setup row's install: one at a time (a second click joins the first), the answer is always broadcast, so the
 * row never waits on an install that already ended. `done` / `failed` end it; `installing` starts it.
 * `done` goes out once our .vsix is in: that is all the row waits for. Python and Jupyter then install in the
 * background (up to EXTENSION_TIMEOUT_MS each, so never in front of the learner), and every CLI call still runs one
 * at a time: a new click's .vsix waits for the extension step running then.
 */
export function createCompanionInstaller(d: {
  findCli: () => CodeCli | undefined | Promise<CodeCli | undefined>
  findVsix: () => string | undefined
  /** Runs one CLI call with this CLI. */
  run: (cli: CodeCli, args: string[], timeoutMs: number) => Promise<boolean>
  broadcast: (state: 'installing' | 'done' | 'failed') => void
}): () => Promise<InstallReply> {
  let installing: Promise<InstallReply> | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const serial = (cli: CodeCli): CliRun => (args, ms) => {
    const next = queue.then(() => d.run(cli, args, ms)).catch(() => false)
    queue = next
    return next
  }
  return () => {
    if (installing) return installing
    installing = (async (): Promise<InstallReply> => {
      const vsix = d.findVsix()
      if (!vsix) return { ok: false, reason: 'no-vsix' }
      const cli = await Promise.resolve()
        .then(d.findCli)
        .catch(() => undefined)
      if (!cli) return { ok: false, reason: 'no-vscode' }
      d.broadcast('installing')
      const run = serial(cli)
      let ok = false
      try {
        ok = (await installCompanionExtensions(run, { vsix, companionOnly: true })).ok
      } catch {
        ok = false
      }
      d.broadcast(ok ? 'done' : 'failed')
      // Best effort and out of the learner's way (the lessons that need them ask again through the setup card).
      if (ok) void installCompanionExtensions(run).catch(() => undefined)
      return ok ? { ok: true } : { ok: false, reason: 'failed' }
    })().finally(() => {
      installing = undefined
    })
    return installing
  }
}

/** How long "Open VS Code" waits for it to run: macOS may first ask "Are you sure you want to open it?". */
export const OPEN_WAIT_MS = 90_000
export const OPEN_POLL_MS = 1_000
/** VS Code just started: a moment for it to settle before its CLI runs. */
export const OPEN_SETTLE_MS = 2_000

/**
 * "Open VS Code" after an install that failed (Luke, Dec: a VS Code just downloaded and never opened). The first
 * launch of a downloaded app is where macOS clears it (Gatekeeper); running its CLI before that can fail. So: open
 * VS Code, wait until it runs (or OPEN_WAIT_MS), then install once more. `opening` goes out while it waits; the
 * install's own broadcasts follow.
 */
export function createOpenThenInstall(d: {
  /** Open VS Code (LaunchServices). false: it couldn't be opened. */
  open: () => Promise<boolean>
  running: () => Promise<boolean>
  install: () => Promise<InstallReply>
  broadcast: (state: 'opening' | 'failed') => void
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): () => Promise<InstallReply> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = d.now ?? Date.now
  let busy: Promise<InstallReply> | undefined
  return () => {
    if (busy) return busy
    busy = (async (): Promise<InstallReply> => {
      const wasRunning = await d.running().catch(() => false)
      if (!(await d.open().catch(() => false))) {
        d.broadcast('failed')
        return { ok: false, reason: 'no-vscode' }
      }
      d.broadcast('opening')
      if (!wasRunning) {
        const until = now() + OPEN_WAIT_MS
        while (now() < until && !(await d.running().catch(() => false))) await sleep(OPEN_POLL_MS)
        await sleep(OPEN_SETTLE_MS)
      }
      return d.install()
    })().finally(() => {
      busy = undefined
    })
    return busy
  }
}

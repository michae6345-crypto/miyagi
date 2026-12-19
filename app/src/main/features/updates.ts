/**
 * Main-process feature: updates (agents/updates.md, agents/auto-install.md). Updates people never have to think about.
 *
 *   1. Where: sourceForRun() (features/updates/manifest.ts). A packaged app: always the GitHub Releases API for the
 *      official repo (adrian-erlikhman/miyagi, the repo ship-mac.sh publishes to), tag "mac" / "windows"; the
 *      environment is ignored (A12, R33: a launchctl setenv must not point the check elsewhere or switch it off).
 *      A dev run: MIYAGI_UPDATE_URL (a manifest, https; http only for localhost) or the Releases API for
 *      MIYAGI_RELEASE_REPO; MIYAGI_UPDATE_URL=off = never look.
 *   2. When: CHECK_DELAY_MS after launch (never competes with the engine start), then every 6 h, and on wake when the
 *      last check is older than that. Only in a packaged app, unless MIYAGI_UPDATE_URL is set (dev manifests).
 *   3. What: a GET with no cookies and a generic User-Agent; nothing about the learner is sent. The answer is read with
 *      readRelease(), compared with app.getVersion() (semver), and kept only if its installer URL is an official
 *      release asset (R26): exactly https://github.com/adrian-erlikhman/miyagi/releases/download/<tag>/<asset> with
 *      this platform's asset name (manifest.ts officialInstaller). Anything else: no offer, no card. In a dev run a
 *      MIYAGI_RELEASE_REPO or MIYAGI_UPDATE_URL override changes where the metadata is read, never what may be opened.
 *   4. Check-only (a copy that can't update itself): the renderer's card (features/updates) waits until no lesson runs.
 *      Download opens the installer URL that main holds (the renderer never passes a URL). Later snoozes the card for
 *      24 h (userData/updates.json). The SHA-256 is not verified on this path (TODO(R26) at updates:download).
 *   5. Auto-install (agents/auto-install.md), when selfUpdate() holds: a notarized Developer ID copy in /Applications
 *      or ~/Applications that can write there, with "Install updates automatically" on, not offline-safe. A newer
 *      release is downloaded (phase 'downloading', SHA-256 checked), its dmg and app verified (updates/stage.ts) and
 *      staged in userData/updates/<version>/miyagi.app (phase 'ready'). It goes in when miyagi quits: the swap helper
 *      (install.ts swapScript) waits for this process to end, checks the staged app again and swaps the bundle. Restart
 *      (the ready card, the home notice, the menu bar) does the same and opens miyagi again; never mid-lesson. Any
 *      failure falls back to 'available' (the check-only card) and tries again at the next 6 h check.
 *
 * Handles (renderer → main, all return UpdateView unless said):
 *   updates:get                   the current view (no network)
 *   updates:check                 check now (Settings "Check for updates"); an update found here clears the snooze
 *   updates:download              open the installer in the browser; marks it opened (the card shows install steps)
 *   updates:later                 snooze the card for SNOOZE_MS
 *   updates:quit                  quit miyagi (the install steps' "Quit miyagi"); returns true
 *   updates:auto (boolean)        "Install updates automatically": saved in updates.json
 *   updates:restart               install the staged update now and open miyagi again; false mid-lesson or not ready
 * Broadcasts feat:updates UpdateView after every change. Exports for other main features (updates/live.ts):
 * updateReady(), restartToUpdate(), onUpdateChange(fn), onReleaseRead(fn).
 */
import { powerMonitor } from 'electron'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CHECK_EVERY_MS,
  compareSemver,
  isNewer,
  isOfficialInstaller,
  MAX_NOTES,
  MIRROR_ON,
  mirrorInstaller,
  OFFICIAL_RELEASE_REPO,
  readRelease,
  SNOOZE_MS,
  sourceForRun,
  type Release,
  type UpdateOs,
  type UpdatePhase,
  type UpdateView
} from '../../renderer/src/features/updates/manifest'
import {
  APP_NAME,
  DMG_NAME,
  DOWNLOAD_TIMEOUT_MS,
  MAX_DMG_BYTES,
  SAFE_PATH,
  SAFE_VERSION,
  selfUpdateAbility,
  stagedAtLaunch,
  swapArgs,
  swapScript,
  type Ability
} from '../../renderer/src/features/updates/install'
import { isAllowedUrl, safeOpenExternal } from '../safeOpen'
import { defineMainFeature, type MainContext } from '../context'
import { offlineSafe } from '../offlineSafe'
import { quitFor } from './crashLog'
import { createLessonOn, type LessonEvent } from './launch'
import { download } from './updates/download'
import { realExec, realSpawn, TOOLS, type Exec, type Helper, type Spawn } from './updates/exec'
import { defaultAllowed, isWritable, locate, realpathOrUndefined, tidy } from './updates/host'
import { emitChange, emitRelease, setLive } from './updates/live'
import { checkApp, signedByUs, stageApp } from './updates/stage'

export { onReleaseRead, onUpdateChange, restartToUpdate, updateReady, type ReleaseNotes } from './updates/live'

const CHECK_DELAY_MS = 45_000
/** A failed check tries again sooner than the 6 h tick, once per this long. */
const RETRY_MS = 60 * 60_000
const TIMEOUT_MS = 15_000
const MAX_BYTES = 512 * 1024
/** A staged update from an earlier run is checked again this long after launch (codesign reads the whole bundle). */
const RESUME_MS = 5_000

type Staged = { version: string; notes: string[] }
type Saved = { snoozedUntil?: number; openedVersion?: string; checkedAt?: number; auto?: boolean; staged?: Staged }

function readStaged(v: unknown): Staged | undefined {
  if (!v || typeof v !== 'object') return undefined
  const s = v as Record<string, unknown>
  if (typeof s.version !== 'string' || !SAFE_VERSION.test(s.version)) return undefined
  const notes = Array.isArray(s.notes) ? s.notes.filter((n): n is string => typeof n === 'string' && n.length <= 200).slice(0, MAX_NOTES) : []
  return { version: s.version, notes }
}

function readSaved(file: string): Saved {
  try {
    if (!existsSync(file)) return {}
    const j = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
    return {
      snoozedUntil: num(j.snoozedUntil),
      openedVersion: typeof j.openedVersion === 'string' && j.openedVersion.length < 64 ? j.openedVersion : undefined,
      checkedAt: num(j.checkedAt),
      auto: typeof j.auto === 'boolean' ? j.auto : undefined,
      staged: readStaged(j.staged)
    }
  } catch {
    return {}
  }
}

function writeSaved(file: string, s: Saved): void {
  try {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(s), 'utf8')
    renameSync(tmp, file)
  } catch {
    // Not worth a card: the snooze is for this run only.
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** Everything the feature reaches outside itself, so tests can run it with fakes (nothing real is run or fetched). */
export type UpdateDeps = {
  exec: Exec
  spawn: Spawn
  /** Late-bound to globalThis.fetch by default, so a stubbed global still applies. */
  fetch: typeof fetch
  now: () => number
  /** This process: the swap helper waits for it to end. */
  pid: number
  execPath: string
  home: string
  /** Where the dmg is mounted (a fresh folder each time). */
  tmpdir: string
  platform: string
  /** Where an updatable bundle may live (default /Applications/miyagi.app, ~/Applications/miyagi.app). */
  allowed: readonly string[]
  realpath: (p: string) => string | undefined
  writable: (p: string) => boolean
  offlineSafe: () => boolean
  resumeMs: number
  /** Restart: the beat before quitting, so the renderer's invoke resolves first. */
  restartMs: number
  /** The download mirror's URL for a version, tried before the official URL (undefined: no mirror). */
  mirror: (version: string) => string | undefined
}

function defaults(home: string): UpdateDeps {
  return {
    exec: realExec,
    spawn: realSpawn,
    fetch: (input, init) => globalThis.fetch(input, init),
    now: () => Date.now(),
    pid: process.pid,
    execPath: process.execPath,
    home,
    tmpdir: tmpdir(),
    platform: process.platform,
    allowed: defaultAllowed(home),
    realpath: realpathOrUndefined,
    writable: isWritable,
    offlineSafe: () => offlineSafe(),
    resumeMs: RESUME_MS,
    restartMs: 150,
    mirror: (version) => (MIRROR_ON ? mirrorInstaller(version, 'mac') : undefined)
  }
}

export function createUpdates(ctx: MainContext, over: Partial<UpdateDeps> = {}): void {
  const home = over.home ?? homedir()
  const d: UpdateDeps = { ...defaults(home), ...over }
  const os: UpdateOs = process.platform === 'win32' ? 'windows' : 'mac'
  const offline = d.offlineSafe()
  // Packaged: always the official release source; MIYAGI_UPDATE_URL / MIYAGI_RELEASE_REPO are ignored (A12, R33: a
  // launchctl setenv must not steer the check). Dev: only with MIYAGI_UPDATE_URL set, and then as it says.
  const source = offline ? undefined : sourceForRun(ctx.app.isPackaged === true, process.env, os)
  const current = ctx.app.getVersion()
  const userData = ctx.app.getPath('userData')
  const file = join(userData, 'updates.json')
  /** The staging folder: <version>/miyagi.app, swap.sh, swap.log. */
  const dir = join(userData, 'updates')
  /** Openable: an official release asset for this platform (R26) AND on safeOpen's allowlist (it opens it). */
  const trusted = (url: string): boolean => isOfficialInstaller(url, os) && isAllowedUrl(url)
  let saved = readSaved(file)
  let phase: UpdatePhase = source ? 'idle' : 'off'
  let latest: Release | undefined
  let inFlight: Promise<UpdateView> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  // ---- auto-install state -----------------------------------------------------------------------------------------
  const here = locate(d.execPath, d.allowed, d.realpath, d.writable)
  /** codesign -R=APP_DR on the running bundle: once, lazily (before the first download or a resumed stage). */
  let signed: boolean | undefined
  let signing: Promise<boolean> | undefined
  let staged: Staged | undefined = saved.staged
  let installing: { ac: AbortController; version: string } | undefined
  /**
   * Failed downloads or checks per version in this run. The next check tries once more (a dropped connection); after
   * MAX_TRIES a version waits for the next launch (the check-only card offers Download meanwhile), so a release that
   * keeps failing never pulls ~200 MB again every 6 h.
   */
  const MAX_TRIES = 2
  const failures = new Map<string, number>()
  const gaveUp = { add: (v: string): void => void failures.set(v, (failures.get(v) ?? 0) + 1), has: (v: string): boolean => (failures.get(v) ?? 0) >= MAX_TRIES }
  let helper: Helper | undefined
  /** The newest release any check read (newer than this app or not), for the whats-new lane. */
  let release: Staged | undefined
  let resumeTimer: ReturnType<typeof setTimeout> | undefined
  const lessonOn = createLessonOn()
  try {
    ctx.engine.onEvent((e) => lessonOn.event(e as LessonEvent))
    if (typeof ctx.engine.onStatus === 'function') ctx.engine.onStatus((connected) => lessonOn.status(connected))
  } catch {
    /* a test context without an engine: no lesson ever runs */
  }

  /**
   * Offline-safe now: at launch, or turned on since (~/miyagi/offline-safe made while miyagi runs, for a demo). One
   * lstat, so it is read again wherever it matters: no check, no new download, no swap, a stage left on disk as is.
   */
  const offlineNow = (): boolean => offline || d.offlineSafe()
  const ability = (): Ability =>
    selfUpdateAbility({
      packaged: ctx.app.isPackaged === true,
      platform: d.platform,
      offlineSafe: offlineNow(),
      bundle: here.bundle,
      allowed: here.allowed,
      writable: here.writable,
      signed
    })
  const autoOn = (): boolean => saved.auto !== false
  /** This copy installs updates itself (else everything is the check-only path, unchanged). */
  const selfUpdate = (): boolean => !offlineNow() && !!source && autoOn() && ability().able
  const ready = (): boolean => phase === 'ready' && !!staged && selfUpdate()

  const view = (): UpdateView => {
    const ab = ability()
    // Offline-safe turned on since launch looks the same as at launch: off, no offer, no ready card.
    const off = offlineNow()
    const shown = off ? undefined : latest
    return {
      phase: off ? 'off' : phase,
      current,
      // Kept through a re-check ('checking'), so the card does not blink every 6 h.
      latest: shown
        ? { version: shown.version, notes: shown.notes, host: hostOf(shown.url), size: shown.size, file: shown.file, sha256: shown.sha256 }
        : undefined,
      snoozedUntil: saved.snoozedUntil && saved.snoozedUntil > d.now() ? saved.snoozedUntil : undefined,
      opened: !!shown && saved.openedVersion === shown.version,
      checkedAt: saved.checkedAt,
      os,
      auto: { on: autoOn(), able: ab.able, ...(ab.why ? { why: ab.why } : {}) },
      ready: !off && phase === 'ready' && staged ? { version: staged.version, notes: [...staged.notes] } : undefined,
      release: release ? { version: release.version, notes: [...release.notes] } : undefined
    }
  }
  const publish = (): UpdateView => {
    const v = view()
    ctx.broadcast('updates', v)
    emitChange()
    return v
  }
  const save = (patch: Saved): void => {
    saved = { ...saved, ...patch }
    writeSaved(file, saved)
  }
  const sawRelease = (r: { version: string; notes: string[] }): void => {
    if (!release || compareSemver(r.version, release.version) >= 0) release = { version: r.version, notes: r.notes.slice(0, MAX_NOTES) }
    emitRelease(r)
  }

  async function fetchRelease(): Promise<Release | undefined> {
    if (!source) return undefined
    const res = await d.fetch(source.url, {
      headers: {
        Accept: source.kind === 'github' ? 'application/vnd.github+json' : 'application/json',
        // Generic on purpose: no install id, no user, nothing but the app name and version.
        'User-Agent': `miyagi/${current}`
      },
      credentials: 'omit',
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) throw new Error(`update check: HTTP ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_BYTES) throw new Error('update check: answer too large')
    const rel = readRelease(JSON.parse(text), os, process.arch)
    // Only an official release asset counts (R26: readRelease already pins it; checked again here, where it is kept).
    // Anything else is no offer at all: the card shows nothing.
    if (rel && !trusted(rel.url)) {
      console.warn(`[updates] ignored a release whose installer is not an official ${OFFICIAL_RELEASE_REPO} asset`)
      return undefined
    }
    return rel
  }

  function check(manual: boolean): Promise<UpdateView> {
    if (!source || offlineNow()) return Promise.resolve(view())
    if (inFlight) return inFlight
    clearTimeout(retryTimer)
    // A staged or downloading update keeps its phase through a re-check (the ready card and Restart stay).
    if (phase !== 'ready' && phase !== 'downloading') phase = 'checking'
    publish()
    inFlight = fetchRelease()
      .then((rel) => {
        if (rel) sawRelease(rel)
        const found = rel && isNewer(rel, current) ? rel : undefined
        if (found && latest?.version !== found.version) console.info(`[updates] miyagi ${found.version} is available (this is ${current})`)
        latest = found
        if (phase === 'checking') phase = found ? 'available' : 'current'
        // Asking by hand means "show me": drop a Later.
        save({ checkedAt: d.now(), ...(manual && found ? { snoozedUntil: undefined } : {}) })
        if (found) startInstall(found)
      })
      .catch((err) => {
        // Offline, rate-limited, a release being uploaded: say nothing, try again later. Keep an offer already found.
        console.warn('[updates] check failed:', err instanceof Error ? err.message : 'unknown')
        if (phase === 'checking') phase = latest ? 'available' : 'failed'
        retryTimer = setTimeout(() => void check(false), RETRY_MS)
        retryTimer.unref?.()
      })
      .then(() => {
        inFlight = undefined
        return publish()
      })
    return inFlight
  }

  // ---- auto-install ---------------------------------------------------------------------------------------------------

  const rmVersion = (version: string): void => {
    if (!SAFE_VERSION.test(version)) return
    try {
      rmSync(join(dir, version), { recursive: true, force: true })
    } catch {
      /* the next launch tidies it */
    }
  }
  const dropStaged = (): void => {
    if (staged) rmVersion(staged.version)
    staged = undefined
    if (saved.staged) save({ staged: undefined })
  }

  const checkSigned = (): Promise<boolean> => {
    if (signed !== undefined) return Promise.resolve(signed)
    if (!here.bundle || !ability().able) return Promise.resolve(false)
    signing ??= signedByUs(d.exec, here.bundle, false).then((ok) => {
      signed = ok
      if (!ok) console.warn('[updates] auto-install: this copy is not signed for updates, so it stays check-only')
      return ok
    })
    return signing
  }

  async function runInstall(rel: Release, signal: AbortSignal): Promise<boolean> {
    const fail = (step: string): false => {
      console.warn(`[updates] auto-install: ${step} failed`)
      gaveUp.add(rel.version)
      rmVersion(rel.version)
      return false
    }
    if (!(await checkSigned()) || signal.aborted) return false
    const vdir = join(dir, rel.version)
    try {
      rmSync(vdir, { recursive: true, force: true })
      mkdirSync(vdir, { recursive: true, mode: 0o700 })
    } catch {
      return fail('folder')
    }
    const get = (url: string) =>
      download({
        url,
        dir: vdir,
        name: DMG_NAME,
        fetch: d.fetch,
        maxBytes: MAX_DMG_BYTES,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        signal,
        sha256: rel.sha256,
        userAgent: `miyagi/${current}`
      })
    // The mirror first, only when GitHub named the hash (the mirror can't change what is kept); then the official URL.
    const mirror = rel.sha256 ? d.mirror(rel.version) : undefined
    let got = mirror ? await get(mirror) : undefined
    if (got && !got.ok && got.step !== 'aborted') {
      console.warn(`[updates] auto-install: the mirror failed (${got.step}); trying GitHub`)
      got = undefined
    }
    got ??= await get(rel.url)
    if (!got.ok) {
      if (got.step !== 'aborted') return fail(got.step)
      rmVersion(rel.version)
      return false
    }
    if (signal.aborted) {
      rmVersion(rel.version)
      return false
    }
    const st = await stageApp({ exec: d.exec, dmg: got.file, dest: vdir, tmpdir: d.tmpdir, version: rel.version, current })
    return st.ok ? true : fail(st.step)
  }

  /** Download, verify and stage `rel` when this copy updates itself and it is newer than anything staged. */
  function startInstall(rel: Release): void {
    if (installing || gaveUp.has(rel.version) || !selfUpdate() || !SAFE_VERSION.test(rel.version) || !trusted(rel.url)) return
    if (staged && compareSemver(staged.version, rel.version) >= 0) return
    const ac = new AbortController()
    installing = { ac, version: rel.version }
    // A staged one stays ready (and installs on quit) while a newer one comes down.
    if (phase !== 'ready') phase = 'downloading'
    void runInstall(rel, ac.signal)
      .catch((err: unknown) => {
        console.warn('[updates] auto-install: failed', err instanceof Error ? err.message : '')
        gaveUp.add(rel.version)
        rmVersion(rel.version)
        return false
      })
      .then((ok) => {
        installing = undefined
        if (ok && !ac.signal.aborted && selfUpdate()) {
          const before = staged
          staged = { version: rel.version, notes: rel.notes.slice(0, MAX_NOTES) }
          save({ staged })
          tidy(dir, staged.version)
          phase = 'ready'
          console.info(`[updates] miyagi ${rel.version} is ready; it goes in when miyagi quits${before ? ` (in place of ${before.version})` : ''}`)
        } else {
          if (ok) rmVersion(rel.version)
          if (phase === 'downloading') phase = latest ? 'available' : 'current'
        }
        publish()
      })
  }

  /** Start the swap helper (install.ts swapScript): it waits for this process to end. */
  function launchSwap(relaunch: boolean): boolean {
    if (!here.bundle || !staged || helper || offlineNow()) return false
    const app = join(dir, staged.version, APP_NAME)
    if (!existsSync(app)) {
      dropStaged()
      return false
    }
    try {
      // Written beside it, then renamed over it: a helper left from an earlier run may still be waiting, and bash reads
      // its script as it goes, so it must keep reading the old file, never a half-new one.
      const script = join(dir, 'swap.sh')
      const tmp = `${script}.${d.pid}.tmp`
      writeFileSync(tmp, swapScript(), { mode: 0o700 })
      chmodSync(tmp, 0o700)
      renameSync(tmp, script)
      const args = [script, ...swapArgs({ pid: d.pid, bundle: here.bundle, staged: app, version: staged.version, relaunch })]
      const h = d.spawn(TOOLS.bash, args, { PATH: SAFE_PATH, HOME: d.home, LC_ALL: 'C' })
      if (!h) return false
      helper = h
      h.onExit(() => {
        if (helper === h) helper = undefined
      })
      console.info(`[updates] installing miyagi ${staged.version} after quit${relaunch ? ', then opening it' : ''}`)
      return true
    } catch (err) {
      console.warn('[updates] auto-install: the swap helper did not start', err instanceof Error ? err.message : '')
      try {
        rmSync(join(dir, `swap.sh.${d.pid}.tmp`), { force: true })
      } catch {
        /* nothing to tidy */
      }
      return false
    }
  }

  /** Restart to update: only when ready and no lesson is on. Then quit the normal way (R44 stops the engine first). */
  function restart(): boolean {
    if (!ready() || lessonOn.on() || helper) return false
    if (!launchSwap(true)) return false
    const t = setTimeout(() => quitFor('restart to update', () => ctx.app.quit()), d.restartMs)
    t.unref?.()
    return true
  }

  /** A stage from an earlier run, still newer than this app: codesign it again, then it is ready. */
  async function resume(): Promise<void> {
    const s = staged
    // Offline-safe since launch: leave the stage on disk as it is (it is checked again at the next launch).
    if (!s || installing || phase === 'ready' || offlineNow()) return
    if (!selfUpdate() || !(await checkSigned())) {
      dropStaged()
      publish()
      return
    }
    const step = await checkApp(d.exec, join(dir, s.version, APP_NAME), s.version, current, false)
    if (staged !== s) return
    if (step) {
      console.warn(`[updates] auto-install: ${step} failed (the update staged before)`)
      dropStaged()
      publish()
      return
    }
    phase = 'ready'
    sawRelease(s)
    publish()
  }

  setLive({ ready, restart })

  ctx.handle('updates:get', () => view())
  ctx.handle('updates:check', () => check(true))
  ctx.handle('updates:download', async () => {
    if (phase !== 'available' || !latest) return view()
    // The pin once more at the moment of opening: never anything but an official asset, even if a later edit lets
    // something else into `latest`. Refused: the offer goes away (nothing to show).
    if (!trusted(latest.url)) {
      console.warn('[updates] refused to open an installer that is not an official release asset')
      latest = undefined
      phase = 'current'
      return publish()
    }
    // TODO(R26): the SHA-256 is not verified against the installer. latest.sha256 (the asset's `digest`, or a
    // "sha256:" line) is read, but the BROWSER downloads the file, so main never holds the bytes to hash, and the
    // digest comes from the same GitHub answer as the URL (a hijacked release would change both). R26 step 4 is the
    // fix: a signed miyagi.study/update/latest.json (Ed25519, public key built into the app) carrying version, url
    // and sha256, then an in-app download that hashes the file and opens it only on a match. (The auto-install path
    // hashes its own download and also requires Apple's notarization and our team's signature.)
    const ok = await safeOpenExternal(latest.url)
    if (ok) save({ openedVersion: latest.version })
    return publish()
  })
  ctx.handle('updates:later', () => {
    save({ snoozedUntil: d.now() + SNOOZE_MS })
    return publish()
  })
  ctx.handle('updates:quit', () => {
    // A beat so the renderer's invoke resolves before the windows close.
    setTimeout(() => ctx.app.quit(), 150)
    return true
  })
  ctx.handle('updates:auto', (on) => {
    if (typeof on !== 'boolean' || offlineNow()) return view()
    save({ auto: on })
    if (!on) {
      // Off: no download, nothing staged; a newer release is the check-only offer again.
      installing?.ac.abort()
      if (phase === 'ready' || phase === 'downloading') phase = latest ? 'available' : 'current'
      dropStaged()
    } else if (latest && phase === 'available') startInstall(latest)
    return publish()
  })
  ctx.handle('updates:restart', () => restart())

  // ---- what an earlier run left in userData/updates ----------------------------------------------------------------
  // Offline-safe touches nothing on disk (the demo Mac): no swap, no tidy, even with a staged update there.
  if (!offline) {
    const rule = stagedAtLaunch(staged, current, !!staged && existsSync(join(dir, staged.version, APP_NAME)))
    if (rule === 'drop' || (rule === 'check' && !selfUpdate())) dropStaged()
    tidy(dir, staged?.version)
    if (staged) {
      resumeTimer = setTimeout(() => void resume().catch(() => undefined), d.resumeMs)
      resumeTimer.unref?.()
    }
  }

  if (!source) return
  const first = setTimeout(() => void check(false), CHECK_DELAY_MS)
  first.unref?.()
  const tick = setInterval(() => void check(false), CHECK_EVERY_MS)
  tick.unref?.()
  ctx.app.whenReady().then(() => {
    powerMonitor.on('resume', () => {
      if (!saved.checkedAt || d.now() - saved.checkedAt >= CHECK_EVERY_MS) setTimeout(() => void check(false), CHECK_DELAY_MS)
    })
  })
  ctx.app.on('before-quit', () => {
    clearTimeout(first)
    clearTimeout(retryTimer)
    clearTimeout(resumeTimer)
    clearInterval(tick)
    installing?.ac.abort()
    // Install on quit: once per quit (a quit that is called off leaves the helper to give up after 60 s). ready() reads
    // offline-safe again: a flag made since launch means no swap.
    if (ready() && !helper) launchSwap(false)
  })
}

export default defineMainFeature({
  id: 'updates',
  setup(ctx) {
    createUpdates(ctx)
  }
})

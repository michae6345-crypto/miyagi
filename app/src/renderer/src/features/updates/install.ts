/**
 * Feature: updates, auto-install (agents/auto-install.md). The pure part: no Electron, no fs, no child processes.
 * Main (src/main/features/updates.ts and its helpers in src/main/features/updates/) does the work; this file holds the
 * rules, so tests can check them with plain values.
 *
 *   APP_DR / TEAM_DR           the designated requirements the running app, the staged app and the dmg must meet
 *   bundleOf / selfUpdateAbility   who may update itself (else the check-only card, exactly as before)
 *   notarized / readInfo       reading spctl's verdict and an Info.plist (plutil -convert json)
 *   stagedAtLaunch             what to do with an update a previous run staged
 *   swapScript / swapArgs      the bash helper that swaps the bundle after miyagi quits, and its argv
 *   READY_COPY ... updatesLine the words people see (card, home notice, Settings)
 *
 * The swap helper's text is a constant: every value goes in as argv, never pasted into the script.
 */
import { compareSemver, type UpdateView } from './manifest'

export const APP_ID = 'dev.sandhacks.miyagi'
export const TEAM_ID = 'RKDC6AKJA8'
/** The running app and the staged one: Apple's anchor, our bundle id, our team. */
export const APP_DR = `anchor apple generic and identifier "${APP_ID}" and certificate leaf[subject.OU] = "${TEAM_ID}"`
/** The dmg: Apple's anchor and our team (a disk image has no bundle id of ours). */
export const TEAM_DR = `anchor apple generic and certificate leaf[subject.OU] = "${TEAM_ID}"`
/** spctl's source line for a notarized Developer ID build. Plain "Developer ID" (not notarized) is refused. */
export const NOTARIZED = 'Notarized Developer ID'
export const APP_NAME = 'miyagi.app'
export const DMG_NAME = 'Miyagi-Mac.dmg'
export const MAX_DMG_BYTES = 1.5 * 1024 ** 3
export const DOWNLOAD_TIMEOUT_MS = 30 * 60_000
/** Child process timeouts (ms). A deep verify reads every file of the bundle, so it gets more than the plain one. */
export const TIMEOUTS = { codesign: 30_000, codesignDeep: 60_000, spctl: 60_000, hdiutil: 120_000, ditto: 300_000, plutil: 10_000 } as const
/** The only PATH the swap helper and the checks run with (never the learner's). */
export const SAFE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin:/usr/libexec'
/** A version that is safe as a folder name: x.y.z and an optional dotted prerelease. */
export const SAFE_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z-]{1,64}(?:\.[0-9A-Za-z-]{1,64}){0,8})?$/

// ---- who may update itself ----------------------------------------------------------------------------------------

/** The .app around a main process executable (.../miyagi.app/Contents/MacOS/miyagi), or undefined. */
export function bundleOf(execPath: string): string | undefined {
  const m = /^(\/(?:[^/]+\/)*[^/]+\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)
  return m?.[1]
}

/** Where an updatable miyagi lives: /Applications/miyagi.app or ~/Applications/miyagi.app. */
export const allowedBundles = (home: string): string[] => [`/Applications/${APP_NAME}`, `${home.replace(/\/+$/, '')}/Applications/${APP_NAME}`]

export type HostFacts = {
  packaged: boolean
  /** process.platform */
  platform: string
  offlineSafe: boolean
  /** The running bundle after realpath (undefined: not a bundle, or it could not be resolved). */
  bundle?: string
  /** allowedBundles(home), after realpath where they exist. */
  allowed: readonly string[]
  /** The bundle and its parent folder are writable by this user. */
  writable: boolean
  /** codesign -R=APP_DR on the running bundle: undefined until it ran (lazily, once). */
  signed?: boolean
}

export type Ability = { able: boolean; why?: string }

/** Why the toggle is off and greyed out, one short line each. Offline-safe is a hidden mode: its line says nothing of it. */
export const AUTO_WHY = {
  off: 'Updates are off for now.',
  os: 'Only on a Mac for now.',
  place: 'Needs miyagi in Applications.',
  write: "Can't replace miyagi in its folder.",
  sign: "This copy of miyagi can't update itself."
} as const

/**
 * Conditions 1 to 4 of the brief (the pref, condition 5, is UpdateView.auto.on). A signature not checked yet does not
 * block: main checks it before the first download and the answer flips `able` when it fails.
 */
export function selfUpdateAbility(f: HostFacts): Ability {
  if (f.offlineSafe) return { able: false, why: AUTO_WHY.off }
  if (f.platform !== 'darwin') return { able: false, why: AUTO_WHY.os }
  if (!f.packaged || !f.bundle) return { able: false, why: AUTO_WHY.place }
  if (/\/AppTranslocation\//.test(f.bundle) || f.bundle.startsWith('/Volumes/') || !f.allowed.includes(f.bundle)) return { able: false, why: AUTO_WHY.place }
  if (!f.writable) return { able: false, why: AUTO_WHY.write }
  if (f.signed === false) return { able: false, why: AUTO_WHY.sign }
  return { able: true }
}

// ---- reading tool output ------------------------------------------------------------------------------------------

export type ExecResult = { code: number; stdout: string; stderr: string }

/** codesign --verify: exit 0 is the only pass (a failed -R requirement exits 3). */
export const signedOk = (r: ExecResult): boolean => r.code === 0

/**
 * spctl --assess -v: exit 0, a "<path>: accepted" line, no "rejected" line, and "source=Notarized Developer ID".
 * Plain Developer ID (signed, not notarized), ad hoc, "no usable signature" and every rejection are refused.
 */
export function notarized(r: ExecResult): boolean {
  if (r.code !== 0) return false
  const lines = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).map((l) => l.trim())
  if (lines.some((l) => /:\s*rejected\b/.test(l))) return false
  return lines.some((l) => /:\s*accepted$/.test(l)) && lines.includes(`source=${NOTARIZED}`)
}

/** An Info.plist as plutil -convert json -o - prints it: the bundle id and the short version. */
export function readInfo(json: string): { id?: string; version?: string } {
  try {
    const j = JSON.parse(json) as Record<string, unknown>
    const s = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= 200 ? v : undefined)
    return { id: s(j.CFBundleIdentifier), version: s(j.CFBundleShortVersionString) }
  } catch {
    return {}
  }
}

/** The staged app is the release we asked for: our id, exactly that version, and newer than the running one. */
export function stagedInfoOk(info: { id?: string; version?: string }, want: string, current: string): boolean {
  return info.id === APP_ID && info.version === want && compareSemver(want, current) > 0
}

/**
 * An update a previous run staged (updates.json `staged`): 'drop' when it is not newer than this app any more (it went
 * in, or someone installed a dmg by hand) or its folder is gone; 'check' when it is still newer (codesign it again,
 * then it is ready).
 */
export function stagedAtLaunch(staged: { version: string } | undefined, current: string, exists: boolean): 'none' | 'drop' | 'check' {
  if (!staged) return 'none'
  if (!SAFE_VERSION.test(staged.version) || !exists) return 'drop'
  return compareSemver(staged.version, current) > 0 ? 'check' : 'drop'
}

// ---- the swap helper ----------------------------------------------------------------------------------------------

export type SwapArgs = { pid: number; bundle: string; staged: string; version: string; relaunch: boolean }

/** The helper's argv after the script path. Values only; the script checks each one before it acts. */
export function swapArgs(a: SwapArgs): string[] {
  return [String(a.pid), a.bundle, a.staged, a.version, a.relaunch ? '1' : '0', APP_DR, APP_ID]
}

/**
 * The swap helper, bash 3.2 (macOS /bin/bash). main writes it to <userData>/updates/swap.sh (0700) and starts it
 * detached with PATH=SAFE_PATH as the whole environment, so every tool below is the system's.
 *
 *   $1 pid       the miyagi that is quitting       $5 relaunch  1: open miyagi after (Restart), 0: not (quit)
 *   $2 bundle    /Applications/miyagi.app           $6 dr        the designated requirement (APP_DR)
 *   $3 staged    <userData>/updates/<v>/miyagi.app  $7 app id    dev.sandhacks.miyagi
 *   $4 version   the staged version
 *
 * It touches only the bundle, its .old.<pid> sibling, the staging folder and updates/swap.log. Never sudo.
 * SWAP_* in the environment set the waits (tests only; main never passes them).
 */
export function swapScript(): string {
  // String.raw keeps every backslash as bash needs it; D writes bash's own "${" (a template would read it as ours).
  const D = '$'
  return String.raw`#!/bin/bash
# miyagi swap helper (app/src/renderer/src/features/updates/install.ts swapScript). Values come in as arguments only.
set -u
PID="${D}{1:-}"; BUNDLE="${D}{2:-}"; STAGED="${D}{3:-}"; VERSION="${D}{4:-}"; RELAUNCH="${D}{5:-}"; DR="${D}{6:-}"; APP_ID="${D}{7:-}"
TICK="${D}{SWAP_TICK:-0.2}"; PID_TICKS="${D}{SWAP_PID_TICKS:-300}"; QUIET_TICKS="${D}{SWAP_QUIET_TICKS:-10}"; BUSY_TICKS="${D}{SWAP_BUSY_TICKS:-75}"

bad() { echo "swap: $1" >&2; exit 2; }
case "$PID" in ''|*[!0-9]*) bad pid ;; esac
case "$RELAUNCH" in 0|1) ;; *) bad relaunch ;; esac
for n in "$PID_TICKS" "$QUIET_TICKS" "$BUSY_TICKS"; do case "$n" in ''|*[!0-9]*) bad ticks ;; esac; done
case "$TICK" in ''|*[!0-9.]*) bad tick ;; esac
[ -n "$DR" ] && [ -n "$APP_ID" ] || bad requirement
VRE='^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(-[0-9A-Za-z.-]{1,64})?$'
[[ $VERSION =~ $VRE ]] || bad version
for p in "$BUNDLE" "$STAGED"; do
  case "$p" in /*) ;; *) bad path ;; esac
  case "$p" in *.app) ;; *) bad path ;; esac
  case "$p" in */../*|*/./*|*//*) bad path ;; esac
done
STAGE_DIR="$(dirname "$STAGED")"
UPDATES="$(dirname "$STAGE_DIR")"
[ "$(basename "$STAGE_DIR")" = "$VERSION" ] && [ "$(basename "$UPDATES")" = updates ] || bad staging
[ "$(basename "$STAGED")" = "$(basename "$BUNDLE")" ] || bad name
LOG="$UPDATES/swap.log"

# One line per run in updates/swap.log, the last 50 kept.
say() {
  local tmp="$LOG.tmp.$$"
  { [ -f "$LOG" ] && tail -n 49 "$LOG"; printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1"; } > "$tmp" 2>/dev/null && mv -f "$tmp" "$LOG"
}
drop_staging() { rm -rf "$STAGE_DIR"; }
relaunch() { if [ "$RELAUNCH" = 1 ]; then open "$BUNDLE" >/dev/null 2>&1; fi; return 0; }
plist() { PlistBuddy -c "Print :$1" "$2/Contents/Info.plist" 2>/dev/null; }
# The device a path is on: BSD stat on macOS; GNU stat elsewhere (CI runs this helper's tests on Linux).
if stat -f %d / >/dev/null 2>&1; then devof() { stat -f %d "$1"; }; else devof() { stat -c %d "$1"; }; fi
# $1 >= $2 for x.y.z versions (a prerelease sorts below its release). Unreadable: no.
ver_ge() {
  local re='^([0-9]+)\.([0-9]+)\.([0-9]+)(-(.+))?$' a1 a2 a3 ap b1 b2 b3 bp
  [[ ${D}{1%%+*} =~ $re ]] || return 1
  a1=${D}{BASH_REMATCH[1]}; a2=${D}{BASH_REMATCH[2]}; a3=${D}{BASH_REMATCH[3]}; ap=${D}{BASH_REMATCH[5]}
  [[ ${D}{2%%+*} =~ $re ]] || return 1
  b1=${D}{BASH_REMATCH[1]}; b2=${D}{BASH_REMATCH[2]}; b3=${D}{BASH_REMATCH[3]}; bp=${D}{BASH_REMATCH[5]}
  if ((10#$a1 != 10#$b1)); then ((10#$a1 > 10#$b1)); return; fi
  if ((10#$a2 != 10#$b2)); then ((10#$a2 > 10#$b2)); return; fi
  if ((10#$a3 != 10#$b3)); then ((10#$a3 > 10#$b3)); return; fi
  [ -z "$ap" ] && return 0
  [ -z "$bp" ] && return 1
  [ "$ap" = "$bp" ] && return 0
  [[ $ap > $bp ]]
}

# 1. Wait for the miyagi that started us to quit, then for nothing to run from the bundle for a moment (its helpers).
n=0
while kill -0 "$PID" 2>/dev/null; do
  n=$((n + 1))
  if [ "$n" -ge "$PID_TICKS" ]; then say "kept $VERSION: miyagi ($PID) did not quit"; exit 0; fi
  sleep "$TICK"
done
PAT="$(printf '%s' "$BUNDLE/Contents/" | sed 's/[][\.*^$+?(){}|]/\\&/g')"
running() { pgrep -f -- "$PAT" 2>/dev/null | grep -qvx "$$"; }
quiet=0; busy=0
while [ "$quiet" -lt "$QUIET_TICKS" ]; do
  if running; then
    quiet=0; busy=$((busy + 1))
    # A new miyagi (app.relaunch after setup or a delete): leave everything for the next quit.
    if [ "$busy" -ge "$BUSY_TICKS" ]; then say "kept $VERSION: miyagi is running again"; exit 0; fi
  else
    quiet=$((quiet + 1))
  fi
  sleep "$TICK"
done

# 2. The installed app is ours, and the staged one still passes.
if [ ! -d "$BUNDLE" ] || [ "$(plist CFBundleIdentifier "$BUNDLE")" != "$APP_ID" ]; then
  drop_staging; say "removed $VERSION: no miyagi at $BUNDLE"; exit 0
fi
if [ ! -d "$STAGED" ] || ! codesign --verify --deep --strict "-R=$DR" "$STAGED" >/dev/null 2>&1 \
  || [ "$(plist CFBundleShortVersionString "$STAGED")" != "$VERSION" ] || [ "$(plist CFBundleIdentifier "$STAGED")" != "$APP_ID" ]; then
  drop_staging; say "removed $VERSION: it failed its check"; relaunch; exit 0
fi

# 3. Already as new (an hourly ship, a dmg dragged in by hand): nothing to do.
HAVE="$(plist CFBundleShortVersionString "$BUNDLE")"
if ver_ge "$HAVE" "$VERSION"; then drop_staging; say "removed $VERSION: $HAVE is installed"; relaunch; exit 0; fi

# The checks above take a while (a deep codesign reads the whole bundle): miyagi may have been opened again meanwhile.
# Never move a running app: leave everything for the next quit.
if running; then say "kept $VERSION: miyagi is running again"; exit 0; fi

# 4. Swap: the old one aside, the new one in its place (a rename on one volume, a copy across volumes). A logout or
# shutdown signal between the two moves would leave no miyagi.app, so they are ignored until the swap is settled.
OLD="$BUNDLE.old.$$"
trap '' HUP INT TERM
if ! mv "$BUNDLE" "$OLD"; then drop_staging; say "removed $VERSION: could not move $HAVE aside"; relaunch; exit 0; fi
if [ "$(devof "$(dirname "$BUNDLE")")" = "$(devof "$STAGE_DIR")" ]; then
  mv "$STAGED" "$BUNDLE"
else
  ditto "$STAGED" "$BUNDLE"
fi
if [ $? -ne 0 ] || [ ! -d "$BUNDLE" ]; then
  rm -rf "$BUNDLE"
  if mv "$OLD" "$BUNDLE"; then say "kept $HAVE: the swap to $VERSION failed"; else say "the swap to $VERSION failed; the old app is at $OLD"; fi
  drop_staging; relaunch; exit 0
fi
trap - HUP INT TERM

# 5. Tidy up, one log line. 6. Open it again only when the learner pressed Restart.
rm -rf "$OLD"
drop_staging
say "installed $VERSION over $HAVE"
relaunch
exit 0
`
}

// ---- which island card ------------------------------------------------------------------------------------------

const snoozed = (v: UpdateView, now: number): boolean => !!(v.snoozedUntil && v.snoozedUntil > now)

/**
 * The check-only card (offer, then the install steps) wants the island: an offer not snoozed, or the steps the learner
 * asked for. Never while an update downloads or waits to go in: that is the ready card's, or nothing.
 */
export function cardWanted(v: UpdateView | undefined, steps: boolean, now: number): boolean {
  if (!v?.latest) return false
  if (steps) return true
  if (v.phase === 'downloading' || v.phase === 'ready') return false
  return !snoozed(v, now)
}

/** The ready card wants the island: an update is staged and the learner did not say Later in the last 24 h. */
export function readyWanted(v: UpdateView | undefined, steps: boolean, now: number): boolean {
  if (!v || v.phase !== 'ready' || !v.ready || steps) return false
  return !snoozed(v, now)
}

// ---- words ----------------------------------------------------------------------------------------------------------

/** The island card when an update is staged. Title + body, and title + failed (a refused Restart): 12 words each. */
export const READY_COPY = {
  title: 'miyagi updated. Restart to finish.',
  body: 'Takes a few seconds. Your lessons stay.',
  failed: 'Not now. It installs when you quit.',
  later: 'Later',
  restart: 'Restart'
} as const

/** The home window's one quiet line. */
export const NOTICE_COPY = { text: 'Update ready', restart: 'Restart' } as const

/** Settings > Updates. */
export const AUTO_COPY = { label: 'Install updates automatically', caption: 'Downloads in the background. Installs when you quit.' } as const

/** The "Check for updates" row: its caption by phase, and the one extra button it offers. */
export function updatesLine(v: UpdateView | undefined, checking = false): { caption: string; action?: 'restart' | 'download' } {
  if (!v || v.phase === 'off' || v.phase === 'idle') return { caption: checking ? 'Checking…' : 'miyagi also checks on its own.' }
  if (v.phase === 'ready' && v.ready) return { caption: `miyagi ${v.ready.version} is ready. Restart to finish.`, action: 'restart' }
  if (v.phase === 'downloading') return { caption: v.latest ? `Downloading miyagi ${v.latest.version}…` : 'Downloading…' }
  if (checking || v.phase === 'checking') return { caption: 'Checking…' }
  if (v.phase === 'available' && v.latest) return { caption: `miyagi ${v.latest.version} is ready.`, action: 'download' }
  if (v.phase === 'failed') return { caption: "Couldn't check. Try again later." }
  return { caption: 'You have the latest miyagi.' }
}

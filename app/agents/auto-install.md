# auto-install

**Status:** claimed (Nov 28, Michael's side) · **Branch:** `michael/app-auto-install` · **Stage port:** 5611 · **Owner after review:** Adrian (app core, releases)
**Do not merge before the Dec 1 interview:** it can replace /Applications/miyagi.app on quit.
Supersedes the electron-updater design in #245 (`michael/app-auto-update`, draft, never merged).

## Goal (Michael, Nov 28)
Updates like Claude Desktop. miyagi downloads a new version in the background, checks Apple's signature on it, and
installs it when you quit. When it is ready, a calm notice, never mid-lesson: "miyagi updated. Restart to finish."
with Restart and Later. The menu bar offers the same. Settings has "Install updates automatically" (on by default for
the beta) and "Check now". Offline-safe mode (#303, `main/offlineSafe.ts`) means no updates at all.

## Why it is possible now
The shipped app is Developer ID signed (team RKDC6AKJA8) and notarized. Builds with the same designated requirement
keep their Keychain item and Screen Recording / Accessibility grants, so an in-place swap does not re-prompt.

## Approach: download, verify, stage, swap on quit
No electron-updater (not a dependency; Squirrel.Mac needs a zip and a latest-mac.yml feed we don't publish). We already
publish exactly one thing: `Miyagi-Mac.dmg` on the rolling `mac` release, which the check (`main/features/updates.ts`)
already finds and pins (`manifest.ts officialInstaller`). No package.json, electron-builder.yml or release change.

### Who may self-update (`selfUpdate`), else the check-only card stays exactly as today
1. Packaged, macOS, not offline-safe.
2. The running bundle (from `process.execPath`, `.../miyagi.app/Contents/MacOS/<exe>`) is `/Applications/miyagi.app` or
   `~/Applications/miyagi.app` after realpath; never under `/Volumes/` or `/AppTranslocation/`.
3. The bundle and its parent folder are writable by this user.
4. The running bundle passes `codesign --verify --strict -R=<DR>`, DR =
   `anchor apple generic and identifier "dev.sandhacks.miyagi" and certificate leaf[subject.OU] = "RKDC6AKJA8"`.
   Run once, lazily, with a timeout; cache the answer. (Michael's local-dev loop builds fail this: check-only card.)
5. "Install updates automatically" is on (absent = on).

### Phases
Today's `off | idle | checking | current | available | failed`, plus `downloading` and `ready`.
1. A check finds a newer `latest` and `selfUpdate` holds: phase `downloading` (no card; Settings says so).
2. Download `latest.url` (official URL only) to `<userData>/updates/<version>/Miyagi-Mac.dmg.part`, SHA-256 while
   streaming, cap 1.5 GB, overall timeout 30 min, aborted on quit; rename when complete. If `latest.sha256` is known it
   must match.
3. The dmg: `spctl --assess --type open --context context:primary-signature -v <dmg>` accepted with
   `source=Notarized Developer ID`, and `codesign --verify --strict -R=<team DR without identifier> <dmg>`.
4. Mount hidden: `hdiutil attach -nobrowse -readonly -noautoopen -mountpoint <tmp> <dmg>` (nothing in Finder, no
   window). `ditto <mnt>/miyagi.app <userData>/updates/<version>/miyagi.app`. Always `hdiutil detach -force` after.
5. The staged app: `codesign --verify --deep --strict -R=<DR>`; `spctl --assess --type execute -v` accepted with
   `source=Notarized Developer ID` (the dmg is stapled, the app inside may need Apple's online check: we are online);
   Info.plist (`plutil -convert json -o - ...`) CFBundleIdentifier is `dev.sandhacks.miyagi` and
   CFBundleShortVersionString equals `latest.version` and is newer than `app.getVersion()`; `Contents/Resources/engine`
   exists.
6. Any failure: delete that version's folder, one log line `[updates] auto-install: <step> failed`, phase `available`
   (the check-only card's Download, as today). Try auto again at the next 6 h check, never in a loop.
7. Verified: phase `ready`; `updates.json` keeps `staged: {version, notes}`; older version folders removed. A newer
   release while one is staged: download and verify it, then it replaces the staged one.
8. Next launch: staged version <= current (it went in, or someone installed a DMG) → delete staging. Still newer and
   still passes codesign → `ready` again.

All child processes: `execFile` with argument arrays (never a shell string), timeouts (codesign 30 s, spctl 60 s,
hdiutil 120 s). Put the Electron-free logic in a pure module (`features/updates/install.ts`: DRs, eligibility,
output parsing, the swap script text, staged-state rules) and the process work in non-registered helpers under
`src/main/features/updates/` (the `./features/*.ts` glob only registers top-level files). Inject `exec`, `fetch` and fs
roots so tests use fakes.

### Installing
- **Restart** (`updates:restart`): only in phase `ready` and with no lesson on. Main knows lessons with
  `createLessonOn` (exported by `features/launch.ts`) on `ctx.engine.onEvent` / `onStatus`; a restart while a lesson
  runs is refused (returns false). Then spawn the swap helper with relaunch on and quit the normal way
  (`quitFor('restart to update', () => ctx.app.quit())`, crashLog), so R44's will-quit stops the engine first.
- **Install on quit**: phase `ready`, auto on, `selfUpdate` holds, not offline-safe: on `before-quit`, spawn the helper
  once with relaunch off.
- **The swap helper**: bash text from the pure module, written to `<userData>/updates/swap.sh` (0700), started with
  `spawn('/bin/bash', [script, ...args], {detached: true, stdio: 'ignore'}).unref()`. Values go in as argv, never
  pasted into the script text. It:
  1. waits for the old pid to exit (≤ 60 s), then for no process running from `<bundle>/Contents/` for 2 s
     (`pgrep -f`); a new instance (an `app.relaunch()` from onboarding or account delete) means give up and keep the
     staging for the next quit;
  2. re-checks the staged app (codesign DR, Info.plist version = expected); bad → delete staging, stop;
  3. if the installed bundle's version is already >= expected (the hourly ship on Michael's Mac, a dragged DMG) →
     delete staging; relaunch if asked; stop;
  4. `mv <bundle> <bundle>.old.<pid>`, then `mv <staged> <bundle>` (or `ditto` across volumes); on failure put the old
     one back;
  5. removes the `.old` copy, appends one line to `<userData>/updates/swap.log` (keep 50 lines);
  6. `open <bundle>` only when relaunch is on (the learner pressed Restart).
  It never uses sudo and touches only the bundle, its `.old.*` sibling and the staging folder.

### What people see
- **Island card `upd-ready`** (priority 45, the update card's gating: gate open, no lesson, build or pause, quiet 4 s):
  head (bonsai, miyagi, version) · "miyagi updated. Restart to finish." · "It takes a few seconds. Your lessons stay."
  · QuietButton Later · PrimaryButton Restart. Later and Esc snooze it 24 h (it still installs on quit).
- The check-only offer / steps card shows only without `selfUpdate`. Its last step drops "Open Anyway" (notarized now).
- **Home window**: a quiet one-line notice while `ready`, "Update ready" + Restart, at the foot of the home / library
  window, if a feature folder can host it (not core). If only core can, write a Core request instead.
- **Menu bar** (`features/launch.ts`, the Tray): "Restart to update" above Quit while `ready` and no lesson. updates.ts
  exports `updateReady()` and `onUpdateChange(fn)`; launch.ts rebuilds its menu on change (like `onOverlaysHidden`).
- **Settings > Updates** (`features/settings/rows.tsx`, the About panel's update rows, and the v4 `UpdatesRow`): a group
  headed "Updates" with
  - toggle "Install updates automatically", caption "Downloads in the background. Installs when you quit."; disabled
    with "Needs miyagi in Applications." (or the matching reason) when `selfUpdate` can't hold;
  - "Check for updates" with Check now, caption by phase: Checking… · You have the latest miyagi. · Downloading miyagi
    {v}… · miyagi {v} is ready. Restart to finish. (+ Restart) · miyagi {v} is ready. (+ Download, check-only) ·
    Couldn't check. Try again later.
- Copy: lowercase miyagi, ≤12 words per card, one primary per surface, no hue (nothing passed), no hex outside theme.

### State and IPC
- `<userData>/updates.json` gains `auto?: boolean` and `staged?: {version, notes}` (not prefs.ts, which is core).
- New handles: `updates:auto` (boolean → saves, returns view), `updates:restart` (→ boolean).
- `UpdateView` gains `auto: {on: boolean; able: boolean; why?: string}`, `ready?: {version, notes}`, and
  `release?: {version, notes}`: the newest release any check read (newer or not). Plus exports from updates.ts:
  `onReleaseRead(fn)` (every release a check reads, and the staged one at launch) for the stacked what's-new lane
  (`michael/app-whats-new`), `updateReady()`, `onUpdateChange(fn)`.
- Offline-safe: no source, no timers, no download, and no swap even if a staged update is on disk.

## Tests (offline; nothing real is mounted, swapped, opened or fetched)
- eligibility matrix (unpackaged, /Volumes, AppTranslocation, ~/Downloads, /Applications, ~/Applications, not writable,
  signature fails, offline-safe, auto off);
- codesign / spctl output parsing (Notarized Developer ID accepted; plain Developer ID, adhoc, rejected refused);
- download with a fake fetch: hash match, mismatch, too big, abort;
- the verify chain with a fake exec: each step failing falls back to `available` and deletes staging;
- the state machine: check → downloading → ready; snooze; restart refused mid-lesson; restart spawns relaunch on and
  quits; before-quit spawns relaunch off once; offline-safe does nothing with a staged update on disk; auto off keeps
  the check-only card;
- the swap script run for real in a temp folder with fake bundles and fake `codesign` / `pgrep` / `open` on PATH:
  swaps; target already newer; restore on failure; relaunch only when asked; a new instance means give up;
- tray item shown only when ready and no lesson; card copy ≤12 words; brand grep.
- Stage: `web.ts` `&upd=ready | downloading | auto-off`; headless shots `app/agents/shots/auto-install-*.png`, light
  and dark.

## Core requests (Adrian)
1. On a real Developer ID build: confirm install-on-quit runs on R44's will-quit → `app.exit(0)` path, and that no
   window `close` handler cancels a quit while the helper waits.
2. If settings move into `prefs.ts` later, move `auto` with them.
3. Michael's Mac runs `~/miyagi/tools/hourly-ship.sh`, which also installs into /Applications after miyagi quits. The
   helper's version check (step 3) makes the two safe together; turn auto-install off there while it runs if in doubt.

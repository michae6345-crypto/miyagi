# auto-install

**Status:** review passed (round 2), follow-up hardening reviewed (Nov 29), not run in Electron (Michael's side) · **Branch:** `michael/app-auto-install` · **Stage port:** 5611 · **Owner after review:** Adrian (app core, releases)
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
   (the check-only card's Download, as today). The next check tries that version once more (a dropped connection);
   after 2 failures it waits for the next launch, so a release that keeps failing never pulls the DMG every 6 h.
   Never in a loop.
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
- **The swap helper**: bash text from the pure module, written to `<userData>/updates/swap.sh.<pid>.tmp` (0700) and
  renamed over `swap.sh` (a helper left from an earlier run keeps reading the old file), started with
  `spawn('/bin/bash', [script, ...args], {detached: true, stdio: 'ignore'}).unref()`. Values go in as argv, never
  pasted into the script text. It:
  1. waits for the old pid to exit (≤ 60 s), then for no process running from `<bundle>/Contents/` for 2 s
     (`pgrep -f`); a new instance (an `app.relaunch()` from onboarding or account delete) means give up and keep the
     staging for the next quit;
  2. re-checks the staged app (codesign DR, Info.plist version = expected); bad → delete staging, stop;
  3. if the installed bundle's version is already >= expected (the hourly ship on Michael's Mac, a dragged DMG) →
     delete staging; relaunch if asked; stop; then looks once more for anything running from the bundle (the checks
     take seconds; miyagi may have been opened again): if so, keep the staging and stop;
  4. `mv <bundle> <bundle>.old.<pid>`, then `mv <staged> <bundle>` (or `ditto` across volumes); on failure put the old
     one back. HUP, INT and TERM are ignored between the two moves (a logout can't leave no miyagi.app);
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
- Offline-safe: no source, no timers, no download, and no swap even if a staged update is on disk. Read again at a
  check, a download, Restart, the quit and the resumed stage, so a flag file made while miyagi runs counts at once.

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
   window `close` handler cancels a quit while the helper waits. (A quit that is called off is safe: the helper waits
   60 s for the pid, gives up, keeps the staging; the next quit starts it again.)
2. If settings move into `prefs.ts` later, move `auto` with them.
3. Michael's Mac runs `~/miyagi/tools/hourly-ship.sh`, which also installs into /Applications after miyagi quits. The
   helper's version check (step 3) makes the two safe together; turn auto-install off there while it runs if in doubt.
4. macOS App Management (13+): on a real build, check that the helper (bash, started by miyagi, so miyagi is its
   responsible process, same team as the bundle) can move /Applications/miyagi.app without a prompt. If macOS blocks
   it, the move fails, the helper puts nothing in place and logs "could not move ... aside", and miyagi stays as it
   was. The fix then is an `NSUpdateSecurityPolicy` key in Info.plist (electron-builder.yml `extendInfo`, core).
5. Delete my data (`features/accountDelete/wipe.ts`, not this lane's): add `updates` to `USER_DATA_DIRS`, so a staged
   update (about 500 MB, no personal data) and `swap.log` go too.
6. `test/errorCopy.test.ts` CATALOGS (shared): add `renderer/src/features/updates/install.ts`, `Settings.tsx` and
   `HomeNotice.tsx`. This lane's own test runs the same checks over them (`test/autoInstall.test.ts`, words and brand).

Review round 1 (Nov 29) needed no new core change: all three fixes are in this lane's files.

## Notes (first pass, Nov 28)
**Built**
- Pure rules: `renderer/src/features/updates/install.ts` (DRs, `selfUpdateAbility`, `notarized` / `readInfo`,
  `stagedAtLaunch`, `swapScript` / `swapArgs`, `cardWanted` / `readyWanted`, the copy, `updatesLine`).
- Main helpers (not registered): `main/features/updates/` `exec.ts` (execFile with argv, timeouts, SAFE_PATH; the
  detached spawn), `download.ts`, `stage.ts` (the verify chain), `host.ts` (bundle, writability, tidy), `live.ts`
  (`updateReady`, `restartToUpdate`, `onUpdateChange`, `onReleaseRead`; launch.ts reads this file, not updates.ts,
  because updates.ts imports `createLessonOn` from launch.ts and that would be a cycle).
- `main/features/updates.ts`: `createUpdates(ctx, deps)` (exec, spawn, fetch, clock, pid, paths, platform injected;
  the default export passes the real ones), phases `downloading` / `ready`, handles `updates:auto` /
  `updates:restart`, install on quit, the next-launch rules. It re-exports `onReleaseRead`, `updateReady`,
  `onUpdateChange`, `restartToUpdate`. Most of its diff is re-indentation (the setup body moved into
  `createUpdates`): `git diff -w` shows the real change. The check-only path is unchanged.
- `UpdateView` gains `auto {on, able, why?}`, `ready?`, `release?`.
- Renderer: `upd-ready` island card (`Card.tsx ReadyCard`, gating as `upd-card`), `HomeNotice.tsx` (drawn by
  `features/shell/Sidebar.tsx` at the sidebar's foot, above Settings: a feature folder, so no core request),
  `Settings.tsx UpdatesGroup` (About panel through `settings/rows.tsx` PanelRows, and the v4 General page), the
  menu bar item in `launch.ts`. The check-only steps' last line is now "Open miyagi." (no Open Anyway).
- Stage: `web.ts` `&upd=ready | downloading | auto-off` (auto on in the stage pretends to download for 1.5 s).

**Choices beyond the brief**
- Ready card body: "Takes a few seconds. Your lessons stay." (title + body = 12 words; "It takes..." made 13).
- The deep codesign of a staged app gets 60 s (a plain one 30 s). ditto gets 300 s. The dmg is mounted at a fresh
  `mkdtemp` folder in the system temp dir and removed after detach (rmdir only, never a recursive delete there). The
  dmg is deleted once the app is copied out.
- Allowed places are compared after resolving their folders, never the bundle itself: a miyagi.app that is a link to
  a copy elsewhere is not "in Applications".
- The helper also: refuses bad argv (exit 2, nothing touched); checks the installed bundle's CFBundleIdentifier
  before replacing it; gives up after 15 s if something keeps running from `<bundle>/Contents/` (the engine runs its
  python from there too); opens the old miyagi again when Restart was pressed and the swap could not happen; uses a
  copy (ditto) only when the staging and /Applications are on different volumes. It runs with PATH=SAFE_PATH and no
  other environment. Waits: SWAP_* env (tests only, main never passes them).
- Turning auto off aborts a download and deletes the stage; turning it on with an offer starts the download.
- A refused Restart (a lesson started in between) shows the title with "Not now. It installs when you quit." (12 words
  in all). Stage: `&upd=ready&restart=no`.
- Settings: Restart and Download are QuietButtons (Settings has no primary). A copy that can't update itself shows
  the toggle off and greyed, with the reason ("Needs miyagi in Applications.", "Can't replace miyagi in its folder.",
  "This copy of miyagi can't update itself.", "Only on a Mac for now."; offline-safe: "Updates are off for now.").

**Tests** (offline, `env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY node --import tsx --import ./test/setup.mjs --test
--test-force-exit <file>`)
- `test/autoInstall.test.ts`: 66 tests (rules matrix, spctl / codesign / plist parsing, download, the verify chain
  step by step, the state machine, the next launch, the menu bar, the card gating, words, brand grep).
- `test/swapScript.test.ts`: 13 tests, the real bash in a temp folder with fake codesign, pgrep, open, PlistBuddy,
  and logging mv / rm / ditto that refuse any path outside the temp folder.
- Whole suite (`npm test`, paid keys unset): 2078 tests, 2078 pass, 0 fail. `npm run typecheck` passes.

**Review round 1 (Nov 29)**
- The swap helper looked for a running miyagi only before its checks. The deep codesign takes seconds, so a miyagi
  opened again in that time could be moved aside and deleted while it ran. It now looks once more right before the
  move and keeps everything for the next quit (`swapScript.test.ts`: codesign makes pgrep busy; nothing moved).
- Offline-safe was read once at launch. A flag file made while miyagi runs (demo prep) did not stop the install on
  quit. Now read again at every check, download, Restart, quit and resumed stage; the view then looks as at launch
  (off, no card) and the stage stays on disk (`autoInstall.test.ts`: flag on after ready: no helper, Restart false;
  flag off again: it installs on the next quit).
- The refused-Restart line made the card 13 words; now 12 ("Not now. It installs when you quit."), and the words test
  checks the title with it.

**Follow-up hardening (Nov 29, from the review nits, reviewed again)**
- swap.sh is written beside itself and renamed over (`autoInstall.test.ts`: the inode changes, no temp file left).
- The helper ignores HUP/INT/TERM between its two moves (`swapScript.test.ts`: a SIGTERM during a slow move of the
  staged app; the swap still finishes and logs "installed"). Both tests fail with their fix taken out.
- A failing version is tried once more, then waits for the next launch.
- Whole suite on the stacked whats-new tip (this code included): 2118 pass. This lane's two files: 81 pass.

**Checked on the real notarized app (Nov 29, read-only, offline):** on /Applications/miyagi.app and the hourly DMG,
- `codesign -R=APP_DR` (app) and `-R=TEAM_DR` (dmg) pass, and Claude.app and VS Code fail both;
- `spctl --assess` prints `accepted` and `source=Notarized Developer ID` for the app (execute) and the dmg (open
  primary-signature);
- `plutil -convert json` reads the version.

**Not checked** (no Electron run, no real dmg mount, per the lane rules): a real hidden mount and copy (hdiutil,
ditto), Apple's online notarization check for the staged copy, the GitHub redirect to its asset host, App Management
(Core request 4), the R44 quit path (Core request 1), `open` relaunching the new version.

Shots: `app/agents/shots/auto-install-*.png` (ready card, ready card after a refused Restart, check-only offer and
steps, Settings downloading / auto off / ready / About, home notice; light and dark), from
`?size=1440x900&scenario=updates&upd=...` on port 5611, with `&restart=no` for the refused Restart,
`&window=library&page=settings` for Settings and `&window=library` for the home notice. The island card is black in
both themes (the notch), so its light and dark shots match.

# Ship miyagi for Mac

One download, `Miyagi-Mac.dmg` (about 126 MB, see `SIZE.md`): the app **with the engine inside it**. Open it, drag miyagi onto Applications. Nobody needs Terminal, git or Python.

**First open (no Apple Developer account yet, so the app is signed ad hoc):** open miyagi once, press Done, then go to System Settings › Privacy & Security and press **Open Anyway**.

What a new user sees the first time they open it:

1. The pill says **Setting up miyagi**. The app copies its engine source to `~/miyagi/engine` and starts it with the Python inside the app. This takes seconds and needs no network.
2. **Starting miyagi**, then **ask miyagi ⌥Space**. The engine runs as long as the app does. Quitting (⌥Q) stops it.
3. macOS asks for **Screen Recording for miyagi** (the app started the engine, so the prompt names miyagi, not Terminal).
4. Settings (the gear, typing "settings" in the launcher, or ⌘,): paste the **Anthropic** key. That's the only required key.

If an engine is already running on port 8787 (say you started one in Terminal), the app uses that one and never stops it. The one exception is the app's own engine from an earlier launch that didn't quit cleanly (force quit, crash): the app recognizes it and starts a fresh one (see "Which engine").

## Daily use on your own Mac

Use the real app, not `npm run dev` (in dev the Dock and ⌘Tab say "Electron"; the built app says miyagi everywhere: menu bar, Dock, ⌘Tab, Activity Monitor, About, the permission prompts, with the bonsai icon).

```bash
cd app
npm run install:local                  # ship build, then installs /Applications/miyagi.app
npm run install:local -- --dry-run     # see every step first; changes nothing
```

Then open miyagi from Spotlight (⌘Space, "miyagi") or Applications. After a code change, run `npm run install:local` again.

`scripts/install-local.sh` builds the dmg (`ship:mac`), copies miyagi.app out of it (exactly what users download), checks the signature, quits a running miyagi and a dev copy of this app (`npm run dev` Electron) with SIGTERM (Electron makes that a normal quit, so the app's engine stops; no AppleScript, so no "wants access to control miyagi" Automation prompt), then swaps the app into /Applications with two renames on one volume. The previous app goes to `~/miyagi/app-backups.noindex/` (the last 2 are kept; `.noindex` keeps them out of Spotlight). It strips quarantine (your own build) and registers the app with Launch Services so Spotlight and the Dock pick up the name and icon at once. It never touches `~/Applications`, VS Code or an engine you started.

Options: `--skip-build` (install the dmg already in `dist/`), `--open`, `--mode-only --engine dev|bundled` and `--cloud off` (next section), `--ship <ship:mac options>`.

**Permissions after a reinstall.** The app is signed ad hoc, so macOS treats every rebuild as a new app. A Screen Recording or Accessibility switch can look on and still belong to the old build. Fix: System Settings › Privacy & Security › Screen & System Audio Recording (macOS 15; "Screen Recording" on 14), select miyagi, press −, open miyagi again and allow it. Same under Accessibility. Or reset only miyagi's grants and let it ask again:

```bash
tccutil reset ScreenCapture dev.sandhacks.miyagi
tccutil reset Accessibility dev.sandhacks.miyagi
tccutil reset AppleEvents dev.sandhacks.miyagi
```

**Two miyagis in Spotlight?** A dev launcher in `~/Applications/miyagi.app` has the same name. Pick the one in /Applications, or rename the dev one.

## Which engine

| Mode | What the app does | Who it's for |
|---|---|---|
| **bundled** (default) | Starts the engine inside the app on 127.0.0.1:8787 (offline, its own Python), AI calls through the miyagi cloud (`features/cloud.ts`, anonymous install token). An engine already on :8787 that the app didn't start is used as is and left running. | Every user. Test this before you ship. |
| **dev** | Never starts or installs an engine. Only connects to `ENGINE_URL` (default `ws://localhost:8787`): your engine in Terminal, with the repo's `.env`. The pill waits while it restarts. | Michael's Mac while working on the engine. |

Switch it, for an app opened from Spotlight (no shell environment):

```bash
npm run install:local -- --mode-only --engine dev               # writes ~/Library/Application Support/miyagi/engine.json
npm run install:local -- --mode-only --engine dev --cloud off   # also no cloud token, so your engine uses .env keys
npm run install:local -- --mode-only --engine bundled           # back to what users get (removes engine.json)
```

`--mode-only` only writes or removes that file and prints the mode: no build, no dmg needed, miyagi isn't quit or reinstalled, and the backups in `~/miyagi/app-backups.noindex/` stay as they are. (`--skip-build --engine …` does the same; add `--reinstall` to also install the dmg in `dist/`.) Quit and reopen miyagi after switching. The file is `{"engine": "dev"}`, plus `"cloud": "off"` if asked. From Terminal, env wins over the file: `MIYAGI_ENGINE=dev|bundled`, `MIYAGI_CLOUD_URL=off`, and `ENGINE_URL` for an engine elsewhere (the built app's page policy only allows port 8787 on this Mac, so keep a local engine on 8787). Example: `open -a miyagi --env MIYAGI_ENGINE=dev`.

Why dev mode exists: in bundled mode, if miyagi opens while your engine is restarting (`update-engine.sh`), the app starts its own engine on 8787 and your restart then fails on a busy port. Dev mode never takes the port.

## Build (on your Mac)

You need Node 22, git, and the Xcode command line tools (for `codesign` and `ditto`).

```bash
git fetch origin && git checkout main && git pull
cd app && npm ci
npm run ship:mac                 # Apple silicon → app/dist/Miyagi-Mac.dmg
npm run ship:mac -- --zip        # also app/dist/Miyagi-Mac.zip (install.sh --app still downloads the zip)
npm run ship:mac -- --universal  # Apple silicon + Intel (bigger)
```

`ship:mac` does four things. It puts the engine in (`scripts/bundle-engine.mjs`), builds the app (`--dir`) and signs it ad hoc. Then it packs that signed app into the dmg: electron-builder's `dmg` target with the art in `build/dmg/` (layout in `agents/dmg-art.md`), recompressed to lzma (ULMO). Set `MIYAGI_DMG_FORMAT=ULFO` for lzfse. A zip is made only with `--zip`. The engine comes from `origin/integration/live` (set `MIYAGI_ENGINE_REF` to use another branch). `install.sh` comes from the same branch, or from `origin/claude/distribution` until PR #66 is merged. The last lines print which engine commit went in.

## Test before you publish (about 15 minutes)

Do this as a brand-new user: a test macOS user account, or move your engine aside first with `mv ~/miyagi/engine ~/miyagi/engine.bak`. Then make sure nothing is listening on 8787 (`lsof -nP -iTCP:8787 -sTCP:LISTEN`).

1. Open `Miyagi-Mac.dmg` and drag **miyagi** onto Applications. Open it, press Done, then go to System Settings › Privacy & Security and press **Open Anyway**.
2. Watch the pill: Setting up miyagi → Starting miyagi → ask miyagi. If it says **Engine didn't start**, clicking it opens `~/miyagi/engine/logs/engine.log`.
3. Grant Screen Recording when asked. If macOS wants a restart, quit with ⌥Q and reopen.
4. Settings: paste the Anthropic key and press Test. The dot turns white.
5. ⌥Space, build a lesson, do a step. Then ⌥Q, and `lsof -nP -iTCP:8787 -sTCP:LISTEN` shows nothing: the engine stopped with the app.
6. Start an engine in Terminal, then open the app: it uses yours, and quitting the app leaves yours running.

Also worth checking in the built app, since it has never run on our side:
- Settings → Appearance switching live, and Open at login
- the player in light mode, and a YouTube lesson actually playing (the built app now serves its UI from `http://127.0.0.1`; `file://` got YouTube error 153)
- ⌥Space → End lesson; links from cards and the drawer opening in your browser; the pill over a full-screen app

## Publish

```bash
npm run ship:mac -- --publish
```

This uploads `dist/Miyagi-Mac.dmg` to the **`mac`** release on `adrian-erlikhman/miyagi`. It needs `gh auth login` and write access there; otherwise send the dmg to Adrian, or set `MIYAGI_RELEASE_REPO`. miyagi.study's "Download for Mac" should link to `…/releases/download/mac/Miyagi-Mac.dmg`. Michael's `install.sh --app` still downloads `Miyagi-Mac.zip`, so add `--zip` (`npm run ship:mac -- --zip --publish`) to refresh that one too. It titles the release `miyagi <version>` with this build's version (next section), which is how the update card tells it is newer.

## Download mirror (downloads.miyagi.study)

GitHub's release servers stalled a tester's DMG download on Dec 16 (MIC-175). `--publish` also copies the DMG to a
mirror when `MIYAGI_MIRROR_BUCKET` is set (`scripts/mirror-mac.sh`; S3 or Cloudflare R2, see the script's header for
the env). It writes `mac/<version>/Miyagi-Mac.dmg` (immutable, what the updater tries) and, for stable,
`mac/Miyagi-Mac.dmg` (what the download page links), then reads both back and checks the SHA-256.

GitHub stays the source of truth. The updater tries the mirror only when the GitHub asset has a digest, keeps the file
only if it matches, and falls back to GitHub on any failure. The mirror is off in the app until the host is live
(`MIRROR_ON` in `renderer/src/features/updates/manifest.ts`, flipped in its own PR).

## Versions

Every build gets its own version, `<major>.<minor>.<N>`, from `scripts/build-version.sh` (`ship:mac` runs it first, before the build):
- `major.minor` comes from `package.json` (`0.1.1` gives `0.1`). Bump it there (`0.2.0`) and every later build sorts above every `0.1.N`.
- `N` is `git rev-list --count HEAD`, every commit in HEAD's history (3105 at main `a17b5d07`). main can't be force-pushed, so each new main holds the old one plus more commits, and N grows on every push, whichever side of a merge comes first. It is not the first-parent count: a pushed "merge origin/main into HEAD" retry puts the local side first, and `0d3d1f9e` (Nov 25) took that count from 422 to 420.
- `MIYAGI_BUILD_NUMBER=<1 to 6 digits>` replaces N, for a CI run with its own counter.
- It stops before the build on a shallow clone (`git fetch --unshallow`, or `fetch-depth: 0` in CI), outside a git checkout, or when N isn't above package.json's patch (the first stamped build must beat 0.1.1).

`ship:mac` stamps it with `-c.extraMetadata.version` on both electron-builder calls: the app's Info.plist, About and `app.getVersion()` say it, and so does the release title (`miyagi 0.1.3105`). `package.json` on disk stays as it is. After the build it checks that Info.plist and the package.json inside app.asar say the same, or it stops.

What this changes:
- Each hourly ship of main publishes `miyagi 0.1.<N>` and installs that same version on Michael's Mac, so that Mac is offered nothing.
- Apps still on 0.1.1 see "A new miyagi is ready." and its Download.
- `install:local` runs `ship:mac`, so a local build of main HEAD gets main's number. A branch build counts the branch's own commits too, so it can be ahead of main for a while (30 commits past main says 0.1.3135 while main's next build is 0.1.3106). That copy is offered nothing until main passes it, which main does once it merges that commit: main then holds all of it, plus the merge.
- Someone who said Not now to "Move to Applications" is asked once more after each new version (`main/features/location.ts`).
- `npm run dev` and `npm run dist:mac` still say package.json's 0.1.1. The engine's own `engine/VERSION` is unchanged.
- A tagged release (#249's `release.yml`) uses package.json's version as is, and also titles the `mac` release. A tag bumps major.minor in package.json (`0.2.0`, `0.3.0`), never only the patch, so the tag sorts above every hourly `0.1.N`. A patch tag (`v0.1.2`) would title `mac` "miyagi 0.1.2" after "miyagi 0.1.31xx", and nobody would be offered it.
- The bump alone does not keep the title from going backwards. #249 merges the bump first and tags after, and the tag push only makes a draft: a second run by hand publishes to `mac` once the dmg is tested (`RELEASING.md`). Every hourly ship from the bump merge on already says `0.2.N` (N about 3100), which is above `0.2.0`. Say the bump merges at 10:05: the 11:00 hourly ship titles `mac` "miyagi 0.2.3110" and installs it on Michael's Mac, and the 11:30 public run sets it back to "miyagi 0.2.0". Michael's Mac and anyone who updated in that window are not offered the notarized build. No version choice fixes this, only timing or the publish target. Adrian and Michael pick one: pause the hourly ship from the moment the bump merges until the tag's public run has published (even then the next hourly ship replaces it on `mac`), or stop the hourly ship publishing to `mac` once tagged releases start.

## Signed release (Developer ID + notarization)

Off by default: without `MIYAGI_DEVID`, `ship:mac` and `install:local` sign ad hoc (or with `MIYAGI_SIGN_ID`, as the auto-install loop does), exactly as before.

One-time setup on the Mac that ships:
1. In Xcode (Settings > Accounts > Manage Certificates > +) or developer.apple.com, create a **Developer ID Application** certificate. `security find-identity -v -p codesigning` should then list it.
2. Notary credentials, either one:
   - a keychain profile: `xcrun notarytool store-credentials miyagi-notary --apple-id <apple id> --team-id <TEAMID>` (it asks for an app-specific password from account.apple.com), or
   - an App Store Connect API key (Users and Access > Integrations > Team Keys, role Developer): the `AuthKey_XXXX.p8` file, its key id and the issuer id.

Then:

```bash
export MIYAGI_DEVID="Developer ID Application: <Name> (<TEAMID>)"
export MIYAGI_NOTARY_PROFILE=miyagi-notary
# or: export APPLE_API_KEY=~/keys/AuthKey_XXXX.p8 APPLE_API_KEY_ID=XXXX APPLE_API_ISSUER=<issuer uuid>
npm run ship:mac                 # add --zip / --publish as usual
```

What changes with `MIYAGI_DEVID` set (`scripts/sign-mac.sh`):
- Before the build, it checks the identity is in the keychain, and `--publish` refuses to run without notary credentials.
- Every Mach-O in the app is signed inside-out (the engine's Python `.so`/`.dylib`/`bin/python3.12`, `helpers/miyagi-listen`, Electron's dylibs, framework and helper apps, then the app) with `--options runtime --timestamp` and `build/entitlements.mac.plist`. That file says why each entitlement is there.
- The dmg is signed, submitted with `xcrun notarytool submit --wait`, stapled (the dmg and the app), then checked with `spctl` and `codesign --verify --deep --strict`. A rejection stops the build and prints `notarytool log`; nothing is uploaded.
- With an identity but no notary credentials it signs and warns: Gatekeeper still blocks that build on other Macs.

`node --import tsx --import ./test/setup.mjs --test test/signMac.test.ts` checks the signing order and the entitlements without a certificate.

## How it works (for debugging)

- `app/src/main/localEngine.ts` runs it, and the pill shows its state (`core/lesson` `localEngine`).
- It only runs in a built app on macOS. In dev, set `MIYAGI_AUTOSTART=1` to try it. `DEMO=1`, engine mode dev (`MIYAGI_ENGINE=dev` or `engine.json`), or an `ENGINE_URL` that points at another machine, turns it off.
- The app writes the pid of the engine it started to `~/miyagi/engine/run/app-engine.json`. If miyagi was force-quit, that engine keeps running and still expects the old launch's token, so the next launch would never connect. On launch, when :8787 is busy, the app checks that pid file: a live process is its own leftover only when its command line starts with this app's exact Python (`Resources/engine/python/bin/python3`) or launcher (`~/miyagi/engine/bin/miyagi-engine`, or an interpreter under `~/miyagi/engine` running the engine module), and it started within a few seconds of the time in the pid file. Then it stops it (SIGTERM, SIGKILL after 5 s) and starts a fresh one. Anything else on the port, a dev engine from a repo checkout included, is left alone. A normal quit removes the pid file. `engine.log` notes which one happened.
- About miyagi (tray / pill menu > About miyagi) shows the app version and the engine commit inside the app. The application menu has only Hide and Quit. The tray item is a Core request to the launch-ease lane (`features/launch.ts`, see `agents/real-app.md`); until it lands, the panel is set up (`main/identity.ts`) but has no menu entry.
- Engine files live in `~/miyagi/engine`: `src/`, `venv/`, `bin/miyagi-engine`, `logs/engine.log`. `MIYAGI_HOME` moves them.
- An app update carrying a newer engine reinstalls it on the next launch, but only if the app installed it (the `BUNDLED` marker). An engine someone installed with the one-liner is never touched. Built lessons in `src/demo/cache` are kept either way.
- To start over: quit, `rm -rf ~/miyagi/engine`, open again.

## Known gaps

- **Unsigned (ad hoc) by default:** every new build asks for Screen Recording again. A Developer ID build fixes that (see "Signed release"); it needs the certificate in the keychain first.
- **Size:** 126 MB to download, 457 MB installed. `SIZE.md` covers where it goes and what could still be cut.
- **Windows:** the installer has the app only. The engine needs macOS to read the screen.

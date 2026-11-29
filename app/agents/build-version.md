# build-version

**Status:** claimed (Nov 28, Michael's side) · **Branch:** `michael/app-build-version` · **Owner after review:** Adrian (releases)
**Do not merge before the Dec 1 interview:** it changes the version every hourly ship publishes and installs.

## Goal
Every published build gets its own, always increasing version, so the update check can tell a newer build from the one
you have. Today `app/package.json` says `0.1.1` forever and the hourly ship titles the `mac` release "miyagi 0.1.1"
every hour, so `isNewer(latest, app.getVersion())` (features/updates/manifest.ts) is never true and nobody is offered an
update.

## The scheme
`<major>.<minor>.<N>`
- `major.minor` from `app/package.json` `version` (today `0.1`).
- `N` = `git rev-list --count --first-parent HEAD` (469 at main a17b5d07). Every merge into main adds at least one
  first-parent commit and main can't be force-pushed (ruleset "trunk safety rails"), so N only grows on main.
- 3 or 4 digits: fits `SEMVER_RE` in manifest.ts (`\d{1,6}` per part). A date stamp (26112822) would not.
- Bumping `package.json` to `0.2.0` later still sorts above every `0.1.N`.
- `MIYAGI_BUILD_NUMBER=<1-6 digits>` overrides N (a CI run with its own counter).
- A shallow clone (`git rev-parse --is-shallow-repository` = true) or no git checkout, without the override, fails loudly:
  a shallow count is 1 and would go backwards.
- N must be greater than package.json's own patch, so the first stamped build beats the `0.1.1` testers have.

## Owns
- `app/scripts/build-version.sh` (new): prints the version, nothing else on stdout. `cd "$(dirname "$0")/.."` first.
- `app/scripts/ship-mac.sh`:
  - compute `VERSION` with build-version.sh at the top, before the 10 minute build, and print it;
  - pass `-c.extraMetadata.version="$VERSION"` to BOTH electron-builder calls (the `--dir` build and the `--prepackaged`
    dmg). electron-builder deep-assigns `config.extraMetadata` into the metadata AppInfo reads
    (node_modules/app-builder-lib/out/packager.js:284), so it becomes CFBundleShortVersionString (macPackager.js:426) and
    the packaged package.json (fileTransformer.js modifyMainPackageJson), which is what `app.getVersion()` returns;
  - after the .app is built, check its Info.plist CFBundleShortVersionString equals `$VERSION`, else exit 1 (and the
    asar's package.json too if `@electron/asar` resolves from node_modules);
  - `--publish`: title "miyagi $VERSION" and `release-notes.sh "$VERSION" "$BUILD"` (not package.json's version).
- `app/test/buildVersion.test.ts` (new), `app/SHIP.md` (a short "Versions" section), `app/agents/updates.md` (Core
  request 2 done), this brief.

## Not touched
- `app/package.json` (core, and test/shipRelease.test.ts pins 0.1.1), `electron-builder.yml`.
- `app/scripts/release-notes.sh` and its test: Adrian's #348 (MIC-94) is rewriting the notes.
- `~/miyagi/tools/hourly-ship.sh` (outside the repo, running).
- #249 / MIC-100 (Adrian's GitHub Actions pipeline): not duplicated. Its workflow should check out with
  `fetch-depth: 0` (or set `MIYAGI_BUILD_NUMBER`) and build through ship-mac.sh, which now stamps the version.

## Effects to write down (PR body, SHIP.md)
- hourly-ship.sh builds from a full worktree of origin/main and runs `npm run ship:mac -- --publish`, so after this
  merges every hourly publish is "miyagi 0.1.<N>" and the app it installs on Michael's Mac is the same version (no offer).
- Apps already on 0.1.1 see the check-only card ("A new miyagi is ready.") and its Download.
- install:local runs ship-mac.sh, so local builds get the same scheme (a build of main HEAD gets main's number).
- The engine's own `engine/VERSION` is unchanged.

## Acceptance
1. build-version.sh: right N on a temp repo with linear commits and a merge (first parent only); base from package.json;
   override works; bad override (letters, 7 digits, 0, empty) fails; shallow clone fails; N <= patch fails; stdout is
   only the version.
2. ship-mac.sh: `bash -n` passes; both electron-builder calls carry the version; the plist check exists; publish uses
   `$VERSION`; version computed before the build starts.
3. A release titled "miyagi 0.1.469" (readRelease) is newer than 0.1.1 and not newer than itself.
4. `npm run typecheck` and `npm test` pass offline. Nothing built, published or installed.

## Core requests
None. (Adrian: the release pipeline in #249 should call ship-mac.sh or build-version.sh, with full history.)

# build-version

**Status:** fix round 1 done (Nov 28, docs only: the #249 notes), not pushed, waiting for review · **Branch:** `michael/app-build-version` · **Owner after review:** Adrian (releases)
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
- #249 / MIC-100 (Adrian's GitHub Actions pipeline, read at origin/adrian/release-pipeline e159d426): not duplicated,
  and it should not call build-version.sh. What it does:
  - builds with its own `scripts/release-mac.sh` (not ship-mac.sh), and its build job already checks out with
    `fetch-depth: 0`;
  - its `plan` step needs the tag to equal app/package.json's version (v0.2.0 = 0.2.0), and release-mac.sh stamps
    package.json's version. A stamped version is never package.json's (N must be above the patch), so build-version.sh
    there would always fail the tag check;
  - its last step (publish-github-public, not a draft or a beta) sets the rolling `mac` release title to
    `miyagi <package.json version>`, the same title the hourly ship writes.
  - So once both land, a tagged release bumps major.minor in package.json (0.2.0, 0.3.0), never only the patch. Then
    the tag sorts above every hourly 0.1.N, and the hourly 0.2.N builds after it sort above the tag. A patch tag
    (v0.1.2) would title `mac` "miyagi 0.1.2" after hourly "miyagi 0.1.47x": the title goes backwards, nobody on an
    hourly build is offered the notarized build, and the next hourly ship replaces it. Even with the bump, the next
    hourly ship replaces the tagged build on `mac` (with a higher version). The other way out is that the hourly ship
    stops publishing to `mac` once tagged releases start. Adrian and Michael pick one.
  - It also edits ship-mac.sh, SHIP.md and agents/updates.md. Its ship-mac.sh publish block re-adds
    `VERSION="$(node -p "require('./package.json').version")"`, and its SHIP.md says to bump package.json for every
    build you publish. Whoever merges second drops that line and keeps build-version.sh's `$VERSION` (and the Versions
    section). test/buildVersion.test.ts ("VERSION comes from build-version.sh once": 'VERSION is set in one place',
    'not package.json version') fails if it stays.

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
None in core files. For Adrian and Michael, about #249 (see Not touched):
- Tagged releases bump major.minor in package.json (0.2.0, 0.3.0), never only the patch, so the `mac` title never goes
  backwards. Or the hourly ship stops publishing to `mac` once tagged releases start. Pick one.
- #249 keeps release-mac.sh and package.json's version (its tag check needs it). Whoever merges second drops #249's
  `VERSION="$(node -p ...)"` line in ship-mac.sh's publish block and keeps build-version.sh's `$VERSION`.

## Notes (first pass, Nov 28)
- `app/scripts/build-version.sh`: prints `<major>.<minor>.<N>` and a newline, nothing else on stdout and nothing on
  stderr when it works. Every failure is one `[version] ...` line on stderr and exit 1. Plain bash 3.2 (macOS `/bin/bash`)
  plus `node` (to read package.json) and `git`. Parts are `0` or 1 to 6 digits with no leading 0, so the result is valid
  semver and fits `SEMVER_RE`. `MIYAGI_BUILD_NUMBER` set to an empty string counts as set, so it fails.
  On this branch it prints `0.1.470` (469 at a17b5d07, plus the claim commit).
- `app/scripts/ship-mac.sh`: `VERSION` comes from build-version.sh right after the options, before the Developer ID
  check and the engine bundle, and is printed (`[ship] version 0.1.N`). Both electron-builder calls pass
  `-c.extraMetadata.version="$VERSION"`. After the `--dir` build it reads `CFBundleShortVersionString` with PlistBuddy
  and, when `@electron/asar` resolves (it does: 3.4.1 in the shared node_modules), the package.json inside app.asar;
  either one off stops the ship. The publish step no longer reads package.json; the `release-notes.sh` and
  `gh release edit` lines are unchanged (test/shipRelease.test.ts pins them). The comment cites
  app-builder-lib 26.18 `packager.js:284`, `macPackager.js:426-427` and `fileTransformer.js modifyMainPackageJson`.
- How the flag was checked without a build: electron-builder's own CLI parser (`configureBuildCommand` +
  `normalizeOptions`, parse only) turns both command lines into `config: {extraMetadata: {version: "0.1.469"}}` (a
  string), and `getConfig` deep-assigns that over electron-builder.yml (still loaded). The asar read was tried on a
  throwaway asar made with `@electron/asar` in the scratchpad. CFBundleVersion follows too (AppInfo.buildVersion falls
  back to the version), with `.<BUILD_NUMBER>` added if a CI sets `BUILD_NUMBER`.
- `app/test/buildVersion.test.ts` (20 tests): temp repos under `os.tmpdir()`, git isolated (clean env with HOME = temp,
  `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, a ceiling dir, no `GIT_*` from the caller, `-c user.*`,
  no signing, no hooks). Linear and merge counts, the override, 14 bad overrides, shallow clone (`--depth 1 file://`),
  no git, N not above the patch, bad package.json versions, the parser round trip, readRelease/isNewer on
  "miyagi 0.1.469", and ship-mac.sh as text plus `bash -n`. A mutation run (count without `--first-parent`, shallow
  guard off) fails 3 of them, so the checks can fail.
- Checks (keys unset, offline): `npm run typecheck` passes; `test/buildVersion.test.ts` 20/20; `npm test` 2019 pass,
  0 fail.
- Not run on purpose: ship-mac.sh, electron-builder, the DMG, the app, any publish. The first real hourly ship after this
  merges is the end-to-end check: its log should show `[ship] version 0.1.N` and `version 0.1.N in Info.plist and
  app.asar`, and the release title `miyagi 0.1.N`.
- Open points for review:
  - A branch build counts the branch's own commits, so `install:local` from a lane branch can say a higher N than
    main's next build (written in SHIP.md). Counting from the merge base with origin/main would fix it but needs
    fresh refs; left as is.
  - "Move to Applications" asks again once per new version for someone who said Not now (location.ts keys the Not now
    to the version). Fine for hourly testers on Michael's Mac (miyagi is in /Applications there), noted in SHIP.md.
  - `npm run dist:mac` (package.json, core) still builds 0.1.1; it is never published.

## Notes (fix round 1, Nov 28)
- The review was right about #249: the old "Not touched" bullet and Core requests note said it should build through
  ship-mac.sh or call build-version.sh. Checked offline against the local ref origin/adrian/release-pipeline
  (e159d426, Nov 25; not fetched, so a newer push to #249 isn't seen): release.yml `plan` lines 88-93 (tag must be
  v<package.json version>), build job line 164 (`fetch-depth: 0`) and line 238 (`bash scripts/release-mac.sh`),
  release-mac.sh line 42 (package.json version), publish-github-public lines 383-406 (`gh release edit mac --title`
  from TITLE.txt, which release-notes.mjs `title()` makes `miyagi <version>`), and its ship-mac.sh publish block
  (`VERSION="$(node -p ...)"`, `gh release edit mac --title`).
- Rewrote "Not touched" (#249 bullet) and Core requests with those facts and the rule (tags bump major.minor, or the
  hourly ship stops publishing to `mac`). Added the same rule as the last bullet of SHIP.md's "What this changes".
- No code changed, so no new tests. Checks: see the final report of this round.

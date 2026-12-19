#!/usr/bin/env bash
# Build the one-download Mac app (the app + the engine inside it) as a one-click disk image, Miyagi-Mac.dmg:
# open it, drag miyagi onto Applications. Run on a Mac, from app/:
#
#   npm run ship:mac                    # build + ad-hoc sign + dmg  → app/dist/Miyagi-Mac.dmg
#   npm run ship:mac -- --zip           # also app/dist/Miyagi-Mac.zip (what install.sh --app still downloads)
#   npm run ship:mac -- --universal     # Apple silicon + Intel (bigger download)
#   npm run ship:mac -- --publish       # also upload to the "mac" release (needs `gh auth login` + write access),
#                                       # then title it "miyagi <version>" and rewrite its notes (scripts/release-notes.sh)
#   npm run ship:mac -- --publish --channel beta   # upload to the "mac-beta" release instead (testers get it first)
#
# Channels (docs/WORKFLOW.md, "Release channels"): stable (the default) is the "mac" release, the public download and
# the release the app's update check reads. beta is the "mac-beta" release: a second rolling release with the same
# asset names, which Adrian and the testers download first. A beta build reaches stable by promotion (the same saved
# DMG, never a rebuild), not by this script. --channel without --publish changes nothing.
#
# Every build gets its own version, <major>.<minor>.<N> from scripts/build-version.sh (major.minor from package.json,
# N = the number of commits in HEAD's history; SHIP.md, "Versions"). It is stamped into the app, so the update check
# can tell it apart.
#
# Signed release (SHIP.md, "Signed release"): set MIYAGI_DEVID="Developer ID Application: Name (TEAMID)" to sign with
# the hardened runtime (scripts/sign-mac.sh), plus MIYAGI_NOTARY_PROFILE (or APPLE_API_KEY, APPLE_API_KEY_ID,
# APPLE_API_ISSUER) to notarize and staple. Without MIYAGI_DEVID nothing changes: ad hoc, or MIYAGI_SIGN_ID.
#
# Mirror: with MIYAGI_MIRROR_BUCKET set, --publish also copies the DMG to downloads.miyagi.study (scripts/mirror-mac.sh).
#
# Env: MIYAGI_ENGINE_REF (default HEAD, this commit), MIYAGI_RELEASE_REPO (default adrian-erlikhman/miyagi),
#      MIYAGI_DMG_FORMAT (default ULMO = lzma, macOS 10.15+; ULFO = lzfse, the format electron-builder writes),
#      MIYAGI_BUILD_NUMBER (1 to 6 digits: replaces N, for a CI run with its own counter or a checkout without history).
# See app/SHIP.md for the whole flow and how to test it before you publish, app/SIZE.md for what makes it this big.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$(uname)" = "Darwin" ] || { echo "[ship] run this on a Mac (it signs and packs with codesign / hdiutil)"; exit 1; }

ARCH="--arm64"; PUBLISH=0; ZIP=0; CHANNEL=stable
while [ $# -gt 0 ]; do
  case "$1" in
    --universal) ARCH="--universal" ;;
    --x64) ARCH="--x64" ;;
    --zip) ZIP=1 ;;
    --publish) PUBLISH=1 ;;
    --channel) [ $# -ge 2 ] || { echo "[ship] --channel needs stable or beta"; exit 1; }; CHANNEL="$2"; shift ;;
    --channel=*) CHANNEL="${1#--channel=}" ;;
    *) echo "[ship] unknown option: $1"; exit 1 ;;
  esac
  shift
done
case "$CHANNEL" in
  stable) TAG=mac ;;
  beta) TAG=mac-beta ;;
  *) echo "[ship] --channel $CHANNEL: use stable or beta"; exit 1 ;;
esac
REPO="${MIYAGI_RELEASE_REPO:-adrian-erlikhman/miyagi}"
# The release must exist before a ten-minute build, not after it. This script never creates one: a new public release
# is Michael's call (once, by hand: gh release create mac-beta --prerelease --title "miyagi beta" --notes "Beta builds").
if [ "$PUBLISH" = 1 ] && ! gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "[ship] --publish: can't read the \"$TAG\" release on $REPO (not made yet, or gh auth login / write access missing)"
  exit 1
fi
FORMAT="${MIYAGI_DMG_FORMAT:-ULMO}"
case "$FORMAT" in ULMO|ULFO|UDZO) ;; *) echo "[ship] MIYAGI_DMG_FORMAT=$FORMAT: use ULMO, ULFO or UDZO"; exit 1 ;; esac
DMG=dist/Miyagi-Mac.dmg

# This build's version, worked out now and not after a ten-minute build: build-version.sh fails on a shallow clone (its
# count would go backwards) and when N isn't above package.json's patch. It prints the version only.
VERSION="$(bash scripts/build-version.sh)" || { echo "[ship] no version for this build (see the [version] line above)"; exit 1; }
echo "[ship] version $VERSION"

# Developer ID: check the identity and notary credentials now, not after a ten-minute build.
DEVID="${MIYAGI_DEVID:-}"; NOTARIZE=0
if [ -n "$DEVID" ]; then
  [ -z "${MIYAGI_SIGN_ID:-}" ] || echo "[ship] MIYAGI_DEVID is set, so MIYAGI_SIGN_ID ($MIYAGI_SIGN_ID) is ignored"
  grep -qF "\"$DEVID\"" <<<"$(security find-identity -v -p codesigning)" \
    || { echo "[ship] MIYAGI_DEVID=\"$DEVID\" isn't a valid signing identity here (security find-identity -v -p codesigning)"; exit 1; }
  if bash scripts/sign-mac.sh has-notary; then NOTARIZE=1; fi
  if [ "$PUBLISH" = 1 ] && [ "$NOTARIZE" = 0 ]; then
    echo "[ship] --publish with MIYAGI_DEVID needs notary credentials (MIYAGI_NOTARY_PROFILE, or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER)"
    exit 1
  fi
fi

echo "[ship] 1/5 engine → build/engine"
node scripts/bundle-engine.mjs

echo "[ship] 1b/5 push-to-talk helper → build/helpers/miyagi-listen (signed here, before electron-builder seals the app)"
bash native/listen/build.sh

echo "[ship] 2/5 app"
# A stale .app from another arch would be picked up below.
rm -rf dist/mac dist/mac-* dist/Miyagi-Mac.*
npx electron-vite build
# -c.extraMetadata.version stamps $VERSION into this build and leaves package.json on disk alone. electron-builder
# (node_modules/app-builder-lib/out, 26.18) deep-assigns config.extraMetadata into the metadata AppInfo reads
# (packager.js:284), so the version lands in CFBundleShortVersionString and CFBundleVersion (macPackager.js:426-427)
# and in the packaged package.json inside app.asar (fileTransformer.js modifyMainPackageJson), which is what
# app.getVersion() returns. Checked below, so a future electron-builder that drops it fails here, not on a tester's Mac.
npx electron-builder --mac --dir "$ARCH" --publish never -c.extraMetadata.version="$VERSION"

APP="$(find dist -maxdepth 2 -name '*.app' -type d | head -1)"
[ -n "$APP" ] || { echo "[ship] no .app in dist/"; exit 1; }
[ -x "$APP/Contents/Resources/helpers/miyagi-listen" ] || { echo "[ship] miyagi-listen isn't inside $APP (extraResources helpers?)"; exit 1; }
[ -f "$APP/Contents/Resources/engine/install.sh" ] || { echo "[ship] the engine isn't inside $APP (extraResources?)"; exit 1; }
# The version the update check compares (app.getVersion()) must be the one this build publishes.
SHOWN="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
[ "$SHOWN" = "$VERSION" ] || { echo "[ship] $APP says version $SHOWN in Info.plist, expected $VERSION (extraMetadata.version)"; exit 1; }
if node -e 'require.resolve("@electron/asar")' >/dev/null 2>&1; then
  PACKED="$(node -e 'const asar = require("@electron/asar"); process.stdout.write(String(JSON.parse(asar.extractFile(process.argv[1], "package.json").toString("utf8")).version))' "$APP/Contents/Resources/app.asar")" \
    || { echo "[ship] couldn't read package.json inside $APP/Contents/Resources/app.asar"; exit 1; }
  [ "$PACKED" = "$VERSION" ] || { echo "[ship] app.asar's package.json says $PACKED, expected $VERSION (extraMetadata.version)"; exit 1; }
  echo "[ship] version $VERSION in Info.plist and app.asar"
else
  echo "[ship] version $VERSION in Info.plist (@electron/asar isn't in node_modules, so app.asar's package.json wasn't read)"
fi

if [ -n "$DEVID" ]; then
  echo "[ship] 3/5 Developer ID sign $APP ($DEVID, notarize: $([ "$NOTARIZE" = 1 ] && echo yes || echo 'no, no notary credentials'))"
else
  echo "[ship] 3/5 ad-hoc sign $APP"
fi
# electron-builder renames the helper apps ("miyagi Helper (Renderer)") but leaves CFBundleName "Electron Helper …",
# which crash reports and some process lists show. Match it to the display name before signing, so nothing says Electron.
for helper in "$APP"/Contents/Frameworks/*Helper*.app; do
  plist="$helper/Contents/Info.plist"
  [ -f "$plist" ] || continue
  shown="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleDisplayName' "$plist" 2>/dev/null || basename "$helper" .app)"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName $shown" "$plist"
done
# Before the dmg: the image carries the signed app.
# MIYAGI_SIGN_ID: a local signing identity (e.g. "miyagi Local Dev", a self-signed cert in the login keychain) so every
# local build keeps the same signature and the keychain's "Always Allow" for safeStorage sticks. Unset: ad hoc, as before.
# MIYAGI_DEVID (a Developer ID) wins over both: scripts/sign-mac.sh signs every Mach-O inside-out with the hardened
# runtime and build/entitlements.mac.plist (no --deep, which can't pass per-file options).
if [ -n "$DEVID" ]; then
  bash scripts/sign-mac.sh app "$APP"
else
  SIGN_ID="${MIYAGI_SIGN_ID:--}"
  codesign --force --deep -s "$SIGN_ID" "$APP"
  codesign --verify --deep --strict "$APP"
fi

echo "[ship] 4/5 dmg ($FORMAT)"
# electron-builder lays the image out (art, icon positions, Applications link: electron-builder.yml `dmg`) as ULFO,
# the strongest format it accepts. hdiutil then recompresses the same image, layout included, to lzma.
# The same version as the app inside, for anything this step names by version.
npx electron-builder --mac dmg "$ARCH" --prepackaged "$APP" --publish never -c.extraMetadata.version="$VERSION"
[ -f "$DMG" ] || { echo "[ship] electron-builder made no $DMG"; exit 1; }
if [ "$FORMAT" != ULFO ]; then
  hdiutil convert "$DMG" -format "$FORMAT" -o "$DMG.$FORMAT.dmg" -quiet
  mv -f "$DMG.$FORMAT.dmg" "$DMG"
fi
hdiutil verify "$DMG" -quiet
if [ -n "$DEVID" ]; then
  # Sign the final (recompressed) image, then notarize it: the ticket covers the dmg and the app inside it.
  bash scripts/sign-mac.sh dmg "$DMG"
  if [ "$NOTARIZE" = 1 ]; then
    bash scripts/sign-mac.sh notarize "$DMG" "$APP"
  else
    echo "[ship] WARNING: signed with $DEVID but NOT notarized (no MIYAGI_NOTARY_PROFILE or APPLE_API_KEY*)."
    echo "[ship]          Gatekeeper will still block it on other Macs. See SHIP.md, 'Signed release'."
  fi
fi
ls -lh "$DMG"

if [ "$ZIP" = 1 ]; then
  echo "[ship] 5/5 zip"
  ditto -c -k --keepParent "$APP" dist/Miyagi-Mac.zip
  ls -lh dist/Miyagi-Mac.zip
else
  echo "[ship] 5/5 zip skipped (--zip makes dist/Miyagi-Mac.zip too)"
fi
echo "[ship] miyagi $VERSION, app on disk: $(du -sh "$APP" | cut -f1), engine inside: $(cat "$APP/Contents/Resources/engine/VERSION")"

if [ "$PUBLISH" = 1 ]; then
  # The update card (features/updates/manifest.ts readRelease) finds the version in the title, so every publish
  # titles the release "miyagi <version>" ($VERSION from build-version.sh, the one stamped into the app above) and
  # rewrites the notes for this build. $TAG is "mac" (stable) or "mac-beta" (--channel beta); the beta release reads the
  # same way, so the app's update check could follow it later without a new format.
  BUILD="$(git rev-parse --short=8 HEAD)"
  NOTES="$(mktemp -t miyagi-notes)"
  trap 'rm -f "$NOTES"' EXIT
  bash scripts/release-notes.sh "$VERSION" "$BUILD" > "$NOTES"
  echo "[ship] uploading to $REPO release '$TAG' ($CHANNEL: miyagi $VERSION, build $BUILD)"
  gh release upload "$TAG" "$DMG" --clobber --repo "$REPO"
  if [ -f dist/Miyagi-Mac.zip ]; then
    gh release upload "$TAG" dist/Miyagi-Mac.zip --clobber --repo "$REPO"
  else
    echo "[ship] note: no zip uploaded, so install.sh --app (it downloads Miyagi-Mac.zip) keeps the old build. Add --zip to refresh it."
  fi
  gh release edit "$TAG" --title "miyagi $VERSION" --notes-file "$NOTES" --repo "$REPO"
  # The download mirror (scripts/mirror-mac.sh): skipped unless MIYAGI_MIRROR_BUCKET is set. GitHub is already done, so
  # a mirror failure leaves the release as it is (the updater falls back to GitHub) and is only reported.
  bash scripts/mirror-mac.sh "$DMG" "$VERSION" "$CHANNEL" || echo "[ship] warning: the mirror copy failed; GitHub has the build"
fi
echo "[ship] done. Test it (SHIP.md, 'Test before you publish') before anyone downloads it."

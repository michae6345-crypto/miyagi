#!/usr/bin/env bash
# Put a saved Mac build back on the public download (Miyagi-Mac.dmg on the "mac" release).
#
#   tools/rollback-mac.sh 0.1.3226              # dry run: checks the saved DMG and prints what it would do
#   tools/rollback-mac.sh 0.1.3226 --yes        # does it
#   tools/rollback-mac.sh 0.1.3226-11398950     # when two saved DMGs share a version
#
# This changes what every new user downloads, so it uploads only with --yes.
# Saved DMGs: ~/miyagi/app-backups.noindex/dmg/Miyagi-Mac-<version>-<sha8>.dmg (MIYAGI_DMG_BACKUPS to change).
# Release: the "mac" release on adrian-erlikhman/miyagi (MIYAGI_RELEASE_REPO, the same variable as app/scripts/ship-mac.sh).
#
# Checks, every one must pass before an upload:
#   hdiutil verify         the image's checksums are intact
#   codesign --verify      the DMG's Developer ID signature is valid
#   spctl -t open          Gatekeeper accepts the DMG (--context context:primary-signature is the check for a disk image)
#   stapler validate       the notarization ticket is stapled to the DMG
#   the app inside         mounted read-only and hidden (-nobrowse): its version is <version> and Gatekeeper accepts it
#
# What --yes does:
#   1. gh release upload mac <the DMG, as Miyagi-Mac.dmg> --clobber (and the download mirror, when MIYAGI_MIRROR_BUCKET is set)
#   2. gh release edit mac --title "miyagi <version>". The update card reads the version from the title, and the
#      auto-installer refuses a DMG whose app isn't that version, so the title has to match the DMG.
#   3. reads the release back and checks the asset's sha256.
# Not touched: the release notes, and Miyagi-Mac.zip if the release has one. Installed copies newer than <version> are
# not downgraded (the update check only offers newer versions): they need the next fixed build.
set -euo pipefail

REPO="${MIYAGI_RELEASE_REPO:-adrian-erlikhman/miyagi}"
TAG=mac
ASSET=Miyagi-Mac.dmg
BACKUPS="${MIYAGI_DMG_BACKUPS:-$HOME/miyagi/app-backups.noindex/dmg}"
LOG="$HOME/miyagi/state/rollback.log"

say() { echo "[rollback] $*"; }
die() { echo "[rollback] $*" >&2; exit 1; }
usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

WANT=""; YES=0
for a in "$@"; do
  case "$a" in
    --yes) YES=1 ;;
    -h|--help) usage 0 ;;
    -*) echo "[rollback] unknown option: $a" >&2; usage 1 ;;
    *) [ -z "$WANT" ] || usage 1; WANT="$a" ;;
  esac
done
[[ "$WANT" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9a-f]{4,40})?$ ]] || usage 1
[ "$(uname)" = Darwin ] || die "run this on a Mac (hdiutil, codesign, spctl)"
VERSION="${WANT%%-*}"

saved() { ls -1 "$BACKUPS"/Miyagi-Mac-*.dmg 2>/dev/null | sed 's|.*/Miyagi-Mac-||; s|\.dmg$||' | paste -sd ' ' -; }
shopt -s nullglob
if [ "$WANT" != "$VERSION" ]; then
  MATCHES=()
  [ -f "$BACKUPS/Miyagi-Mac-$WANT.dmg" ] && MATCHES=("$BACKUPS/Miyagi-Mac-$WANT.dmg")
else
  MATCHES=("$BACKUPS/Miyagi-Mac-$VERSION-"*.dmg)
fi
shopt -u nullglob
[ "${#MATCHES[@]}" -gt 0 ] || die "no saved DMG for $WANT in $BACKUPS. Saved: $(saved || true)"
[ "${#MATCHES[@]}" -eq 1 ] || die "several saved DMGs for $VERSION: $(printf '%s\n' "${MATCHES[@]}" | sed 's|.*/Miyagi-Mac-||; s|\.dmg$||' | paste -sd ' ' -). Pass <version>-<sha> to pick one."
DMG="${MATCHES[0]}"
BUILD="$(basename "$DMG" .dmg)"; BUILD="${BUILD#Miyagi-Mac-"$VERSION"}"; BUILD="${BUILD#-}"
SHA256="$(shasum -a 256 "$DMG" | cut -d' ' -f1)"
SIZE="$(stat -f %z "$DMG")"
mb() { echo "$(( $1 / 1048576 )) MB"; }

TMP="$(mktemp -d -t rollback-mac)"
MNT="$TMP/mnt"
cleanup() {
  [ -d "$MNT" ] && { hdiutil detach -quiet "$MNT" 2>/dev/null || hdiutil detach -quiet -force "$MNT" 2>/dev/null || true; }
  rm -rf "$TMP"
}
trap cleanup EXIT

say "saved DMG: $DMG"
say "           $(mb "$SIZE"), sha256 $SHA256"

# The ship/<version> tag, when there is one: the commit this build came from.
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TAG_SHA="$(git -C "$REPO_DIR" rev-parse -q --verify "refs/tags/ship/$VERSION^{commit}" 2>/dev/null || true)"
[ -n "$TAG_SHA" ] || TAG_SHA="$(git -C "$REPO_DIR" ls-remote --tags origin "refs/tags/ship/$VERSION^{}" 2>/dev/null | cut -f1 || true)"
if [ -z "$TAG_SHA" ]; then
  say "build:     $VERSION${BUILD:+ from $BUILD}; no ship/$VERSION tag found"
elif [ -n "$BUILD" ] && [ "${TAG_SHA#"$BUILD"}" = "$TAG_SHA" ]; then
  say "build:     $VERSION; WARNING: the file says commit $BUILD, tag ship/$VERSION points at ${TAG_SHA:0:8}"
else
  say "build:     $VERSION from ${TAG_SHA:0:8} (tag ship/$VERSION)"
fi

# --- checks -----------------------------------------------------------------------------------------------------------
FAILED=0
check() { # check <label> <command...>: prints ok (with the line that says why) or FAILED (with the output's tail)
  local label="$1" out why; shift
  if out="$("$@" 2>&1)"; then
    why="$(printf '%s\n' "$out" | grep -m1 'source=' || printf '%s\n' "$out" | grep -m1 -E 'accepted|worked|valid on disk' || true)"
    printf '  %-20s ok%s\n' "$label" "${why:+ (${why##*: })}"
  else
    FAILED=1
    printf '  %-20s FAILED\n' "$label"
    printf '%s\n' "$out" | tail -5 | sed 's/^/      /'
  fi
}
say "checks:"
check "hdiutil verify" hdiutil verify "$DMG"
check "codesign --verify" codesign --verify --strict -vv "$DMG"
check "spctl (open, dmg)" spctl -a -t open --context context:primary-signature -vv "$DMG"
check "stapler validate" xcrun stapler validate "$DMG"
mkdir -p "$MNT"
if hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$MNT" "$DMG" 2>"$TMP/attach.log"; then
  APP="$(find "$MNT" -maxdepth 1 -name '*.app' -type d | head -1)"
  if [ -z "$APP" ]; then
    FAILED=1; printf '  %-20s FAILED (no .app inside)\n' "app inside"
  else
    SHOWN="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist" 2>/dev/null || echo '?')"
    if [ "$SHOWN" = "$VERSION" ]; then printf '  %-20s ok (%s says %s)\n' "app version" "$(basename "$APP")" "$SHOWN"
    else FAILED=1; printf '  %-20s FAILED (%s says %s, expected %s)\n' "app version" "$(basename "$APP")" "$SHOWN" "$VERSION"; fi
    check "spctl (app)" spctl -a -t exec -vv "$APP"
  fi
  hdiutil detach -quiet "$MNT" 2>/dev/null || hdiutil detach -quiet -force "$MNT" 2>/dev/null || true
  rmdir "$MNT" 2>/dev/null || true
else
  FAILED=1; printf '  %-20s FAILED\n' "mount (read-only)"; tail -3 "$TMP/attach.log" | sed 's/^/      /'
fi

# --- what is live now ---------------------------------------------------------------------------------------------------
LIVE="$(gh release view "$TAG" --repo "$REPO" --json name,assets \
          -q '"\(.name)\t" + ([.assets[] | select(.name == "'"$ASSET"'") | "\(.size)\t\(.digest)\t\(.updatedAt)"] | first // "\t\t")' 2>/dev/null || true)"
if [ -z "$LIVE" ]; then
  say "live now:  couldn't read the \"$TAG\" release on $REPO (gh auth? network?)"
  [ "$YES" = 1 ] && die "not uploading without seeing the release first"
else
  LIVE_TITLE="$(printf '%s' "$LIVE" | cut -f1)"; LIVE_SIZE="$(printf '%s' "$LIVE" | cut -f2)"
  LIVE_DIGEST="$(printf '%s' "$LIVE" | cut -f3)"; LIVE_AT="$(printf '%s' "$LIVE" | cut -f4)"
  say "live now:  $REPO release \"$TAG\", title \"$LIVE_TITLE\""
  if [ -n "$LIVE_SIZE" ]; then
    say "           $ASSET $(mb "$LIVE_SIZE"), ${LIVE_DIGEST:-no digest}, uploaded $LIVE_AT"
  else
    say "           no $ASSET on the release"
  fi
  LIVE_VERSION="$(printf '%s' "$LIVE_TITLE" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
  if [ "$LIVE_DIGEST" = "sha256:$SHA256" ]; then
    say "note:      the release already serves this exact file"
  elif [ -n "$LIVE_VERSION" ] && ! ls "$BACKUPS"/Miyagi-Mac-"$LIVE_VERSION"-*.dmg >/dev/null 2>&1; then
    say "note:      the live build ($LIVE_VERSION) has no saved DMG in $BACKUPS: going back to it later means rebuilding it"
  fi
fi

echo
say "plan:"
echo "  1. gh release upload $TAG $ASSET --clobber --repo $REPO   ($ASSET = $(basename "$DMG"))"
echo "  2. gh release edit $TAG --title \"miyagi $VERSION\" --repo $REPO"
echo "  3. read the release back and check the asset's sha256 is $SHA256"
echo "  Every new download gets miyagi $VERSION. Installed copies newer than $VERSION are not downgraded."
echo "  --clobber deletes the old asset first: if the upload fails, run this again before anyone downloads."

if [ "$FAILED" = 1 ]; then die "a check failed: not uploading this DMG"; fi
if [ "$YES" != 1 ]; then
  echo
  say "dry run: nothing uploaded. Run again with --yes to do it."
  exit 0
fi

# --- upload ---------------------------------------------------------------------------------------------------------------
echo
cp -c "$DMG" "$TMP/$ASSET" 2>/dev/null || cp "$DMG" "$TMP/$ASSET"
say "uploading $(basename "$DMG") as $ASSET to $REPO release \"$TAG\""
gh release upload "$TAG" "$TMP/$ASSET" --clobber --repo "$REPO" || die "upload failed: the release may have no $ASSET now. Run this again."
gh release edit "$TAG" --title "miyagi $VERSION" --repo "$REPO" >/dev/null || die "uploaded, but the title is still \"$LIVE_TITLE\": run gh release edit $TAG --title \"miyagi $VERSION\" --repo $REPO"
NOW="$(gh release view "$TAG" --repo "$REPO" --json name,assets -q '.name + " " + ([.assets[] | select(.name == "'"$ASSET"'") | .digest] | first // "")')"
mkdir -p "$(dirname "$LOG")"
echo "$(date '+%Y-%m-%d %H:%M:%S %Z') $REPO $TAG -> $VERSION ($(basename "$DMG"), sha256 $SHA256), was \"$LIVE_TITLE\" ${LIVE_DIGEST:-}" >>"$LOG"
if [ "$NOW" = "miyagi $VERSION sha256:$SHA256" ]; then
  say "done: \"miyagi $VERSION\" is live, sha256 matches. Logged in $LOG."
  # The download mirror (app/scripts/mirror-mac.sh) serves the page's link too: point it back as well. Skipped unless
  # MIYAGI_MIRROR_BUCKET is set; the updater falls back to GitHub, so a failure here is only reported.
  bash "$(dirname "$0")/../app/scripts/mirror-mac.sh" "$TMP/$ASSET" "$VERSION" stable \
    || say "warning: the mirror still serves the newer build. Run app/scripts/mirror-mac.sh by hand."
else
  die "uploaded, but the release reads back as \"$NOW\" (expected \"miyagi $VERSION sha256:$SHA256\"): check it by hand"
fi

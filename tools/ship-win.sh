#!/usr/bin/env bash
# Put a Windows build from main on the public download (Miyagi-Windows-Setup.exe on the "windows" release), the
# Windows half of app/scripts/ship-mac.sh. The installer itself is built on a Windows runner by
# .github/workflows/win-build.yml (nightly on main, or Actions -> win-build -> Run workflow): this script only takes
# that run's `win-installer` artifact, checks it, saves a copy and publishes it.
#
#   tools/ship-win.sh                    # dry run: the latest green win-build run on main, checked and saved
#   tools/ship-win.sh --run 123456789    # that run instead
#   tools/ship-win.sh --yes              # also tag ship/<version>-win and upload it (changes every new user's download)
#   tools/ship-win.sh --saved 0.1.3300   # put a saved build back (rollback); add --yes to upload it
#
# Checks, every one must pass before an upload:
#   the run built a commit of main (BUILD.txt REF refs/heads/main, and the commit is in origin/main)
#   the .exe's sha256 is the one the run wrote in BUILD.txt
#
# Saved builds: ~/miyagi/app-backups.noindex/exe/Miyagi-Windows-Setup-<version>-<sha8>.exe (+ .txt), like the DMGs
# (MIYAGI_EXE_BACKUPS to change). Release repo: MIYAGI_RELEASE_REPO (default adrian-erlikhman/miyagi), the same
# variable as ship-mac.sh. Builds repo: MIYAGI_BUILD_REPO (default this checkout's origin).
# Needs gh (logged in, with write access to the release repo for --yes) and git.
set -euo pipefail

REPO="${MIYAGI_RELEASE_REPO:-adrian-erlikhman/miyagi}"
TAG=windows
ASSET=Miyagi-Windows-Setup.exe
BACKUPS="${MIYAGI_EXE_BACKUPS:-$HOME/miyagi/app-backups.noindex/exe}"
ROOT="$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"

say() { echo "[ship-win] $*"; }
die() { echo "[ship-win] $*" >&2; exit 1; }
usage() { sed -n '7,10p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

RUN=""; SAVED=""; YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --run) RUN="${2:-}"; [ -n "$RUN" ] || usage 1; shift 2 ;;
    --saved) SAVED="${2:-}"; [ -n "$SAVED" ] || usage 1; shift 2 ;;
    --yes) YES=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "[ship-win] unknown argument: $1" >&2; usage 1 ;;
  esac
done
[ -z "$RUN" ] || [ -z "$SAVED" ] || die "--run and --saved don't go together"
command -v gh >/dev/null || die "needs gh (https://cli.github.com) logged in"

if [ -n "$SAVED" ]; then
  # A saved build: <version> or <version>-<sha8>, exactly one match.
  shopt -s nullglob
  matches=()
  for f in "$BACKUPS"/Miyagi-Windows-Setup-"$SAVED".exe "$BACKUPS"/Miyagi-Windows-Setup-"$SAVED"-*.exe; do
    [ -f "$f" ] && matches+=("$f")
  done
  [ "${#matches[@]}" -gt 0 ] || die "no saved build $SAVED in $BACKUPS"
  [ "${#matches[@]}" -eq 1 ] || die "${#matches[@]} saved builds match $SAVED: give <version>-<sha8>"
  EXE="${matches[0]}"; INFO="${EXE%.exe}.txt"
else
  BUILD_REPO="${MIYAGI_BUILD_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"
  [ -n "$BUILD_REPO" ] || die "can't tell which repo ran the build: set MIYAGI_BUILD_REPO=owner/name"
  if [ -z "$RUN" ]; then
    RUN="$(gh run list --repo "$BUILD_REPO" --workflow win-build.yml --branch main --status success --limit 1 --json databaseId -q '.[0].databaseId')"
    [ -n "$RUN" ] || die "no green win-build run on main in $BUILD_REPO yet: run it (Actions -> win-build -> Run workflow)"
  fi
  say "run $RUN in $BUILD_REPO"
  DL="$(mktemp -d)"; trap 'rm -rf "$DL"' EXIT
  gh run download "$RUN" --repo "$BUILD_REPO" --name win-installer --dir "$DL" || die "couldn't download win-installer from run $RUN"
  EXE="$DL/$ASSET"; INFO="$DL/BUILD.txt"
fi
[ -f "$EXE" ] && [ -f "$INFO" ] || die "the build has no $ASSET or BUILD.txt"

field() { sed -n "s/^$1=//p" "$INFO" | tr -d '\r' | head -1; }
VERSION="$(field VERSION)"; COMMIT="$(field COMMIT)"; REF="$(field REF)"; WANT="$(field SHA256)"
[ -n "$VERSION" ] && [ -n "$COMMIT" ] && [ -n "$WANT" ] || die "BUILD.txt is missing VERSION, COMMIT or SHA256"
GOT="$(sha256 "$EXE")"
[ "$GOT" = "$WANT" ] || die "sha256 mismatch: the file is $GOT, BUILD.txt says $WANT"
[ "$REF" = refs/heads/main ] || die "built from $REF, not main: only main ships (CLAUDE.md)"
git -C "$ROOT" fetch -q origin main
git -C "$ROOT" merge-base --is-ancestor "$COMMIT" origin/main 2>/dev/null || die "commit ${COMMIT:0:8} isn't in origin/main"
say "build:     $VERSION from ${COMMIT:0:8} ($(du -h "$EXE" | cut -f1), sha256 ${GOT:0:12}…)"

if [ -z "$SAVED" ]; then
  mkdir -p "$BACKUPS"
  KEEP="$BACKUPS/Miyagi-Windows-Setup-$VERSION-${COMMIT:0:8}"
  cp "$EXE" "$KEEP.exe"; cp "$INFO" "$KEEP.txt"
  say "saved:     $KEEP.exe"
fi

LIVE="$(gh release view "$TAG" --repo "$REPO" --json name -q .name 2>/dev/null)" || die "no \"$TAG\" release on $REPO"
say "release:   $REPO $TAG, now \"$LIVE\""

if [ "$YES" != 1 ]; then
  say "dry run: nothing tagged or uploaded. Add --yes to publish $VERSION as $ASSET."
  exit 0
fi

if [ -z "$SAVED" ]; then
  T="ship/$VERSION-win"
  if git -C "$ROOT" rev-parse -q --verify "refs/tags/$T" >/dev/null; then
    [ "$(git -C "$ROOT" rev-parse "$T^{commit}")" = "$COMMIT" ] || die "tag $T already points at another commit"
  else
    git -C "$ROOT" tag -a "$T" "$COMMIT" -m "miyagi $VERSION for Windows"
  fi
  git -C "$ROOT" push -q origin "refs/tags/$T"
  say "tagged:    $T"
fi

UP="$(mktemp -d)"; cp "$EXE" "$UP/$ASSET"
gh release upload "$TAG" "$UP/$ASSET" --clobber --repo "$REPO"
gh release edit "$TAG" --title "miyagi $VERSION" --repo "$REPO" >/dev/null
# Read it back: the asset on the release is the file that was checked.
CHECK="$(mktemp -d)"
gh release download "$TAG" --repo "$REPO" --pattern "$ASSET" --dir "$CHECK"
[ "$(sha256 "$CHECK/$ASSET")" = "$GOT" ] || die "the uploaded $ASSET doesn't match: check the release by hand"
rm -rf "$UP" "$CHECK"
say "published: $VERSION is the Windows download"

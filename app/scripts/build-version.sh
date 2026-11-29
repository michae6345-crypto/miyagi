#!/usr/bin/env bash
# This build's version, printed on stdout and nothing else (ship-mac.sh stamps it into the app; SHIP.md, "Versions"):
#
#   bash scripts/build-version.sh            # 0.1.3105
#
# The scheme is <major>.<minor>.<N>:
#   major.minor  from app/package.json "version" (0.1.1 gives 0.1). Bump it there (0.2.0) and every new build sorts
#                above every 0.1.N.
#   N            git rev-list --count HEAD: every commit HEAD has in its history, not only the first-parent chain.
#                main can't be force-pushed (ruleset "trunk safety rails"), so each new main holds the old one and more
#                commits, and N grows on every push, whichever side of a merge comes first. A first-parent count can
#                drop: 0d3d1f9e ("Merge remote-tracking branch 'origin/main' into HEAD", pushed Nov 25) took main's
#                first-parent count from 422 to 420.
#   MIYAGI_BUILD_NUMBER=<1 to 6 digits, no leading 0> replaces N (a CI run with its own counter). It needs no git.
#
# It fails (exit 1, the reason on stderr, nothing on stdout) when:
#   - there is no git checkout, or it is shallow, and no MIYAGI_BUILD_NUMBER: a shallow count is 1 and would go back;
#   - MIYAGI_BUILD_NUMBER is set but isn't 1 to 6 digits (empty, letters, 0, a leading 0, 7 digits);
#   - package.json's version isn't a plain x.y.z;
#   - N isn't above package.json's own patch: the first stamped build must beat the 0.1.1 testers already have.
# Up to 6 digits a part, so the result fits SEMVER_RE in features/updates/manifest.ts (a date stamp would not).
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "[version] $*" >&2; exit 1; }

# A part of a version: 0, or 1 to 6 digits without a leading 0.
PART='(0|[1-9][0-9]{0,5})'

[ -f package.json ] || die "no package.json in $(pwd)"
BASE="$(node -e 'const p = JSON.parse(require("fs").readFileSync("package.json", "utf8")); process.stdout.write(typeof p.version === "string" ? p.version : "")' 2>/dev/null)" \
  || die "can't read the version in $(pwd)/package.json"
[[ "$BASE" =~ ^$PART\.$PART\.$PART$ ]] || die "package.json version '$BASE' isn't a plain x.y.z (like 0.1.1)"
MAJOR="${BASH_REMATCH[1]}"; MINOR="${BASH_REMATCH[2]}"; PATCH="${BASH_REMATCH[3]}"

if [ -n "${MIYAGI_BUILD_NUMBER+set}" ]; then
  N="$MIYAGI_BUILD_NUMBER"
  [[ "$N" =~ ^[1-9][0-9]{0,5}$ ]] || die "MIYAGI_BUILD_NUMBER='$N': use 1 to 6 digits, no leading 0"
else
  command -v git >/dev/null 2>&1 || die "no git here: set MIYAGI_BUILD_NUMBER=<n> or build from a git checkout"
  [ "$(git rev-parse --is-inside-work-tree 2>/dev/null || true)" = true ] \
    || die "$(pwd) isn't in a git checkout: build from one (full history) or set MIYAGI_BUILD_NUMBER=<n>"
  SHALLOW="$(git rev-parse --is-shallow-repository 2>/dev/null)" || die "git can't say if this checkout is shallow"
  [ "$SHALLOW" = false ] \
    || die "this checkout is shallow, so the commit count would go backwards: git fetch --unshallow (CI: fetch-depth: 0) or set MIYAGI_BUILD_NUMBER=<n>"
  N="$(git rev-list --count HEAD 2>/dev/null)" || die "git rev-list --count HEAD failed"
  [[ "$N" =~ ^[1-9][0-9]{0,5}$ ]] || die "the commit count '$N' isn't 1 to 6 digits: set MIYAGI_BUILD_NUMBER=<n>"
fi

[ "$N" -gt "$PATCH" ] \
  || die "build number $N isn't above package.json's patch ($BASE): $MAJOR.$MINOR.$N would not be newer than $BASE"

echo "$MAJOR.$MINOR.$N"

#!/usr/bin/env bash
# Copy a shipped DMG to the download mirror (MIC-175, MIC-180): the host the download page links and the updater tries
# first, because GitHub's release servers stalled a tester's download on Dec 16. GitHub stays the source of truth: the
# updater only takes a mirror copy whose SHA-256 matches the GitHub asset's digest, and falls back to GitHub otherwise.
#
#   bash scripts/mirror-mac.sh dist/Miyagi-Mac.dmg 0.1.3400 stable
#
# Writes two keys, then reads both back over the public URL and checks the hash:
#   mac/<version>/Miyagi-Mac.dmg   immutable (the updater's URL, manifest.ts mirrorInstaller)
#   mac/Miyagi-Mac.dmg             the latest stable build (the download page's link), cached 5 minutes; stable only
#
# Env (nothing set = skipped, exit 0, so a ship without a mirror is unchanged):
#   MIYAGI_MIRROR_BUCKET     the bucket (S3 or Cloudflare R2)
#   MIYAGI_MIRROR_ENDPOINT   R2 only: https://<account id>.r2.cloudflarestorage.com
#   MIYAGI_MIRROR_ORIGIN     the public origin (default https://downloads.miyagi.study)
#   MIYAGI_MIRROR_CF_DIST    CloudFront only: the distribution id, to drop the cached latest copy
#   AWS_PROFILE / AWS_ACCESS_KEY_ID ...   the credentials the aws CLI reads
set -euo pipefail

DMG="${1:?usage: mirror-mac.sh <dmg> <version> <stable|beta>}"
VERSION="${2:?usage: mirror-mac.sh <dmg> <version> <stable|beta>}"
CHANNEL="${3:-stable}"
BUCKET="${MIYAGI_MIRROR_BUCKET:-}"
ORIGIN="${MIYAGI_MIRROR_ORIGIN:-https://downloads.miyagi.study}"

if [ -z "$BUCKET" ]; then
  echo "[mirror] skipped (MIYAGI_MIRROR_BUCKET is not set): the download stays on GitHub only"
  exit 0
fi
[[ "$VERSION" =~ ^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,9}$ ]] || { echo "[mirror] not a version: $VERSION"; exit 1; }
[ -f "$DMG" ] || { echo "[mirror] no file: $DMG"; exit 1; }
command -v aws >/dev/null || { echo "[mirror] the aws CLI is missing (brew install awscli)"; exit 1; }

ENDPOINT=()
[ -n "${MIYAGI_MIRROR_ENDPOINT:-}" ] && ENDPOINT=(--endpoint-url "$MIYAGI_MIRROR_ENDPOINT")
WANT="$(shasum -a 256 "$DMG" | cut -d' ' -f1)"
TYPE=(--content-type application/x-apple-diskimage)

put() { # <key> <cache-control>
  echo "[mirror] s3://$BUCKET/$1"
  aws s3 cp "$DMG" "s3://$BUCKET/$1" ${ENDPOINT[@]+"${ENDPOINT[@]}"} "${TYPE[@]}" --cache-control "$2" --metadata "sha256=$WANT" --only-show-errors
}
check() { # <key>: the public copy must hash to the file we shipped
  local got
  got="$(curl -fsSL --retry 3 "$ORIGIN/$1?v=$VERSION" | shasum -a 256 | cut -d' ' -f1)"
  if [ "$got" != "$WANT" ]; then echo "[mirror] $ORIGIN/$1 does not match ($got, want $WANT)"; return 1; fi
  echo "[mirror] ok: $ORIGIN/$1"
}

put "mac/$VERSION/Miyagi-Mac.dmg" "public, max-age=31536000, immutable"
if [ "$CHANNEL" = stable ]; then
  put "mac/Miyagi-Mac.dmg" "public, max-age=300"
  if [ -n "${MIYAGI_MIRROR_CF_DIST:-}" ]; then
    aws cloudfront create-invalidation --distribution-id "$MIYAGI_MIRROR_CF_DIST" --paths "/mac/Miyagi-Mac.dmg" >/dev/null
    echo "[mirror] CloudFront: dropped the cached latest copy"
  fi
fi
check "mac/$VERSION/Miyagi-Mac.dmg"
[ "$CHANNEL" = stable ] && check "mac/Miyagi-Mac.dmg"
echo "[mirror] done: miyagi $VERSION ($CHANNEL)"

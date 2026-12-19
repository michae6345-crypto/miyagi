#!/usr/bin/env bash
# Run miyagi's first-run onboarding on a throwaway macOS VM, the way a brand-new learner meets it.
#
#   tools/clean-mac/run.sh                              # public download link, every stage, unattended
#   tools/clean-mac/run.sh --dmg dist/Miyagi-Mac.dmg     # a candidate build instead of the public one
#   tools/clean-mac/run.sh --browsers safari,brave      # sign-in redirect check in these browsers only
#   tools/clean-mac/run.sh --attended                   # VM window open; pauses at the permission step for a person
#   tools/clean-mac/run.sh --keep                       # keep the VM afterwards (tart run <name> to look at it)
#
# Needs: an Apple Silicon Mac with tart (https://tart.run) and a golden VM made once by tools/clean-mac/make-golden.sh
# (macOS 27.3, setup assistant done, SSH key, the harness's own grants, browsers installed). miyagi itself is never
# installed or granted anything in the golden VM: every run starts from a clone, so miyagi starts from zero.
#
# Each run:
#   1. tart clone <golden> miyagi-run-<stamp>, boot it (headless unless --attended), wait for SSH.
#   2. Copy tools/clean-mac/guest/ and flows/ in, plus the DMG when --dmg is given.
#   3. Run guest/stages.sh in the VM's logged-in GUI session. It writes results.jsonl, screenshots and logs.
#   4. Copy them back to <out> (default ~/miyagi/state/clean-mac/<stamp>/) and write report.md (report.mjs).
#   5. Stop and delete the VM, unless --keep.
#
# Exit code: 0 every stage passed (or was manual/skipped), 1 a stage failed, 3 setup error.
# Runs on macOS's bash 3.2: no associative arrays, no mapfile.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
GOLDEN="${MIYAGI_CLEAN_GOLDEN:-miyagi-clean-27.3}"
SSH_USER="${MIYAGI_CLEAN_USER:-admin}"
SSH_KEY="${MIYAGI_CLEAN_KEY:-$HOME/.ssh/miyagi-clean-mac}"
PUBLIC_DMG_URL="${MIYAGI_PUBLIC_DMG_URL:-https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg}"
STAMP="$(date +%Y%m%d-%H%M%S)"
VM="miyagi-run-$STAMP"

say() { echo "[clean-mac] $*"; }
die() { echo "[clean-mac] $*" >&2; exit 3; }
usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

DMG=""; URL="$PUBLIC_DMG_URL"; BROWSERS="safari,chrome,brave,arc"; ATTENDED=0; KEEP=0; STAGES="all"
OUT="${MIYAGI_CLEAN_OUT:-$HOME/miyagi/state/clean-mac}/$STAMP"
while [ $# -gt 0 ]; do
  case "$1" in
    --dmg) DMG="${2:?--dmg needs a path}"; shift ;;
    --url) URL="${2:?--url needs a URL}"; shift ;;
    --browsers) BROWSERS="${2:?--browsers needs a list}"; shift ;;
    --stages) STAGES="${2:?--stages needs a list}"; shift ;;
    --out) OUT="${2:?--out needs a folder}"; shift ;;
    --attended) ATTENDED=1 ;;
    --keep) KEEP=1 ;;
    -h|--help) usage 0 ;;
    *) echo "[clean-mac] unknown option: $1" >&2; usage 3 ;;
  esac
  shift
done

[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || die "needs an Apple Silicon Mac (tart runs macOS VMs only there)"
command -v tart >/dev/null || die "tart isn't installed: brew install cirruslabs/cli/tart"
grep -q "\"Name\" *: *\"$GOLDEN\"" <<<"$(tart list --format json 2>/dev/null)" \
  || die "no golden VM named $GOLDEN: make it once with tools/clean-mac/make-golden.sh"
[ -f "$SSH_KEY" ] || die "no SSH key at $SSH_KEY (make-golden.sh makes it)"
if [ -n "$DMG" ]; then [ -f "$DMG" ] || die "no DMG at $DMG"; fi
mkdir -p "$OUT" || die "can't make $OUT"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5)
TART_PID=""
cleanup() {
  [ -n "$TART_PID" ] || return 0
  if [ "$KEEP" = 1 ]; then
    tart stop "$VM" >/dev/null 2>&1
    say "kept the VM: tart run $VM   (tart delete $VM when done)"
  else
    tart stop "$VM" >/dev/null 2>&1; tart delete "$VM" >/dev/null 2>&1
  fi
}
trap cleanup EXIT

say "cloning $GOLDEN → $VM"
tart clone "$GOLDEN" "$VM" || die "tart clone failed"
RUN_ARGS=()
[ "$ATTENDED" = 1 ] || RUN_ARGS+=(--no-graphics)
tart run "${RUN_ARGS[@]}" "$VM" >"$OUT/tart.log" 2>&1 &
TART_PID=$!

say "waiting for the VM to boot"
IP=""
for _ in $(seq 1 90); do
  IP="$(tart ip "$VM" 2>/dev/null || true)"
  [ -n "$IP" ] && ssh "${SSH_OPTS[@]}" "$SSH_USER@$IP" true 2>/dev/null && break
  IP=""; sleep 2
done
[ -n "$IP" ] || die "the VM never answered SSH (see $OUT/tart.log)"
say "VM up at $IP"

GUEST_DIR="/Users/$SSH_USER/clean-mac"
ssh "${SSH_OPTS[@]}" "$SSH_USER@$IP" "rm -rf $GUEST_DIR && mkdir -p $GUEST_DIR/out" || die "can't prepare $GUEST_DIR"
scp -q -r "${SSH_OPTS[@]}" "$HERE/guest" "$HERE/flows" "$SSH_USER@$IP:$GUEST_DIR/" || die "copy into the VM failed"
SRC_ARGS="--url '$URL'"
if [ -n "$DMG" ]; then
  say "copying $DMG into the VM"
  scp -q "${SSH_OPTS[@]}" "$DMG" "$SSH_USER@$IP:$GUEST_DIR/Miyagi-Mac.dmg" || die "DMG copy failed"
  SRC_ARGS="--dmg $GUEST_DIR/Miyagi-Mac.dmg"
fi

say "running the stages ($STAGES)"
# -t so --attended can wait for Enter. stages.sh moves itself into the GUI session (launchctl asuser).
ssh -t "${SSH_OPTS[@]}" "$SSH_USER@$IP" \
  "bash $GUEST_DIR/guest/stages.sh --out $GUEST_DIR/out $SRC_ARGS --browsers '$BROWSERS' --stages '$STAGES' $([ "$ATTENDED" = 1 ] && echo --attended)"
GUEST_RC=$?

say "copying results to $OUT"
scp -q -r "${SSH_OPTS[@]}" "$SSH_USER@$IP:$GUEST_DIR/out/." "$OUT/" || say "couldn't copy every result back"
echo "{\"vm\":\"$VM\",\"golden\":\"$GOLDEN\",\"dmg\":\"${DMG:-$URL}\",\"stamp\":\"$STAMP\",\"guestExit\":$GUEST_RC}" >"$OUT/run.json"

if command -v node >/dev/null; then
  say "$(node "$HERE/report.mjs" "$OUT")"
  say "report: $OUT/report.md"
else
  say "node isn't installed, so no report.md; raw results in $OUT/results.jsonl"
fi
[ "$GUEST_RC" = 0 ] && exit 0
exit 1

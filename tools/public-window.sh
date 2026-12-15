#!/usr/bin/env bash
# The gate around making the repo public (docs/PUBLIC-WINDOW.md). It never changes the visibility itself.
#
#   tools/public-window.sh check    prove the scanners catch a planted key, run tools/pre-public-check.sh, and on a
#                                   clean result write a receipt: the hash of every ref on GitHub that was scanned
#   tools/public-window.sh gate     exit 0 only if the receipt is under an hour old and no ref moved since the scan
#   tools/public-window.sh after    what to look at once the visibility has changed: visibility, forks, rulesets
#
# Run `gate` right before the flip: a branch pushed after the scan has not been scanned. Exit: 0 ok, 1 not ok.
set -uo pipefail
REPO="${MIYAGI_REPO:-michae6345-crypto/miyagi}"
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="${MIYAGI_PUBLIC_STATE:-$HOME/miyagi/state/public-window}"
RECEIPT="$STATE/receipt"
MAX_AGE_S=3600

# every branch, tag and PR ref. refs/pull/N/merge is GitHub's own test merge and changes by itself, so it is left out
refs_hash() {
  local out
  out=$(git ls-remote "https://github.com/$REPO.git" 2>/dev/null) && [ -n "$out" ] || return 1
  printf '%s\n' "$out" | grep -vE 'refs/pull/[0-9]+/merge$' | sort | shasum -a 256 | cut -d' ' -f1
}

# A scan that finds nothing proves nothing unless it can find something: plant a made-up key and expect both to fail.
selftest() {
  local d key
  d=$(mktemp -d -t public-window.XXXXXX) || return 1
  key="sk-ant-api03-$(python3 -c 'import secrets,string; print("".join(secrets.choice(string.ascii_letters+string.digits) for _ in range(93)))')AA"
  git init -q "$d"; printf 'key = "%s"\n' "$key" > "$d/app.py"
  git -C "$d" add app.py && git -C "$d" -c user.name=t -c user.email=t@example.com commit -qm planted
  python3 -I "$HERE/pre-public/blobscan.py" "$d" "$HERE/pre-public/allow.txt" >/dev/null 2>&1
  local blob=$?
  local leaks=1
  if command -v gitleaks >/dev/null; then
    gitleaks git "$d" --config "$HERE/../.gitleaks.toml" --redact --no-banner >/dev/null 2>&1; leaks=$?
  else echo "  CHECK gitleaks is not on PATH: its self-test was skipped (pre-public-check.sh downloads its own copy)"; fi
  rm -rf "$d"
  [ "$blob" = 1 ] || { echo "  FAIL  blobscan missed the planted key"; return 1; }
  [ "$leaks" = 1 ] || { echo "  FAIL  gitleaks missed the planted key"; return 1; }
  echo "  PASS  the scanners catch a planted key"
}

case "${1:-}" in
  check)
    mkdir -p "$STATE"; rm -f "$RECEIPT"
    selftest || exit 1
    before=$(refs_hash) || { echo "could not list the refs of $REPO"; exit 1; }
    "$HERE/pre-public-check.sh" --repo "$REPO" || exit 1
    after=$(refs_hash) || { echo "could not list the refs of $REPO"; exit 1; }
    [ "$before" = "$after" ] || { echo "A branch or PR moved during the scan. Run check again."; exit 1; }
    printf '%s %s\n' "$(date +%s)" "$after" > "$RECEIPT"
    echo "Receipt written. Read every CHECK above, then run: tools/public-window.sh gate" ;;
  gate)
    [ -s "$RECEIPT" ] || { echo "NO: no clean scan on record. Run: tools/public-window.sh check"; exit 1; }
    read -r at hash < "$RECEIPT"
    age=$(( $(date +%s) - at ))
    [ "$age" -le "$MAX_AGE_S" ] || { echo "NO: the scan is $((age / 60)) min old. Run check again."; exit 1; }
    now=$(refs_hash) || { echo "NO: could not list the refs of $REPO"; exit 1; }
    [ "$now" = "$hash" ] || { echo "NO: a branch or PR moved since the scan. Run check again."; exit 1; }
    echo "OK: scanned $((age / 60)) min ago and nothing moved since." ;;
  after)
    gh api "repos/$REPO" --jq '"visibility: \(.visibility)\nforks: \(.forks_count) (a fork made while public stays public)"' || exit 1
    echo "rulesets:"; gh api "repos/$REPO/rulesets" --jq '.[]|"  \(.name): \(.enforcement)"' 2>/dev/null || echo "  not readable (private on GitHub Free)" ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

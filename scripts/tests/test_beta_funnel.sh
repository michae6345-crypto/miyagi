#!/usr/bin/env bash
# Offline tests for scripts/beta-funnel.sh (plain shell, no bats). Run: scripts/tests/test_beta_funnel.sh
#   1. --fixture mode: text block and --json numbers, sparse/zero/empty fixtures, pruned installs.
#   2. Live code path with fake curl/gh/security on PATH (never the real network): secrets reach curl only through
#      stdin config (never argv), never appear in the output, admin 401/429/503 and a dead curl stop after one
#      admin call, Supabase errors skip with a note, odd tokens work, and the temp dir is empty afterwards.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$HERE/../beta-funnel.sh"
FIX="$HERE/fixtures/beta-funnel"
export BETA_FUNNEL_NOW=1795867200   # 2026-11-28T12:00:00Z, so the 7d windows over fixture dates are stable
WORK="$(mktemp -d "${TMPDIR:-/tmp}/beta-funnel-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
TMPD="$WORK/tmp"; mkdir -p "$TMPD"
PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $1" >&2; }
has() { case "$2" in *"$1"*) ok ;; *) bad "expected to find: $1"; echo "--- output ---" >&2; echo "$2" >&2 ;; esac; }
hasnt() { case "$2" in *"$1"*) bad "must not contain: $1" ;; *) ok ;; esac; }
eq() { if [ "$1" = "$2" ]; then ok; else bad "$3: expected '$2', got '$1'"; fi; }
admin_calls() { grep -cE '/admin/(funnel|usage)' "$LOG/urls" || true; }
tmp_empty() { eq "$(ls -A "$TMPD" | wc -l | tr -d ' ')" 0 "temp dir empty after: $1"; }

SECRET_ADMIN="adm-SENTINEL-4f9c1e7a2b"  # gitleaks:allow (fake sentinel token for leak tests)
SECRET_SB="sb-SENTINEL-service-role-77aa"

# ---------------------------------------------------------------- 1. fixture mode
rc=0; out="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$FIX/full" 2>&1)" || rc=$?
eq "$rc" 0 "fixture run exit code"
has "Downloads (DMG):   255" "$out"                      # 214 + 41, blockmap and yml excluded
has "31 Supabase accounts, 25 installs linked" "$out"
has "Waitlist:          87" "$out"
has "first_launch                4     22     41    100%" "$out"
has "lesson_finished             1      7     11   26.8%" "$out"
has "Finished lessons:  1 (1d)   7 (7d)   11 (all)" "$out"
has '$ spent:           $8.80 (7d)   $18.40 (all, max 365d)   $3.10 (today)' "$out"
has '$ / finished lesson: $1.6727' "$out"
has "new installs:      22 vs 12 (+83.3%)" "$out"
has "finished lessons:  7 vs 2 (+250%)" "$out"
hasnt "Skipped:" "$out"
tmp_empty "fixture run"

js="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$FIX/full" --json 2>&1)"
eq "$(echo "$js" | jq -r '.downloads.dmg_total')" 255 "json dmg_total"
eq "$(echo "$js" | jq -r '.funnel.all.steps[5].installs')" 11 "json all lesson_finished"
eq "$(echo "$js" | jq -r '.funnel["7d"].installs')" 22 "json 7d installs"
eq "$(echo "$js" | jq -r '.wow.new_installs.pct')" 83.3 "json wow installs"
eq "$(echo "$js" | jq -r '.spend.usd_per_finished_lesson')" 1.6727 "json $ per lesson"
eq "$(echo "$js" | jq -r '.notes | length')" 0 "json notes empty"

rc=0; sp="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$FIX/sparse" 2>&1)" || rc=$?
eq "$rc" 0 "sparse fixture exit code"
has "Downloads (DMG):   255" "$sp"
has "Waitlist:          n/a" "$sp"
has "Skipped:" "$sp"
has "no fixture funnel_all.json" "$sp"
eq "$("$SCRIPT" --fixture "$FIX/sparse" --json | jq -r '.spend.usd_per_finished_lesson')" null "sparse json null"

rc=0; "$SCRIPT" --bogus >/dev/null 2>&1 || rc=$?; eq "$rc" 2 "unknown flag exits 2"

# zero installs, zero lessons, zero spend: no division by zero, per-lesson is null, percentages are "-"
rc=0; zj="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$FIX/zero" --json 2>&1)" || rc=$?
eq "$rc" 0 "zero fixture exit code"
eq "$(echo "$zj" | jq -r '.spend.usd_per_finished_lesson')" null "zero lessons: $ per lesson null"
eq "$(echo "$zj" | jq -r '.finished_lessons.all')" 0 "zero finished lessons"
eq "$(echo "$zj" | jq -r '.wow.new_installs.pct')" null "zero baseline: no growth pct"
zt="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$FIX/zero" 2>&1)"
has '$ / finished lesson: n/a' "$zt"
has "first_launch                0      0      0       -" "$zt"
has "(no baseline)" "$zt"

# all-empty JSON objects ({}): must degrade to n/a, not crash
mkdir -p "$WORK/empty"
for f in funnel_1d funnel_7d funnel_14d funnel_all usage supabase_users; do echo '{}' >"$WORK/empty/$f.json"; done
echo '{"assets":[]}' >"$WORK/empty/release.json"; : >"$WORK/empty/waitlist_count.txt"
rc=0; et="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$WORK/empty" 2>&1)" || rc=$?
eq "$rc" 0 "empty-object fixture exit code"
has "Downloads (DMG):   0" "$et"
has '$ / finished lesson: n/a' "$et"

# pruned installs (older than the funnel retention) join the all-time counts; spend per lesson stays on live lessons
mkdir -p "$WORK/pruned"; cp "$FIX/full"/* "$WORK/pruned/"
jq '.pruned_totals = {first_launch: 5, signed_in: 3, lesson_finished: 2}' "$FIX/full/funnel_all.json" >"$WORK/pruned/funnel_all.json"
pj="$(TMPDIR="$TMPD" "$SCRIPT" --fixture "$WORK/pruned" --json 2>&1)"
eq "$(echo "$pj" | jq -r '.funnel.all.installs')" 46 "pruned: all-time first_launch"
eq "$(echo "$pj" | jq -r '.funnel.all.steps[1].installs')" 34 "pruned: all-time signed_in"
eq "$(echo "$pj" | jq -r '.finished_lessons.all')" 13 "pruned: all-time finished"
eq "$(echo "$pj" | jq -r '.spend.usd_per_finished_lesson')" 1.6727 "pruned: $ per lesson uses live lessons"
tmp_empty "fixture variants"

# ---------------------------------------------------------------- 2. live path with stubs on PATH
STUBS="$WORK/bin"; LOG="$WORK/log"; mkdir -p "$STUBS" "$LOG"
cat >"$STUBS/curl" <<'STUB'
#!/usr/bin/env bash
# fake curl: logs argv, reads the -K - config from stdin, serves fixtures by URL.
# STUB_ADMIN_CODE forces the status of admin calls, STUB_SB_CODE that of Supabase calls,
# STUB_DEAD=1 makes curl fail without any output (network down), STUB_NO_TOTAL=1 omits X-Total-Count.
out=""; hdr=""; fmt=""; cfg=""; url=""
echo "$*" >>"$STUB_LOG/argv"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;; -D) hdr="$2"; shift ;; -w) fmt="$2"; shift ;; -K) cfg="$2"; shift ;;
    --max-time|-H|-X) shift ;;
    http*) url="$1" ;;
  esac; shift
done
conf=""; [ "$cfg" = "-" ] && conf="$(cat)"
echo "$url" >>"$STUB_LOG/urls"
[ -n "${STUB_DEAD:-}" ] && exit 7
code=200; body="{}"; headers=""; f=""
case "$url" in
  */admin/funnel\?days=1)  f=funnel_1d ;;
  */admin/funnel\?days=7)  f=funnel_7d ;;
  */admin/funnel\?days=14) f=funnel_14d ;;
  */admin/funnel)          f=funnel_all ;;
  */admin/usage*)          f=usage ;;
  */auth/v1/admin/users*per_page=1)    body='{"users":[{"email":"leak@example.com"}]}'
                                       [ -z "${STUB_NO_TOTAL:-}" ] && headers="X-Total-Count: 31" ;;
  */auth/v1/admin/users*per_page=1000) body='{"users":[{"email":"leak@example.com"},{"email":"two@example.com"}]}' ;;
  */rest/v1/waitlist*)     body=""; headers="Content-Range: 0-0/87" ;;
  *) code=404 ;;
esac
case "$url" in
  */admin/funnel*|*/admin/usage*)
    case "$conf" in *"X-Admin-Token: $STUB_ADMIN_OK"*) ;; *) code=401; f="" ;; esac
    [ -n "${STUB_ADMIN_CODE:-}" ] && { code="$STUB_ADMIN_CODE"; f=""; } ;;
  */auth/v1/*|*/rest/v1/*)
    [ -n "${STUB_SB_CODE:-}" ] && { code="$STUB_SB_CODE"; headers=""; } ;;
esac
[ -n "$f" ] && body="$(cat "$STUB_FIX/$f.json")"
[ -n "$out" ] && [ "$out" != /dev/null ] && printf '%s' "$body" >"$out"
[ -n "$hdr" ] && printf 'HTTP/2 %s\r\n%s\r\n\r\n' "$code" "$headers" >"$hdr"
[ -n "$fmt" ] && printf '%s' "$code"
exit 0
STUB
cat >"$STUBS/gh" <<'STUB'
#!/usr/bin/env bash
cat "$STUB_FIX/release.json"
STUB
cat >"$STUBS/security" <<'STUB'
#!/usr/bin/env bash
exit 44   # keychain item not found
STUB
chmod +x "$STUBS"/*

run_live() { # env assignments as args; STUB_ADMIN_OK defaults to the plain secret
  : >"$LOG/argv"; : >"$LOG/urls"
  env -i PATH="$STUBS:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$WORK" TMPDIR="$TMPD" BETA_FUNNEL_NOW="$BETA_FUNNEL_NOW" \
    STUB_LOG="$LOG" STUB_FIX="$FIX/full" STUB_ADMIN_OK="$SECRET_ADMIN" "$@" bash "$SCRIPT" 2>&1 || true
}
SB_ENV=(SUPABASE_URL="https://sb.example.test/" SUPABASE_SERVICE_ROLE_KEY="$SECRET_SB")

live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" "${SB_ENV[@]}")"
has "Downloads (DMG):   255" "$live"
has "31 Supabase accounts, 25 installs linked" "$live"
has "Waitlist:          87" "$live"
has "lesson_finished             1      7     11   26.8%" "$live"
has "new installs:      22 vs 12 (+83.3%)" "$live"
hasnt "$SECRET_ADMIN" "$live"
hasnt "$SECRET_SB" "$live"
hasnt "leak@example.com" "$live"
hasnt "SENTINEL" "$(cat "$LOG/argv")"                    # secrets never on a command line
eq "$(admin_calls)" 5 "five admin calls per run"
tmp_empty "live run"

live="$(run_live MIYAGI_ADMIN_TOKEN="wrong-token-value" "${SB_ENV[@]}")"
has "the admin token was rejected (HTTP 401)" "$live"
eq "$(admin_calls)" 1 "wrong token stops after one admin call"
has "31 Supabase accounts" "$live"                       # non-cloud lines still print
hasnt "wrong-token-value" "$live"

live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" STUB_ADMIN_CODE=429 "${SB_ENV[@]}")"
has "rate-limited or locked out this IP (HTTP 429)" "$live"
eq "$(admin_calls)" 1 "429 stops after one admin call"

live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" STUB_ADMIN_CODE=503 "${SB_ENV[@]}")"
has "admin is disabled on the cloud (HTTP 503" "$live"
eq "$(admin_calls)" 1 "503 stops after one admin call"

live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" STUB_DEAD=1 "${SB_ENV[@]}")"
has "the cloud was unreachable" "$live"
eq "$(admin_calls)" 1 "dead curl stops after one admin call"
has "answered HTTP 000," "$live"                         # Supabase call failed too: one 000, not 000000
hasnt "HTTP 000000" "$live"
tmp_empty "failure runs"

# a token holding a double quote and a backslash is escaped in the curl config, not mangled or injected
live="$(run_live MIYAGI_ADMIN_TOKEN='ab"c\d' STUB_ADMIN_OK='ab\"c\\d' "${SB_ENV[@]}")"
has "lesson_finished             1      7     11   26.8%" "$live"
eq "$(admin_calls)" 5 "quote/backslash token accepted"
hasnt 'ab"c' "$live"

# trailing CR/LF on the token is stripped; control characters are refused (no cloud calls at all)
live="$(run_live MIYAGI_ADMIN_TOKEN="$(printf '%s\r\n' "$SECRET_ADMIN")" "${SB_ENV[@]}")"
has "lesson_finished             1      7     11   26.8%" "$live"
live="$(run_live MIYAGI_ADMIN_TOKEN="$(printf 'abc\001def')" "${SB_ENV[@]}")"
has "admin token ignored: it contains control characters" "$live"
eq "$(admin_calls)" 0 "control-character token makes no admin calls"
live="$(run_live MIYAGI_ADMIN_TOKEN="$(printf 'abc\nheader = "X-Evil: 1"')" "${SB_ENV[@]}")"
hasnt "X-Evil" "$(cat "$LOG/argv")"

# Supabase failures skip the line with a note and never break the rest
for sbc in 401 500; do
  live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" STUB_SB_CODE="$sbc" "${SB_ENV[@]}")"
  has "sign-ins: Supabase answered HTTP $sbc, skipped" "$live"
  has "Sign-ins:          n/a Supabase accounts, 25 installs linked" "$live"
  has "lesson_finished             1      7     11   26.8%" "$live"
done

# no X-Total-Count header: pages are counted from a body that is deleted right after parsing (2 users in the stub)
live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" STUB_NO_TOTAL=1 "${SB_ENV[@]}")"
has "2 Supabase accounts" "$live"
hasnt "leak@example.com" "$live"
tmp_empty "supabase variants"

live="$(run_live)"
has "no admin token" "$live"
has "set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY" "$live"
has "Downloads (DMG):   255" "$live"
eq "$(admin_calls)" 0 "no token, no admin calls"

echo "beta-funnel tests: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]

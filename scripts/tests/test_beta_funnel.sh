#!/usr/bin/env bash
# Offline tests for scripts/beta-funnel.sh (plain shell, no bats). Run: scripts/tests/test_beta_funnel.sh
#   1. --fixture mode: text block and --json numbers, sparse fixtures skip with notes.
#   2. Live code path with fake curl/gh/security on PATH: the admin token and service key reach curl only through
#      stdin config (never argv), never appear in the output, a wrong token stops after one admin call, and a
#      missing token skips the cloud lines.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$HERE/../beta-funnel.sh"
FIX="$HERE/fixtures/beta-funnel"
export BETA_FUNNEL_NOW=1795867200   # 2026-11-28T12:00:00Z, so the 7d windows over fixture dates are stable
WORK="$(mktemp -d "${TMPDIR:-/tmp}/beta-funnel-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $1" >&2; }
has() { case "$2" in *"$1"*) ok ;; *) bad "expected to find: $1"; echo "--- output ---" >&2; echo "$2" >&2 ;; esac; }
hasnt() { case "$2" in *"$1"*) bad "must not contain: $1" ;; *) ok ;; esac; }
eq() { [ "$1" = "$2" ] && ok || bad "$3: expected '$2', got '$1'"; }

SECRET_ADMIN="adm-SENTINEL-4f9c1e7a2b"
SECRET_SB="sb-SENTINEL-service-role-77aa"

# ---------------------------------------------------------------- 1. fixture mode
out="$("$SCRIPT" --fixture "$FIX/full" 2>&1)"; rc=$?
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

js="$("$SCRIPT" --fixture "$FIX/full" --json 2>&1)"
eq "$(echo "$js" | jq -r '.downloads.dmg_total')" 255 "json dmg_total"
eq "$(echo "$js" | jq -r '.funnel.all.steps[5].installs')" 11 "json all lesson_finished"
eq "$(echo "$js" | jq -r '.funnel["7d"].installs')" 22 "json 7d installs"
eq "$(echo "$js" | jq -r '.wow.new_installs.pct')" 83.3 "json wow installs"
eq "$(echo "$js" | jq -r '.spend.usd_per_finished_lesson')" 1.6727 "json $ per lesson"
eq "$(echo "$js" | jq -r '.notes | length')" 0 "json notes empty"

sp="$("$SCRIPT" --fixture "$FIX/sparse" 2>&1)"; rc=$?
eq "$rc" 0 "sparse fixture exit code"
has "Downloads (DMG):   255" "$sp"
has "Waitlist:          n/a" "$sp"
has "Skipped:" "$sp"
has "no fixture funnel_all.json" "$sp"
eq "$("$SCRIPT" --fixture "$FIX/sparse" --json | jq -r '.spend.usd_per_finished_lesson')" null "sparse json null"

"$SCRIPT" --bogus >/dev/null 2>&1; eq "$?" 2 "unknown flag exits 2"

# ---------------------------------------------------------------- 2. live path with stubs on PATH
STUBS="$WORK/bin"; LOG="$WORK/log"; mkdir -p "$STUBS" "$LOG"
cat >"$STUBS/curl" <<'STUB'
#!/usr/bin/env bash
# fake curl: logs argv, reads the -K - config from stdin, serves fixtures by URL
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
code=200; body="{}"; headers=""
case "$url" in
  */admin/funnel\?days=1)  f=funnel_1d ;;
  */admin/funnel\?days=7)  f=funnel_7d ;;
  */admin/funnel\?days=14) f=funnel_14d ;;
  */admin/funnel)          f=funnel_all ;;
  */admin/usage*)          f=usage ;;
  */auth/v1/admin/users*)  f=""; body='{"users":[{"email":"leak@example.com"}]}'; headers="X-Total-Count: 31" ;;
  */rest/v1/waitlist*)     f=""; body=""; headers="Content-Range: 0-0/87" ;;
  *) f=""; code=404 ;;
esac
case "$url" in */admin/funnel*|*/admin/usage*) case "$conf" in *"X-Admin-Token: $STUB_ADMIN_OK"*) ;; *) code=401; f="" ;; esac ;; esac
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

run_live() { # extra env assignments passed as args
  : >"$LOG/argv"; : >"$LOG/urls"
  env -i PATH="$STUBS:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$WORK" TMPDIR="$WORK" BETA_FUNNEL_NOW="$BETA_FUNNEL_NOW" \
    STUB_LOG="$LOG" STUB_FIX="$FIX/full" STUB_ADMIN_OK="$SECRET_ADMIN" "$@" bash "$SCRIPT" 2>&1
}

live="$(run_live MIYAGI_ADMIN_TOKEN="$SECRET_ADMIN" SUPABASE_URL="https://sb.example.test/" SUPABASE_SERVICE_ROLE_KEY="$SECRET_SB")"
has "Downloads (DMG):   255" "$live"
has "31 Supabase accounts, 25 installs linked" "$live"
has "Waitlist:          87" "$live"
has "lesson_finished             1      7     11   26.8%" "$live"
has "new installs:      22 vs 12 (+83.3%)" "$live"
hasnt "$SECRET_ADMIN" "$live"
hasnt "$SECRET_SB" "$live"
hasnt "leak@example.com" "$live"
hasnt "SENTINEL" "$(cat "$LOG/argv")"                    # secrets never on a command line
eq "$(grep -cE '/admin/(funnel|usage)' "$LOG/urls")" 5 "five admin calls per run"

live="$(run_live MIYAGI_ADMIN_TOKEN="wrong-token-value" SUPABASE_URL="https://sb.example.test" SUPABASE_SERVICE_ROLE_KEY="$SECRET_SB")"
has "the admin token was rejected (HTTP 401)" "$live"
eq "$(grep -cE '/admin/(funnel|usage)' "$LOG/urls")" 1 "wrong token stops after one admin call"
has "31 Supabase accounts" "$live"                       # non-cloud lines still print
hasnt "wrong-token-value" "$live"

live="$(run_live)"
has "no admin token" "$live"
has "set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY" "$live"
has "Downloads (DMG):   255" "$live"
eq "$(grep -cE '/admin/(funnel|usage)' "$LOG/urls")" 0 "no token, no admin calls"

echo "beta-funnel tests: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]

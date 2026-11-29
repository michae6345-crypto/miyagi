#!/usr/bin/env bash
# beta-funnel.sh: today's beta numbers in one block (for a YC interview).
#
#   scripts/beta-funnel.sh               human-readable block
#   scripts/beta-funnel.sh --json        the same numbers as one JSON object
#   scripts/beta-funnel.sh --fixture DIR read canned responses from DIR instead of the network (tests, demos)
#
# Needs bash, curl, jq. gh for the download count. Read-only: GET/HEAD requests only, no model calls, no writes.
#
# Sources (shapes verified against origin/claude/eng-proxy:cloud/app.py + cloud/store.py):
#   Admin token   env MIYAGI_ADMIN_TOKEN, else macOS keychain item "miyagi-cloud-admin". Sent as the header
#                 `X-Admin-Token` (app.py require_admin). Never printed, never put on a command line (curl -K -).
#   GET /admin/funnel?days=N  (app.py admin_funnel -> store.funnel_report). days=0 or omitted = all time. Returns
#                 {installs, since, steps:[{name, installs, share, median_s_from_prev}], pruned_totals,
#                  installs_minted, installs_linked}. Steps, in order: first_launch, signed_in, permissions_granted,
#                 lesson_started, step_passed, lesson_finished. Opted-in installs only ("Share crash reports and
#                 usage" on), counted from their first_launch time.
#   GET /admin/usage?days=N   (app.py admin_usage -> store.usage_report, N clamped 1..365). Returns {total:{requests,
#                 input_tokens,output_tokens,usd}, by_day:[{day:"YYYY-MM-DD",tokens,requests,...,usd}], usd_today,
#                 registered_tokens, new_installs_today, ...}. usd is the proxy's ESTIMATE (all installs, opted in or
#                 not), not billing.
#   Supabase sign-ins   GET $SUPABASE_URL/auth/v1/admin/users?page=1&per_page=1 with the service-role key; the
#                 total comes from the X-Total-Count response header (GoTrue admin API), falling back to counting
#                 pages. Only the count is kept: user bodies (emails) are discarded unread.
#   Waitlist      HEAD $SUPABASE_URL/rest/v1/waitlist?select=* with `Prefer: count=exact`; the total is the number
#                 after "/" in the Content-Range response header (PostgREST). Skipped if the table is absent.
#   Downloads     gh release view mac -R adrian-erlikhman/miyagi --json assets; sum of downloadCount over *.dmg.
#
# Admin rate limit is 20 requests/hour/IP and 5 wrong tokens lock the IP out for an hour (app.py RateLimit), so a
# run makes at most 5 admin calls and stops at the first 401/403/429/503.

set -euo pipefail
umask 077   # temp files (and any response body we must parse) are owner-only

CLOUD_URL="${MIYAGI_CLOUD_URL:-https://miyagi-cloud.onrender.com}"
RELEASE_REPO="${MIYAGI_RELEASE_REPO:-adrian-erlikhman/miyagi}"
RELEASE_TAG="${MIYAGI_RELEASE_TAG:-mac}"
KEYCHAIN_SERVICE="miyagi-cloud-admin"

JSON=0
FIXTURE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --json) JSON=1 ;;
    --fixture) shift; FIXTURE="${1:-}"; [ -d "$FIXTURE" ] || { echo "beta-funnel: --fixture needs a directory" >&2; exit 2; } ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "beta-funnel: unknown argument $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

command -v jq >/dev/null 2>&1 || { echo "beta-funnel: jq is required" >&2; exit 2; }
if [ -z "$FIXTURE" ]; then command -v curl >/dev/null 2>&1 || { echo "beta-funnel: curl is required" >&2; exit 2; }; fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/beta-funnel.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
NOTES="$TMP/notes"; : >"$NOTES"
note() { printf '%s\n' "$*" >>"$NOTES"; }

NOW="${BETA_FUNNEL_NOW:-$(date +%s)}"

# --- credentials (held in variables, only ever passed to curl through stdin config) -------------------------------
ADMIN_TOKEN="${MIYAGI_ADMIN_TOKEN:-}"
if [ -z "$ADMIN_TOKEN" ] && [ -z "$FIXTURE" ] && command -v security >/dev/null 2>&1; then
  ADMIN_TOKEN="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -w 2>/dev/null || true)"
fi
SB_URL="${SUPABASE_URL:-}"; SB_URL="${SB_URL%/}"
SB_KEY="${SUPABASE_SERVICE_ROLE_KEY:-}"

# Strip CR/LF (a pasted or keychain value often ends in a newline); refuse anything still holding a control
# character (it could inject extra lines into the curl config we feed on stdin).
clean_secret() { # clean_secret VALUE LABEL -> prints the cleaned value, or nothing (and a note) if unusable
  local v
  v="$(printf '%s' "$1" | tr -d '\r\n')" || true
  if [ -n "$(printf '%s' "$v" | LC_ALL=C tr -d '[:print:]' || true)" ]; then
    note "$2 ignored: it contains control characters"; return 0
  fi
  printf '%s' "$v"
}
ADMIN_TOKEN="$(clean_secret "$ADMIN_TOKEN" "admin token")"
SB_KEY="$(clean_secret "$SB_KEY" "SUPABASE_SERVICE_ROLE_KEY")"

# curl config line escaping: backslash and double quote.
cfg_esc() { local s="$1"; s="${s//\\/\\\\}"; printf '%s' "${s//\"/\\\"}"; }

# --- cloud admin calls --------------------------------------------------------------------------------------------
CLOUD_DEAD=""
# cloud_get NAME PATH: saves JSON to $TMP/NAME.json, returns 0 on success.
cloud_get() {
  local name="$1" path="$2" out="$TMP/$1.json" code
  if [ -n "$FIXTURE" ]; then
    if [ -f "$FIXTURE/$name.json" ] && jq -e . "$FIXTURE/$name.json" >"$out" 2>/dev/null; then return 0; fi
    note "cloud $path: no fixture $name.json, skipped"; return 1
  fi
  [ -n "$CLOUD_DEAD" ] && return 1
  code="$(printf 'header = "X-Admin-Token: %s"\n' "$(cfg_esc "$ADMIN_TOKEN")" |
    curl -sS -K - --max-time 25 -o "$out" -w '%{http_code}' "$CLOUD_URL$path" 2>/dev/null)" || true
  case "$code" in [0-9][0-9][0-9]) ;; *) code="000" ;; esac   # curl failed before any status: empty or odd
  if [ "$code" = "200" ] && jq -e . "$out" >/dev/null 2>&1; then return 0; fi
  case "$code" in
    401|403) CLOUD_DEAD="the admin token was rejected (HTTP $code); stopped to avoid the 5-failure lockout" ;;
    429) CLOUD_DEAD="the cloud rate-limited or locked out this IP (HTTP 429); try again in an hour" ;;
    503) CLOUD_DEAD="admin is disabled on the cloud (HTTP 503: ADMIN_TOKEN too weak or unset)" ;;
    000) CLOUD_DEAD="the cloud was unreachable ($CLOUD_URL)" ;;
    *) CLOUD_DEAD="unexpected answer from $path (HTTP $code)" ;;
  esac
  note "cloud lines skipped: $CLOUD_DEAD"
  rm -f "$out"
  return 1
}

CLOUD_OK=0
if [ -n "$FIXTURE" ] || [ -n "$ADMIN_TOKEN" ]; then CLOUD_OK=1
else note "cloud lines skipped: no admin token (set MIYAGI_ADMIN_TOKEN or add keychain item '$KEYCHAIN_SERVICE'; see docs/BETA-FUNNEL.md)"; fi

# Funnel windows: 1d, 7d, all; plus 14d only to derive the previous week for week-over-week growth.
if [ "$CLOUD_OK" = 1 ]; then
  cloud_get funnel_1d "/admin/funnel?days=1" || true
  cloud_get funnel_7d "/admin/funnel?days=7" || true
  cloud_get funnel_14d "/admin/funnel?days=14" || true
  cloud_get funnel_all "/admin/funnel" || true
  cloud_get usage "/admin/usage?days=365" || true
fi

# --- Supabase (count only; response bodies never reach the terminal) -----------------------------------------------
# sb_curl OUTFILE HDRFILE [curl args...] : authenticated request, prints the HTTP status.
sb_curl() {
  local out="$1" hdr="$2" code
  shift 2
  code="$(printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$(cfg_esc "$SB_KEY")" "$(cfg_esc "$SB_KEY")" |
    curl -sS -K - --max-time 25 -o "$out" -D "$hdr" -w '%{http_code}' "$@" 2>/dev/null)" || true
  case "$code" in [0-9][0-9][0-9]) printf '%s' "$code" ;; *) printf 000 ;; esac
}
hdr_value() { { tr -d '\r' <"$1" | awk -F': *' -v k="$2" 'tolower($1)==k {print $2; exit}'; } || true; }

SB_USERS=""
if [ -n "$FIXTURE" ]; then
  if [ -f "$FIXTURE/supabase_users.json" ]; then SB_USERS="$(jq -r '.total // empty' "$FIXTURE/supabase_users.json" 2>/dev/null || true)"; fi
  [ -n "$SB_USERS" ] || note "sign-ins: no fixture supabase_users.json, skipped"
elif [ -n "$SB_URL" ] && [ -n "$SB_KEY" ]; then
  # The body holds user records (emails): the first call discards it (the count is in the header).
  code="$(sb_curl /dev/null "$TMP/sb_users.hdr" "$SB_URL/auth/v1/admin/users?page=1&per_page=1")"
  if [ "$code" = "200" ]; then
    SB_USERS="$(hdr_value "$TMP/sb_users.hdr" x-total-count)"
    if [ -z "$SB_USERS" ]; then  # no total header: count pages of 1000, each body parsed then deleted at once
      n=0; p=1
      while [ "$p" -le 50 ]; do
        c="$(sb_curl "$TMP/sb_page.body" "$TMP/sb_page.hdr" "$SB_URL/auth/v1/admin/users?page=$p&per_page=1000")"
        k=""
        [ "$c" = "200" ] && k="$(jq '.users | length' "$TMP/sb_page.body" 2>/dev/null || true)"
        rm -f "$TMP/sb_page.body"
        case "$k" in ''|*[!0-9]*) n=""; break ;; esac
        n=$((n + k))
        [ "$k" -lt 1000 ] && break
        p=$((p + 1))
      done
      SB_USERS="$n"
    fi
  else note "sign-ins: Supabase answered HTTP $code, skipped"; fi
else
  note "sign-ins: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the Supabase count, skipped"
fi
case "$SB_USERS" in ''|*[!0-9]*) SB_USERS="" ;; esac

WAITLIST=""
if [ -n "$FIXTURE" ]; then
  if [ -f "$FIXTURE/waitlist_count.txt" ]; then WAITLIST="$(tr -dc 0-9 <"$FIXTURE/waitlist_count.txt")"; fi
elif [ -n "$SB_URL" ] && [ -n "$SB_KEY" ]; then
  code="$(sb_curl /dev/null "$TMP/wl.hdr" -I -H 'Prefer: count=exact' "$SB_URL/rest/v1/waitlist?select=*")"
  case "$code" in
    200|206) WAITLIST="$(hdr_value "$TMP/wl.hdr" content-range | awk -F/ '{print $2}')" ;;
    404) : ;;  # no waitlist table (PostgREST PGRST205): quietly absent
    *) note "waitlist: Supabase answered HTTP $code, skipped" ;;
  esac
fi
case "$WAITLIST" in ''|*[!0-9]*) WAITLIST="" ;; esac

# --- downloads ----------------------------------------------------------------------------------------------------
DL='null'
if [ -n "$FIXTURE" ]; then
  [ -f "$FIXTURE/release.json" ] && DL="$(jq -c . "$FIXTURE/release.json" 2>/dev/null || echo null)"
  [ "$DL" = null ] && note "downloads: no fixture release.json, skipped"
elif command -v gh >/dev/null 2>&1; then
  DL="$(gh release view "$RELEASE_TAG" -R "$RELEASE_REPO" --json assets 2>/dev/null | jq -c . 2>/dev/null || true)"
  [ -n "$DL" ] || { DL=null; note "downloads: gh release view $RELEASE_TAG -R $RELEASE_REPO failed (gh auth?), skipped"; }
else note "downloads: gh not installed, skipped"; fi

# --- assemble one report object -----------------------------------------------------------------------------------
fj() { if [ -f "$TMP/$1.json" ]; then cat "$TMP/$1.json"; else echo null; fi; }
jq -n \
  --argjson now "$NOW" \
  --argjson dl "$DL" \
  --arg sb "$SB_USERS" --arg wl "$WAITLIST" \
  --argjson f1 "$(fj funnel_1d)" --argjson f7 "$(fj funnel_7d)" --argjson f14 "$(fj funnel_14d)" --argjson fall "$(fj funnel_all)" \
  --argjson usage "$(fj usage)" \
  --rawfile notes "$NOTES" '
  def steps: if . == null then null else ((.steps // []) | map({name, installs, share})) end;
  def win: if . == null then null else {installs, steps: steps} end;
  def reached($n): if . == null then null else ([(.steps // [])[] | select(.name == $n) | .installs][0] // 0) end;
  # Installs older than the funnel retention (store.funnel_report: pruned_totals, per step) belong to "all time":
  # add them to the all-time window so it is not silently short.
  def with_pruned($pr): if . == null then null
    else .steps |= ((. // []) | map(.installs += ($pr[.name] // 0))) | .installs = ((.installs // 0) + ($pr.first_launch // 0)) end;
  def pct($a; $b): if $a == null or $b == null or $b == 0 then null else (($a - $b) / $b * 100 | . * 10 | round / 10) end;
  def wow($now7; $prev): {this_week: $now7, prev_week: $prev, pct: pct($now7; $prev)};
  def ndays($n): ($now - $n * 86400) | strftime("%Y-%m-%d");

  ($f7 | reached("first_launch")) as $l7
  | ($f14 | reached("first_launch")) as $l14
  | ($f7 | reached("lesson_finished")) as $d7
  | ($f14 | reached("lesson_finished")) as $d14
  | (($fall // {}) | (.pruned_totals // {}) | if type == "object" then . else {} end) as $pr
  | ($fall | reached("lesson_finished")) as $dlive
  | (if $dlive == null then null else $dlive + ($pr.lesson_finished // 0) end) as $dall
  | (if $usage == null then null else $usage.total.usd end) as $usd_all
  | (if $usage == null then null else ([($usage.by_day // [])[] | select(.day > ndays(7)) | .usd] | add // 0) end) as $usd7
  | (if $usage == null then null else ([($usage.by_day // [])[] | select(.day > ndays(14) and .day <= ndays(7)) | .usd] | add // 0) end) as $usd_prev7
  | {
      generated_at: ($now | todate),
      downloads: (if $dl == null then null else
        ([($dl.assets // [])[] | select(.name | test("\\.dmg$"; "i"))] ) as $d
        | {dmg_total: ($d | map(.downloadCount) | add // 0), assets: ($d | map({name, count: .downloadCount}))} end),
      signins: {
        supabase_users: (if $sb == "" then null else ($sb | tonumber) end),
        installs_linked: ($fall.installs_linked? // null),
        installs_minted: ($fall.installs_minted? // null)
      },
      waitlist: (if $wl == "" then null else ($wl | tonumber) end),
      funnel: {"1d": ($f1 | win), "7d": ($f7 | win), "all": ($fall | win | with_pruned($pr))},
      finished_lessons: {"1d": ($f1 | reached("lesson_finished")), "7d": $d7, "all": $dall},
      spend: {
        usd_total: $usd_all, usd_7d: $usd7,
        usd_today: ($usage.usd_today? // null),
        usd_per_finished_lesson: (if $usd_all == null or $dlive == null or $dlive == 0 then null else ($usd_all / $dlive * 10000 | round / 10000) end),
        note: "proxy estimate, all installs (not only opted-in). usd covers the last 365 days; per-lesson divides it by finished lessons still in the live funnel (pruned installs excluded), so both sides cover roughly the same recent window (usage 365d, funnel retention 400d)"
      },
      wow: {
        new_installs: wow($l7; (if $l7 == null or $l14 == null then null else $l14 - $l7 end)),
        finished_lessons: wow($d7; (if $d7 == null or $d14 == null then null else $d14 - $d7 end)),
        usd: wow($usd7; $usd_prev7)
      },
      notes: ($notes | split("\n") | map(select(length > 0)))
    }' >"$TMP/report.json" || { echo "beta-funnel: failed to build the report" >&2; exit 1; }

if [ "$JSON" = 1 ]; then jq . "$TMP/report.json"; exit 0; fi

# --- text block ---------------------------------------------------------------------------------------------------
jq -r '
  def lpad($n): tostring as $s | ([range(0; $n - ($s | length))] | map(" ") | join("")) + $s;
  def rpad($n): tostring as $s | $s + ([range(0; $n - ($s | length))] | map(" ") | join(""));
  def num: if . == null then "n/a" else tostring end;
  def usd: if . == null then "n/a" else "$" + ((. * 100 | round) as $c | "\($c / 100 | floor).\(($c % 100) | tostring | if length < 2 then "0" + . else . end)") end;
  def usd4: if . == null then "n/a" else "$" + tostring end;
  def sgn: if . >= 0 then "+" else "" end;
  def growth: if .this_week == null then "n/a"
              elif .pct == null then "\(.this_week) vs \(.prev_week | num) (no baseline)"
              else "\(.this_week) vs \(.prev_week) (\(.pct | sgn)\(.pct)%)" end;
  def stepcount($w; $name): (.funnel[$w] // null) | if . == null then null else ([.steps[] | select(.name == $name) | .installs][0] // 0) end;
  . as $r
  | ["first_launch","signed_in","permissions_granted","lesson_started","step_passed","lesson_finished"] as $names
  | "miyagi beta numbers  (\($r.generated_at))",
    "",
    "Downloads (DMG):   \($r.downloads | if . == null then "n/a" else .dmg_total end)",
    "Sign-ins:          \($r.signins.supabase_users | num) Supabase accounts, \($r.signins.installs_linked | num) installs linked to an account",
    "Waitlist:          \($r.waitlist | num)",
    "",
    "Funnel (opted-in installs, by first-launch window)",
    ("  " + ("step" | rpad(22)) + ("1d" | lpad(7)) + ("7d" | lpad(7)) + ("all" | lpad(7)) + ("all %" | lpad(8))),
    ($names[] as $n
      | ($r | stepcount("all"; "first_launch")) as $base
      | ($r | stepcount("all"; $n)) as $a
      | "  " + ($n | rpad(22))
        + (($r | stepcount("1d"; $n)) | num | lpad(7))
        + (($r | stepcount("7d"; $n)) | num | lpad(7))
        + ($a | num | lpad(7))
        + ((if $a == null or ($base // 0) == 0 then "-" else ((($a / $base * 1000 | round) / 10 | tostring) + "%") end) | lpad(8))),
    "",
    "Finished lessons:  \($r.finished_lessons["1d"] | num) (1d)   \($r.finished_lessons["7d"] | num) (7d)   \($r.finished_lessons["all"] | num) (all)",
    "$ spent:           \($r.spend.usd_7d | usd) (7d)   \($r.spend.usd_total | usd) (all, max 365d)   \($r.spend.usd_today | usd) (today)",
    "$ / finished lesson: \($r.spend.usd_per_finished_lesson | usd4)  (spend, max 365d / finished lessons in the live funnel, pruned installs excluded)",
    "",
    "Week over week (last 7d vs the 7d before)",
    "  new installs:      \($r.wow.new_installs | growth)",
    "  finished lessons:  \($r.wow.finished_lessons | growth)",
    "  $ spent:           \($r.wow.usd | if .this_week == null then "n/a" else "\(.this_week | usd) vs \(.prev_week | usd)\(if .pct == null then " (no baseline)" else " (\(.pct | sgn)\(.pct)%)" end)" end)",
    "",
    "Caveats: funnel counts only installs that opted in to usage sharing and signed in; $ is the proxy estimate for",
    "every install, so $ per finished lesson overstates the cost per opted-in lesson.",
    (if ($r.notes | length) > 0 then "", "Skipped:", ($r.notes[] | "  - " + .) else empty end)
' "$TMP/report.json"

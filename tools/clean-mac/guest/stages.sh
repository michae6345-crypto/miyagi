#!/usr/bin/env bash
# Inside the clean VM: download → verify → install → first launch → sign-in redirect → onboarding → permissions.
# tools/clean-mac/run.sh copies this in and runs it over SSH; it can also run by hand in a VM's Terminal:
#
#   bash ~/clean-mac/guest/stages.sh --out ~/clean-mac/out --url <dmg url>      # or --dmg <path>
#        [--browsers safari,chrome,brave,arc] [--stages all|download,verify,...] [--attended]
#
# Stages (in order; --stages picks some):
#   preflight     macOS version, jq, the harness's own grants, and miyagi truly absent (tccutil reset, no userData)
#   download      the DMG from the public link with curl, timed, marked quarantined like a browser download; a Range
#                 probe (206 means a stalled download can resume)
#   verify        codesign --verify --deep --strict, spctl (Notarized Developer ID), syspolicy_check when present
#   install       mount, copy miyagi.app to /Applications the way a drag does (quarantine kept), unmount
#   first-launch  open it, press Gatekeeper's Open, time to the first window
#   signin-probe  for each browser: make it the default, open a public https page that 302s to a loopback listener,
#                 pass when the listener gets the request (the shape of Google sign-in's last hop, MIC-184)
#   onboarding    flows/first-run.json through the login (incl. app-signin: the real Continue with Google opens the
#                 default browser on the Supabase authorize page) and the quick questions
#   permissions   the setup steps from the same flow: every system prompt and pane, word for word, plus the TCC log.
#                 Unattended it stops at the grant (marked manual). --attended waits for a person to grant.
#   state         userData/funnel/state.json milestones, the app's logs, the TCC log; never auth.bin
#
# Writes <out>/results.jsonl (one {stage,id,status,ms,note,shot?} per line), shots/*.png, texts/*.json, tcc.ndjson.
# status: pass | fail | skip | manual. Exit 1 when any line failed.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
BUNDLE_ID="dev.sandhacks.miyagi"
APP_NAME="miyagi"
APP="/Applications/$APP_NAME.app"
USERDATA="$HOME/Library/Application Support/$APP_NAME"
PROBE_PORT="${MIYAGI_CLEAN_PROBE_PORT:-47299}"
# Any public https page that answers a 302 to ?url=. Test-only: it sees a loopback URL with a fake code, nothing else.
REDIRECTOR="${MIYAGI_CLEAN_REDIRECTOR:-https://httpbin.org/redirect-to?url=}"
FLOW="$ROOT/flows/first-run.json"

OUT=""; URL=""; DMG=""; BROWSERS="safari,chrome,brave,arc"; STAGES="all"; ATTENDED=0
ARGS=("$@")
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift ;;
    --url) URL="$2"; shift ;;
    --dmg) DMG="$2"; shift ;;
    --browsers) BROWSERS="$2"; shift ;;
    --stages) STAGES="$2"; shift ;;
    --attended) ATTENDED=1 ;;
    *) echo "[stages] unknown option: $1" >&2; exit 3 ;;
  esac
  shift
done
[ -n "$OUT" ] || { echo "[stages] --out is required" >&2; exit 3; }

# UI scripting, screencapture and `open` need the logged-in GUI session, not SSH's. Re-run there once (needs the
# passwordless sudo make-golden.sh sets up). The tty stays, so --attended can still read Enter.
if [ -z "${MIYAGI_CLEAN_IN_GUI:-}" ] && [ -n "${SSH_CONNECTION:-}" ]; then
  exec sudo launchctl asuser "$(id -u)" sudo -u "$(id -un)" MIYAGI_CLEAN_IN_GUI=1 HOME="$HOME" bash "$0" "${ARGS[@]}"
fi

mkdir -p "$OUT/shots" "$OUT/texts" "$OUT/logs"
RESULTS="$OUT/results.jsonl"
: >"$RESULTS"
FAILED=0

now_ms() { perl -MTime::HiRes=time -e 'printf "%d", time*1000'; }
say() { echo "[stages] $*"; }
# rec <stage> <id> <status> <ms> <note> [shot]
rec() {
  jq -nc --arg stage "$1" --arg id "$2" --arg status "$3" --argjson ms "${4:-0}" --arg note "$5" --arg shot "${6:-}" \
    '{stage:$stage,id:$id,status:$status,ms:$ms,note:$note} + (if $shot == "" then {} else {shot:$shot} end)' >>"$RESULTS"
  [ "$3" = fail ] && FAILED=1
  say "$1/$2: $3 ${5:+($5)}"
}
want() { [ "$STAGES" = all ] || case ",$STAGES," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }
ui() { osascript -l JavaScript "$HERE/ui.js" "$@" 2>/dev/null; }
shot() { local f; f="shots/$(printf '%03d' "$SHOTN")-$1.png"; SHOTN=$((SHOTN + 1)); screencapture -x "$OUT/$f" 2>/dev/null && echo "$f"; }
SHOTN=1

# ---- preflight ---------------------------------------------------------------------------------------------------
stage_preflight() {
  local v; v="$(sw_vers -productVersion)"
  case "$v" in 27.[3-9]*|27.[1-9][0-9]*|2[8-9].*) rec preflight macos pass 0 "macOS $v" ;;
    *) rec preflight macos fail 0 "macOS $v: MIC-193 needs 27.3 or later (the Accessibility split)" ;; esac
  command -v jq >/dev/null || { echo "[stages] no jq (macOS 15+ ships /usr/bin/jq)" >&2; exit 3; }
  if ui texts Finder >/dev/null; then rec preflight harness-ax pass 0 "the harness can read the UI"
  else rec preflight harness-ax fail 0 "the harness has no Accessibility: grant it in the golden VM (make-golden.sh)"; fi
  if screencapture -x "$OUT/logs/probe.png" 2>/dev/null && [ -s "$OUT/logs/probe.png" ]; then rec preflight harness-screen pass 0 ""
  else rec preflight harness-screen fail 0 "the harness can't take screenshots: grant Screen Recording in the golden VM"; fi
  rm -f "$OUT/logs/probe.png"
  # A truly new learner: no app, no settings folder, no TCC rows for miyagi (a no-op on a fresh clone; it guards
  # against a golden VM that was ever used to open miyagi).
  if [ -e "$APP" ] || [ -e "$USERDATA" ]; then
    rec preflight absent fail 0 "miyagi was already on this VM: the golden image is dirty, remake it"
  else
    rec preflight absent pass 0 "no miyagi.app, no userData"
  fi
  tccutil reset All "$BUNDLE_ID" >/dev/null 2>&1
  rec preflight tcc-reset pass 0 "tccutil reset All $BUNDLE_ID"
}

# ---- download ----------------------------------------------------------------------------------------------------
DMG_PATH="$HOME/Downloads/Miyagi-Mac.dmg"
stage_download() {
  if [ -n "$DMG" ]; then
    cp "$DMG" "$DMG_PATH"
    rec download source skip 0 "candidate DMG copied in (not the public link)"
  else
    local t0 t1 code size
    t0=$(now_ms)
    code="$(curl -sS -L --retry 2 -o "$DMG_PATH" -w '%{http_code} %{size_download} %{speed_download}' "$URL" 2>"$OUT/logs/curl.err")"
    t1=$(now_ms)
    size="$(echo "$code" | awk '{print $2}')"
    case "$code" in 200*) rec download fetch pass $((t1 - t0)) "$(echo "$code" | awk '{printf "%.1f MB at %.1f MB/s", $2/1e6, $3/1e6}')" ;;
      *) rec download fetch fail $((t1 - t0)) "HTTP $code: $(head -c 200 "$OUT/logs/curl.err")"; return ;; esac
    local range; range="$(curl -sS -L -r 1048576-1049599 -o /dev/null -w '%{http_code}' "$URL" 2>/dev/null)"
    [ "$range" = 206 ] && rec download range pass 0 "Range answered 206: a stalled download can resume" \
      || rec download range fail 0 "Range answered $range: a stalled download restarts from zero"
    [ "${size%.*}" -gt 50000000 ] 2>/dev/null || rec download size fail 0 "only $size bytes: not the real DMG?"
  fi
  # curl doesn't quarantine; a browser does. Mark it the way Safari would, so Gatekeeper treats it as downloaded.
  xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$DMG_PATH"
  rec download quarantine pass 0 "marked as a Safari download"
}

# ---- verify ------------------------------------------------------------------------------------------------------
MNT=""
mount_dmg() {
  MNT="$(hdiutil attach -nobrowse -readonly -noautoopen "$DMG_PATH" 2>/dev/null | awk -F'\t' '/\/Volumes\//{print $NF; exit}')"
  [ -n "$MNT" ]
}
stage_verify() {
  mount_dmg || { rec verify mount fail 0 "hdiutil attach failed"; return; }
  local src; src="$(ls -d "$MNT"/*.app 2>/dev/null | head -1)"
  [ -n "$src" ] || { rec verify app fail 0 "no .app in the DMG"; return; }
  if codesign --verify --deep --strict "$src" >"$OUT/logs/codesign.txt" 2>&1; then rec verify codesign pass 0 ""
  else rec verify codesign fail 0 "$(tail -2 "$OUT/logs/codesign.txt" | tr '\n' ' ')"; fi
  spctl -a -vvv -t exec "$src" >"$OUT/logs/spctl.txt" 2>&1
  if grep -q "source=Notarized Developer ID" "$OUT/logs/spctl.txt"; then rec verify notarized pass 0 "Notarized Developer ID"
  else rec verify notarized fail 0 "$(tr '\n' ' ' <"$OUT/logs/spctl.txt" | head -c 300)"; fi
  if command -v syspolicy_check >/dev/null; then
    if syspolicy_check distribution "$src" >"$OUT/logs/syspolicy_check.txt" 2>&1; then rec verify syspolicy pass 0 ""
    else rec verify syspolicy fail 0 "$(tail -3 "$OUT/logs/syspolicy_check.txt" | tr '\n' ' ')"; fi
  fi
}

# ---- install -----------------------------------------------------------------------------------------------------
stage_install() {
  [ -n "$MNT" ] || mount_dmg || { rec install mount fail 0 "hdiutil attach failed"; return; }
  local src t0; src="$(ls -d "$MNT"/*.app | head -1)"; t0=$(now_ms)
  ditto "$src" "$APP" || { rec install copy fail 0 "ditto to /Applications failed"; return; }
  # Finder carries the quarantine over on a drag; make sure the copy has it so first launch meets Gatekeeper.
  xattr -p com.apple.quarantine "$APP" >/dev/null 2>&1 \
    || xattr -w com.apple.quarantine "$(xattr -p com.apple.quarantine "$DMG_PATH")" "$APP"
  rec install copy pass $(($(now_ms) - t0)) "$(du -sh "$APP" | cut -f1) in /Applications"
  hdiutil detach -quiet "$MNT" && MNT=""
}

# ---- first launch ------------------------------------------------------------------------------------------------
stage_first_launch() {
  [ -d "$APP" ] || { rec first-launch open fail 0 "not installed"; return; }
  local t0 r; t0=$(now_ms)
  open "$APP"
  r="$(ui agent-click Open 30)"
  if echo "$r" | jq -e .ok >/dev/null 2>&1; then rec first-launch gatekeeper pass "$(echo "$r" | jq .ms)" "pressed Open in $(echo "$r" | jq -r .process)"
  else rec first-launch gatekeeper fail 0 "no Gatekeeper dialog with Open (notarized apps still show one on first open)"; fi
  rec first-launch gatekeeper-shot pass 0 "" "$(shot gatekeeper)"
  r="$(ui window "$APP_NAME" 120)"
  if echo "$r" | jq -e .ok >/dev/null 2>&1; then rec first-launch first-window pass $(($(now_ms) - t0)) "from open to the first window"
  else rec first-launch first-window fail $(($(now_ms) - t0)) "no window in 120 s"; fi
  ui dialogs >"$OUT/texts/after-launch-dialogs.json"
  rec first-launch shot pass 0 "" "$(shot first-window)"
}

# ---- sign-in redirect probe (MIC-184) ----------------------------------------------------------------------------
browser_app() {
  case "$1" in safari) echo Safari ;; chrome) echo "Google Chrome" ;; brave) echo "Brave Browser" ;; arc) echo Arc ;; *) echo "$1" ;; esac
}
browser_bundle() {
  case "$1" in safari) echo com.apple.Safari ;; chrome) echo com.google.Chrome ;; brave) echo com.brave.Browser ;;
    arc) echo company.thebrowser.Browser ;; esac
}
DEFAULT_BROWSER=safari
set_default_browser() {
  DEFAULT_BROWSER="$1"
  # NSWorkspace asks the person to confirm with a system dialog; the harness presses its "Use …" button.
  osascript -l JavaScript -e "ObjC.import('AppKit');
    const ws = \$.NSWorkspace.sharedWorkspace;
    const url = ws.URLForApplicationWithBundleIdentifier('$(browser_bundle "$1")');
    ws.setDefaultApplicationAtURLToOpenURLsWithSchemeCompletionHandler(url, 'http', null);
    delay(1);" >/dev/null 2>&1
  # shellcheck disable=SC1111  # the dialog's button really has curly quotes: Use “Brave Browser”
  ui agent-click "Use “$(browser_app "$1")”" 8 >/dev/null || true
}
stage_signin_probe() {
  local b IFS=,
  for b in $BROWSERS; do
    local app; app="$(browser_app "$b")"
    if ! osascript -e "id of application \"$app\"" >/dev/null 2>&1; then rec signin-probe "$b" skip 0 "$app isn't installed in the golden VM"; continue; fi
    set_default_browser "$b"
    local hit="$OUT/logs/probe-$b.txt"; rm -f "$hit"
    # One-shot loopback listener on the same host the app uses (127.0.0.1); it saves the request line.
    ( printf 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nprobe ok\r\n' \
        | nc -l 127.0.0.1 "$PROBE_PORT" | head -1 >"$hit" ) &
    local nc_pid=$! t0; t0=$(now_ms)
    sleep 0.5
    open "${REDIRECTOR}http%3A%2F%2F127.0.0.1%3A${PROBE_PORT}%2Fauth%2Fcallback%3Fstate%3Dprobe%26code%3Dprobe"
    local i
    for i in $(seq 1 60); do [ -s "$hit" ] && break; sleep 0.5; done
    local s; s="$(shot "probe-$b")"
    if [ -s "$hit" ] && grep -q "GET /auth/callback?state=probe" "$hit"; then
      rec signin-probe "$b" pass $(($(now_ms) - t0)) "public https → 127.0.0.1 redirect reached the app's side" "$s"
    else
      ui texts "$app" >"$OUT/texts/probe-$b.json"
      rec signin-probe "$b" fail $(($(now_ms) - t0)) "the loopback never got the redirect in 30 s: a block or prompt? see the shot" "$s"
    fi
    kill "$nc_pid" 2>/dev/null; pkill -f "nc -l 127.0.0.1 $PROBE_PORT" 2>/dev/null
    osascript -e "quit app \"$app\"" >/dev/null 2>&1
  done
  # The real Continue with Google (onboarding flow) then opens in the first browser listed.
  set_default_browser "${BROWSERS%%,*}"
}

# ---- the flow (onboarding, app-signin, permissions) --------------------------------------------------------------
TCC_PID=""
start_tcc_log() {
  log stream --style ndjson --level debug --predicate 'subsystem == "com.apple.TCC" OR process == "tccd"' \
    >"$OUT/tcc.ndjson" 2>/dev/null &
  TCC_PID=$!
}
run_flow() {
  local only="$1" n i proc
  proc="$(jq -r .process "$FLOW")"
  n="$(jq '.steps | length' "$FLOW")"
  for i in $(seq 0 $((n - 1))); do
    local s id what stage opt note timeout name text r t0 waitfor expect
    s="$(jq -c ".steps[$i]" "$FLOW")"
    id="$(echo "$s" | jq -r .id)"; what="$(echo "$s" | jq -r .do)"
    stage="$(echo "$s" | jq -r '.stage // "onboarding"')"; opt="$(echo "$s" | jq -r '.optional // false')"
    note="$(echo "$s" | jq -r '.note // ""')"; timeout="$(echo "$s" | jq -r '.timeout // 30')"
    name="$(echo "$s" | jq -r '.name // ""')"; text="$(echo "$s" | jq -r '.text // ""')"
    waitfor="$(echo "$s" | jq -r '.wait // 0')"; expect="$(echo "$s" | jq -r '.expect // ""')"
    # app-signin rides along with onboarding; permissions is its own stage.
    case "$only" in
      onboarding) [ "$stage" = permissions ] && continue; [ "$stage" = app-signin ] && ! want app-signin && [ "$STAGES" != all ] && continue ;;
      permissions) [ "$stage" = permissions ] || continue ;;
    esac
    [ "$waitfor" != 0 ] && sleep "$waitfor"
    t0=$(now_ms)
    case "$what" in
      window) r="$(ui window "$proc" "$timeout")" ;;
      click) r="$(ui click "$proc" "$name" "$timeout")" ;;
      agent-click) r="$(ui agent-click "$name" "$timeout")" ;;
      wait) r="$(ui wait "$proc" "$text" "$timeout")" ;;
      activate) osascript -e "tell application \"$APP_NAME\" to activate" >/dev/null 2>&1; r='{"ok":true}' ;;
      texts) ui texts "$proc" >"$OUT/texts/$id.json"; r='{"ok":true}' ;;
      dialogs) ui dialogs >"$OUT/texts/$id.json"; r='{"ok":true}'; note="${note:+$note: }$(jq -r '[.dialogs[] | .process + ": " + (.texts | join(" / "))] | join(" ;; ")' "$OUT/texts/$id.json" | head -c 600)" ;;
      pane) r="$(osascript -e 'tell application "System Settings" to get id of current pane' 2>/dev/null)"
            note="${note:+$note: }${r:-no pane read}"; r='{"ok":true}' ;;
      front-url)
        local b; b="$(browser_app "$DEFAULT_BROWSER")"
        r="$(ui front-url "$b")"
        if echo "$r" | jq -e .ok >/dev/null 2>&1 && ! grep -Eq "$expect" <<<"$(echo "$r" | jq -r .url)"; then
          r="$(echo "$r" | jq -c '.ok=false')"
        fi
        note="${note:+$note: }$(echo "$r" | jq -r '.url // .error' | sed 's/[?#].*//')" ;;
      shot) rec "$stage" "$id" pass 0 "" "$(shot "$id")"; continue ;;
      manual)
        if [ "$ATTENDED" = 1 ]; then
          say "YOUR TURN: $note"
          say "Do it in the VM window, then press Enter here. Screenshots every 3 s until then."
          ( while :; do screencapture -x "$OUT/shots/attended-$(date +%H%M%S).png" 2>/dev/null; sleep 3; done ) &
          local loop=$!
          read -r _ </dev/tty
          kill "$loop" 2>/dev/null
          rec "$stage" "$id" manual $(($(now_ms) - t0)) "a person did it: $note" "$(shot "$id-done")"
        else
          rec "$stage" "$id" manual 0 "stopped here, needs a person: $note"
          return 0
        fi
        continue ;;
      *) r='{"ok":false,"error":"unknown step"}' ;;
    esac
    if echo "$r" | jq -e .ok >/dev/null 2>&1; then rec "$stage" "$id" pass $(($(now_ms) - t0)) "$note"
    elif [ "$opt" = true ]; then rec "$stage" "$id" skip $(($(now_ms) - t0)) "optional, not shown: ${name:-$text}"
    else
      ui texts "$proc" >"$OUT/texts/$id-miss.json"
      rec "$stage" "$id" fail $(($(now_ms) - t0)) "${name:-$text} not found${note:+ ($note)}" "$(shot "$id-miss")"
      return 1
    fi
  done
}

stage_permissions() {
  run_flow permissions || return
  # After the grant (attended only): what macOS and the app now say.
  if [ "$ATTENDED" = 1 ]; then
    ui dialogs >"$OUT/texts/after-grant-dialogs.json"
    rec permissions after shot 0 "" "$(shot after-grant)"
  fi
}

# ---- state -------------------------------------------------------------------------------------------------------
stage_state() {
  if [ -f "$USERDATA/funnel/state.json" ]; then
    cp "$USERDATA/funnel/state.json" "$OUT/funnel-state.json"
    rec state funnel pass 0 "milestones: $(jq -r '.at | keys | join(", ")' "$OUT/funnel-state.json")"
  else
    rec state funnel fail 0 "no userData/funnel/state.json (did the app start its main features?)"
  fi
  ls -la "$USERDATA" >"$OUT/logs/userdata-ls.txt" 2>&1
  # Logs only. Never auth.bin, prefs or keys.
  find "$USERDATA" "$HOME/Library/Logs/$APP_NAME" -maxdepth 2 -name '*.log' -size -20M -exec cp {} "$OUT/logs/" \; 2>/dev/null
  log show --last 30m --style ndjson --predicate "process == \"$APP_NAME\" OR subsystem == \"com.apple.TCC\"" \
    >"$OUT/logs/unified-30m.ndjson" 2>/dev/null
  rec state logs pass 0 "$(ls "$OUT/logs" | wc -l | tr -d ' ') files"
}

# ---- run ---------------------------------------------------------------------------------------------------------
want preflight && stage_preflight
start_tcc_log
want download && stage_download
want verify && stage_verify
want install && stage_install
want first-launch && stage_first_launch
want signin-probe && stage_signin_probe
if want onboarding || want app-signin; then
  osascript -e "tell application \"$APP_NAME\" to activate" >/dev/null 2>&1
  run_flow onboarding
fi
want permissions && stage_permissions
want state && stage_state
[ -n "$TCC_PID" ] && kill "$TCC_PID" 2>/dev/null
[ -n "$MNT" ] && hdiutil detach -quiet "$MNT"
exit $FAILED

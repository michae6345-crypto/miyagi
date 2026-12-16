#!/usr/bin/env bash
# Test a PR (or a branch) the way it would land: merged onto the latest origin/main, in a fresh worktree.
#
#   tools/test-pr.sh 338                   # PR #338
#   tools/test-pr.sh adrian/mic-107-x      # a branch on origin ("origin/" in front is fine)
#   tools/test-pr.sh 338 --comment         # also post a 5-line summary on the PR (gh pr comment)
#   tools/test-pr.sh 338 --keep            # keep the worktree even when everything passed
#
# 1. Fetches origin/main and the head: `git fetch origin pull/<N>/head` for a PR, origin/<branch> for a branch.
# 2. Makes .claude/worktrees/test-<id> (in the main checkout) at origin/main and merges the head into it. A conflict
#    stops here, with the conflicting files.
# 3. Links app/node_modules to the adrian-ui worktree's, as hourly-ship.sh does. Never runs npm install. Warns when
#    app/package.json's dependencies differ from main's, or one of them isn't in the shared node_modules.
# 4. Runs the suites one at a time under nice -n 10, with no model keys in the environment:
#      typecheck         npm run typecheck in app/
#      app tests         node --test test/*.test.ts in app/, the command hourly-ship.sh and app-ci run
#      engine tests      python -m pytest server, as engine-ci.yml runs it (screencapture live test deselected)
#      vscode-ext tests  npm test in vscode-ext/, when its package.json has a test script
# 5. Writes ~/miyagi/state/pr-tests/<id>.md (sha tested, pass/fail per suite, failing test names). Full logs go to
#    ~/miyagi/state/pr-tests/<id>.logs/.
# 6. Removes the worktree, unless a suite failed or --keep was passed.
#
# Exit code: 0 every suite passed, 1 a suite failed, 2 the head doesn't merge onto main, 3 setup error.
#
# The engine's Python is engine-ci.yml's environment: Python 3.12 (the app bundles 3.12 too) with
# `server[dev,tiger]` and pytest-timeout==2.4.0. It lives in its own venv, ~/miyagi/state/pr-tests/.venv, made with
# uv on first use and synced again when server/pyproject.toml changes (from uv's cache first, the network only when
# the cache misses). MIYAGI_TEST_PYTHON=/path/to/python uses another interpreter instead.
# Runs on macOS's bash 3.2: no associative arrays, no mapfile.
#
# On Linux (cloud sessions, CI) there is no adrian-ui worktree: point MIYAGI_NODE_MODULES at an app/node_modules
# installed for main, e.g. `MIYAGI_NODE_MODULES=~/miyagi/app/node_modules tools/test-pr.sh 338`. The suites run
# under caffeinate only where it exists (macOS).
set -o pipefail

GH_REPO="${MIYAGI_GH_REPO:-michae6345-crypto/miyagi}"
STATE="${MIYAGI_PR_TESTS_DIR:-$HOME/miyagi/state/pr-tests}"
ENGINE_PY_VERSION="3.12"
PYTEST_TIMEOUT_PIN="pytest-timeout==2.4.0"
SCREEN_LIVE_TEST="server/screen/tests/test_capture.py::test_screencapture_backend_live"
NO_KEYS=(-u ANTHROPIC_API_KEY -u GEMINI_API_KEY -u GOOGLE_API_KEY -u OPENAI_API_KEY)

say() { echo "[test-pr] $*"; }
die() { echo "[test-pr] $*" >&2; exit 3; }
usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

TARGET=""; COMMENT=0; KEEP=0
for a in "$@"; do
  case "$a" in
    --comment) COMMENT=1 ;;
    --keep) KEEP=1 ;;
    -h|--help) usage 0 ;;
    -*) echo "[test-pr] unknown option: $a" >&2; usage 3 ;;
    *) [ -z "$TARGET" ] || { echo "[test-pr] one PR or branch at a time" >&2; usage 3; }; TARGET="$a" ;;
  esac
done
[ -n "$TARGET" ] || usage 3

# The main checkout: the parent of the git dir every worktree shares.
COMMON="$(git -C "$(dirname "$0")" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" \
  || die "run this from inside the miyagi repo"
ROOT="$(dirname "$COMMON")"
NODE_MODULES="${MIYAGI_NODE_MODULES:-$ROOT/.claude/worktrees/adrian-ui/app/node_modules}"
[ -d "$NODE_MODULES" ] || die "no shared node_modules at $NODE_MODULES"

PR=""; BRANCH=""
if [[ "$TARGET" =~ ^#?[0-9]+$ ]]; then
  PR="${TARGET#\#}"; ID="$PR"; LABEL="PR #$PR"
else
  BRANCH="${TARGET#origin/}"
  git check-ref-format --branch "$BRANCH" >/dev/null 2>&1 || die "not a PR number or a branch name: $TARGET"
  ID="$(printf '%s' "$BRANCH" | tr -c 'A-Za-z0-9._-' '-')"; LABEL="branch $BRANCH"
fi

WT="$ROOT/.claude/worktrees/test-$ID"
REPORT="$STATE/$ID.md"
LOGS="$STATE/$ID.logs"
LOCK="$STATE/$ID.lock"
mkdir -p "$STATE"
mkdir "$LOCK" 2>/dev/null || die "another test-pr.sh run for $ID is going (if not, rmdir \"$LOCK\")"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/test-pr.XXXXXX")"
trap 'rm -rf "$TMP"; rmdir "$LOCK" 2>/dev/null' EXIT

remove_worktree() {
  case "$WT" in "$ROOT/.claude/worktrees/test-"?*) ;; *) return 1 ;; esac
  # The link only (rm on a symlink never touches what it points to), then the worktree.
  [ -L "$WT/app/node_modules" ] && rm -f -- "$WT/app/node_modules"
  git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || { rm -rf -- "$WT"; git -C "$ROOT" worktree prune; }
}
on_interrupt() {
  say "interrupted"
  if [ "$KEEP" = 1 ]; then say "worktree kept: $WT"; else remove_worktree; fi
  exit 130
}
trap on_interrupt INT TERM

fmt_time() {
  local s=$1
  if [ "$s" -ge 60 ]; then echo "$((s / 60))m $((s % 60))s"; elif [ "$s" -ge 1 ]; then echo "${s}s"; else echo "<1s"; fi
}
STARTED=$SECONDS

# --- 1. fetch main, then make the worktree --------------------------------------------------------------------------
say "fetching origin/main"
git -C "$ROOT" fetch -q --no-tags origin main || die "git fetch origin main failed"
MAIN_SHA="$(git -C "$ROOT" rev-parse origin/main)"

if [ -e "$WT" ]; then
  git -C "$ROOT" worktree list --porcelain | grep -qxF "worktree $WT" \
    || die "$WT exists and isn't a git worktree: move it away first"
  say "removing the worktree an earlier run kept: $WT"
  remove_worktree || die "couldn't remove $WT"
fi
git -C "$ROOT" worktree prune
git -C "$ROOT" worktree add -q --detach "$WT" "$MAIN_SHA" || die "git worktree add $WT failed"

# --- 2. fetch the head and merge it onto main -----------------------------------------------------------------------
# In the new worktree, so FETCH_HEAD is its own (another checkout fetching at the same time can't swap it).
if [ -n "$PR" ]; then
  say "fetching PR #$PR (pull/$PR/head)"
  git -C "$WT" fetch -q --no-tags origin "pull/$PR/head" || { remove_worktree; die "git fetch origin pull/$PR/head failed (is #$PR a PR on $GH_REPO?)"; }
  HEAD_SHA="$(git -C "$WT" rev-parse FETCH_HEAD)"
  INFO="$(gh pr view "$PR" -R "$GH_REPO" --json title,state,isDraft,headRefName,baseRefName \
            -q '"\(.headRefName)\t\(.state)\(if .isDraft then ", draft" else "" end)\t\(.baseRefName)\t\(.title)"' 2>/dev/null)"
else
  say "fetching origin/$BRANCH"
  git -C "$ROOT" fetch -q --no-tags origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" \
    || { remove_worktree; die "git fetch origin $BRANCH failed (no such branch on origin?)"; }
  HEAD_SHA="$(git -C "$ROOT" rev-parse "origin/$BRANCH")"
  INFO="$(gh pr view "$BRANCH" -R "$GH_REPO" --json number,title,state,isDraft,baseRefName \
            -q '"\(.number)\t\(.state)\(if .isDraft then ", draft" else "" end)\t\(.baseRefName)\t\(.title)"' 2>/dev/null)"
  [ -n "$INFO" ] && PR="$(printf '%s' "$INFO" | cut -f1)"
fi
HEAD_NAME="$(printf '%s' "$INFO" | cut -f1)"; PR_STATE="$(printf '%s' "$INFO" | cut -f2)"
PR_BASE="$(printf '%s' "$INFO" | cut -f3)"; PR_TITLE="$(printf '%s' "$INFO" | cut -f4-)"
[ -n "$BRANCH" ] && HEAD_NAME="$BRANCH"
[ -n "$HEAD_NAME" ] || HEAD_NAME="pull/$PR/head"

WARN=()
[ -n "$PR_BASE" ] && [ "$PR_BASE" != main ] && WARN+=("The PR's base is $PR_BASE, not main. Tested against main anyway.")
git -C "$WT" merge-base --is-ancestor "$HEAD_SHA" "$MAIN_SHA" && WARN+=("The head is already in main: this run tests main itself.")

say "merging ${HEAD_SHA:0:8} onto main ${MAIN_SHA:0:8}"
if ! git -C "$WT" -c user.name=test-pr -c user.email=test-pr@localhost -c commit.gpgsign=false \
       merge -q --no-ff --no-edit -m "test-pr: $LABEL onto main" "$HEAD_SHA" >"$TMP/merge.log" 2>&1; then
  CONFLICTS="$(git -C "$WT" diff --name-only --diff-filter=U)"
  [ -n "$CONFLICTS" ] || CONFLICTS="(no conflicted files: $(head -3 "$TMP/merge.log" | tr '\n' ' '))"
  {
    echo "# test-pr $LABEL: CONFLICT"
    echo
    echo "- Head: ${HEAD_NAME:-?} @ ${HEAD_SHA:0:8}${PR_TITLE:+ ($PR_TITLE)}"
    echo "- Main: origin/main @ ${MAIN_SHA:0:8}"
    echo "- Finished: $(date '+%Y-%m-%d %H:%M %Z')"
    echo
    echo "The head doesn't merge cleanly onto main. No suite ran. Conflicting files:"
    echo
    printf '%s\n' "$CONFLICTS" | sed 's/^/- /'
    echo
    echo "Fix: merge origin/main into the branch (or rebase it), resolve, push, run tools/test-pr.sh again."
  } >"$REPORT"
  say "CONFLICT: ${HEAD_SHA:0:8} doesn't merge onto main ${MAIN_SHA:0:8}. Conflicting files:"
  printf '%s\n' "$CONFLICTS" | sed 's/^/  /'
  if [ "$COMMENT" = 1 ]; then
    if [ -n "$PR" ]; then
      {
        echo "**tools/test-pr.sh: CONFLICT.** Head \`${HEAD_SHA:0:8}\` doesn't merge cleanly onto main \`${MAIN_SHA:0:8}\`. No suite ran."
        echo "- Conflicting files: $(printf '%s\n' "$CONFLICTS" | head -5 | paste -sd ',' - | sed 's/,/, /g')$([ "$(printf '%s\n' "$CONFLICTS" | wc -l)" -gt 5 ] && echo ", and more")"
        echo "- Merge origin/main into the branch (or rebase), resolve, push, and run it again."
      } >"$TMP/comment.md"
      gh pr comment "$PR" -R "$GH_REPO" --body-file "$TMP/comment.md" >/dev/null && say "posted the conflict on PR #$PR" \
        || say "couldn't post on PR #$PR"
    else
      say "no PR for $LABEL: nothing posted"
    fi
  fi
  if [ "$KEEP" = 1 ]; then say "worktree kept, mid-merge: $WT"; else git -C "$WT" merge --abort 2>/dev/null; remove_worktree; fi
  say "report: $REPORT"
  exit 2
fi
TESTED_SHA="$(git -C "$WT" rev-parse HEAD)"
CHANGED="$(git -C "$WT" diff --name-only "$MAIN_SHA" HEAD)"
N_CHANGED="$(printf '%s' "$CHANGED" | grep -c .)"
AREAS="$(printf '%s\n' "$CHANGED" | grep . | sed 's|/.*||' | sort -u | paste -sd ',' - | sed 's/,/, /g')"

# --- 3. node_modules --------------------------------------------------------------------------------------------------
ln -s "$NODE_MODULES" "$WT/app/node_modules" || { remove_worktree; die "couldn't link app/node_modules"; }
git -C "$WT" show "$MAIN_SHA:app/package.json" >"$TMP/main-package.json" 2>/dev/null || echo '{}' >"$TMP/main-package.json"
DEPS_NOTE="$(node -e '
  const fs = require("fs"), path = require("path")
  const [mainPkg, prPkg, nm] = process.argv.slice(1)
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return {} } }
  const pick = (j, keys) => Object.assign({}, ...keys.map((k) => j[k] || {}))
  const all = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
  const a = pick(read(mainPkg), all), b = pick(read(prPkg), all)
  const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort()
  if (changed.length) console.log("app/package.json dependencies differ from main (" +
    changed.map((k) => `${k} ${a[k] || "(none)"} -> ${b[k] || "(removed)"}`).join(", ") +
    "): the shared node_modules may be missing packages.")
  const need = pick(read(prPkg), ["dependencies", "devDependencies"])
  const missing = Object.keys(need).filter((k) => !fs.existsSync(path.join(nm, k, "package.json"))).sort()
  if (missing.length) console.log("Not in the shared node_modules (" + nm + "): " + missing.join(", ") + ".")
' "$TMP/main-package.json" "$WT/app/package.json" "$NODE_MODULES" 2>&1)"
if [ -n "$DEPS_NOTE" ]; then
  while IFS= read -r line; do WARN+=("$line"); say "WARNING: $line"; done <<<"$DEPS_NOTE"
fi

# --- 4. the suites ------------------------------------------------------------------------------------------------------
rm -rf "$LOGS"; mkdir -p "$LOGS"
NAMES=(); RESULTS=(); TIMES=(); NOTES=(); FAILS=()
FAILED_ANY=0

# record <name> <pass|FAIL|skipped> <seconds> <note> <failing names, one per line>
record() {
  NAMES+=("$1"); RESULTS+=("$2"); TIMES+=("$3"); NOTES+=("$4"); FAILS+=("$5")
  [ "$2" = FAIL ] && FAILED_ANY=1
  say "$1: $2${4:+ ($4)}"
}

# Keep the Mac awake while the suites run. caffeinate is macOS-only, so elsewhere run without it.
AWAKE=""
command -v caffeinate >/dev/null 2>&1 && AWAKE="caffeinate -i"

# run <log name> <dir> <command string> [VAR=value ...]: one suite, niced, awake, with no model keys.
run() {
  local log="$LOGS/$1.log" dir="$2" cmd="$3"; shift 3
  # $AWAKE is unquoted on purpose: empty, it vanishes; on a Mac it splits into "caffeinate -i".
  ( cd "$dir" && exec env "${NO_KEYS[@]}" "$@" $AWAKE nice -n 10 bash -c "$cmd" ) >"$log" 2>&1 </dev/null
}

# The spec reporter's closing "failing tests:" list: "test at <file>:<line>:<col>" then "✖ <name> (<time>)".
node_failures() {
  awk '/^✖ failing tests:/ { on = 1; next }
       on && /^test at / { loc = $3; next }
       on && /^✖ / && loc != "" { n = $0; sub(/^✖ /, "", n); sub(/ \([0-9.]+m?s\)$/, "", n); print loc "  " n; loc = "" }' "$1"
}
node_counts() {
  local t f
  t="$(grep -E '^ℹ tests [0-9]+' "$1" | tail -1 | awk '{print $3}')"
  f="$(grep -E '^ℹ fail [0-9]+' "$1" | tail -1 | awk '{print $3}')"
  [ -n "$t" ] || return 0
  if [ -n "$f" ] && [ "$f" != 0 ]; then echo "$t tests, $f failed"; else echo "$t tests"; fi
}

# typecheck
say "typecheck (app/) ..."
t0=$SECONDS
if run typecheck "$WT/app" "npm run -s typecheck"; then
  record typecheck pass $((SECONDS - t0)) "" ""
else
  errs="$(grep -E '\([0-9]+,[0-9]+\): error TS[0-9]+' "$LOGS/typecheck.log" | sed -E 's/: error (TS[0-9]+):.*/ \1/')"
  record typecheck FAIL $((SECONDS - t0)) "$(printf '%s' "$errs" | grep -c .) errors" "$errs"
fi

# app tests: the command in hourly-ship.sh (spec reporter, so the failing tests are listed at the end)
say "app tests (app/test/*.test.ts) ..."
t0=$SECONDS
if run app-tests "$WT/app" "node --import tsx --import ./test/setup.mjs --test --test-force-exit --test-timeout=60000 --test-reporter=spec test/*.test.ts"; then
  record "app tests" pass $((SECONDS - t0)) "$(node_counts "$LOGS/app-tests.log")" ""
else
  record "app tests" FAIL $((SECONDS - t0)) "$(node_counts "$LOGS/app-tests.log")" "$(node_failures "$LOGS/app-tests.log")"
fi

# engine tests: engine-ci.yml's run, in its Python environment
ensure_python() {
  if [ -n "${MIYAGI_TEST_PYTHON:-}" ]; then PY="$MIYAGI_TEST_PYTHON"; return 0; fi
  local venv="$STATE/.venv" want
  PY="$venv/bin/python"
  want="python $ENGINE_PY_VERSION, server/pyproject.toml $(shasum -a 256 <"$WT/server/pyproject.toml" | cut -c1-16) [dev,tiger], $PYTEST_TIMEOUT_PIN"
  if [ ! -x "$PY" ]; then
    command -v uv >/dev/null || { echo "uv isn't installed (https://docs.astral.sh/uv/)"; return 1; }
    uv venv -q --python "$ENGINE_PY_VERSION" "$venv" || return 1
  fi
  [ "$(cat "$venv/.test-pr-deps" 2>/dev/null)" = "$want" ] && return 0
  echo "syncing $venv with server/pyproject.toml [dev,tiger] and $PYTEST_TIMEOUT_PIN"
  local args=(-q --python "$PY" -r "$WT/server/pyproject.toml" --extra dev --extra tiger "$PYTEST_TIMEOUT_PIN")
  uv pip install --offline "${args[@]}" 2>/dev/null || uv pip install "${args[@]}" || return 1
  echo "$want" >"$venv/.test-pr-deps"
}
say "engine tests (pytest server) ..."
t0=$SECONDS
if ! ensure_python >"$LOGS/engine-env.log" 2>&1; then
  record "engine tests" FAIL $((SECONDS - t0)) "no Python env: $(tail -1 "$LOGS/engine-env.log")" "(setup) see $LOGS/engine-env.log"
else
  # A do-nothing `code` first on PATH, as in engine-ci: the tests look for the VS Code CLI, and no test can open it.
  mkdir -p "$TMP/editor-stub"; printf '#!/bin/sh\nexit 0\n' >"$TMP/editor-stub/code"; chmod +x "$TMP/editor-stub/code"
  timeout_flag="--timeout=120"
  "$PY" -c "import pytest_timeout" 2>/dev/null || { timeout_flag=""; WARN+=("$PY has no pytest-timeout: engine tests ran without --timeout=120."); }
  # Offline as in CI: any request past this machine hits a dead proxy and fails, instead of reaching a paid API.
  if run engine-tests "$WT" "\"$PY\" -m pytest server -q -p no:cacheprovider $timeout_flag -ra --deselect $SCREEN_LIVE_TEST" \
       PYTHONUTF8=1 PATH="$TMP/editor-stub:$PATH" \
       HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 ALL_PROXY=http://127.0.0.1:9 NO_PROXY=127.0.0.1,localhost,::1; then
    rc=0
  else
    rc=1
  fi
  summary="$(grep -E '[0-9]+ (passed|failed|error|errors|skipped|deselected)' "$LOGS/engine-tests.log" | tail -1 | sed -E 's/^=+ //; s/ =+$//; s/ in [0-9.]+s.*$//')"
  if [ "$rc" = 0 ]; then
    record "engine tests" pass $((SECONDS - t0)) "$summary" ""
  else
    record "engine tests" FAIL $((SECONDS - t0)) "$summary" \
      "$(grep -E '^(FAILED|ERROR) ' "$LOGS/engine-tests.log" | sed -E 's/^(FAILED|ERROR) ([^ ]+).*/\2/' | sort -u)"
  fi
fi

# vscode-ext tests, when there is a test script
if node -e 'process.exit(require(process.argv[1]).scripts?.test ? 0 : 1)' "$WT/vscode-ext/package.json" 2>/dev/null; then
  say "vscode-ext tests ..."
  t0=$SECONDS
  if run vscode-ext-tests "$WT/vscode-ext" "npm test --silent"; then
    record "vscode-ext tests" pass $((SECONDS - t0)) "$(node_counts "$LOGS/vscode-ext-tests.log")" ""
  else
    record "vscode-ext tests" FAIL $((SECONDS - t0)) "$(node_counts "$LOGS/vscode-ext-tests.log")" "$(node_failures "$LOGS/vscode-ext-tests.log")"
  fi
else
  record "vscode-ext tests" skipped 0 "no test script in vscode-ext/package.json" ""
fi

# --- 5. report ----------------------------------------------------------------------------------------------------------
if [ "$FAILED_ANY" = 1 ]; then VERDICT=FAIL; else VERDICT=PASS; fi
failed_names=""
for i in "${!NAMES[@]}"; do [ "${RESULTS[$i]}" = FAIL ] && failed_names="${failed_names:+$failed_names, }${NAMES[$i]}"; done
if [ "$FAILED_ANY" = 1 ] || [ "$KEEP" = 1 ]; then WT_NOTE="kept at $WT"; else WT_NOTE="removed"; fi
{
  echo "# test-pr $LABEL: $VERDICT${failed_names:+ ($failed_names)}"
  echo
  [ -n "$PR_TITLE" ] && echo "- PR: #$PR $PR_TITLE (${PR_STATE})"
  echo "- Head: ${HEAD_NAME:-?} @ $HEAD_SHA"
  echo "- Main: origin/main @ $MAIN_SHA"
  echo "- Tested: $TESTED_SHA (the head merged onto main, a local merge commit)"
  echo "- Changed vs main: $N_CHANGED files${AREAS:+ ($AREAS)}"
  echo "- Finished: $(date '+%Y-%m-%d %H:%M %Z'), took $(fmt_time $((SECONDS - STARTED)))"
  echo
  echo "| Suite | Result | Time | Notes |"
  echo "| --- | --- | --- | --- |"
  for i in "${!NAMES[@]}"; do
    r="${RESULTS[$i]}"; t="$(fmt_time "${TIMES[$i]}")"
    [ "$r" = FAIL ] && r="**FAIL**"
    [ "$r" = skipped ] && t="-"
    echo "| ${NAMES[$i]} | $r | $t | ${NOTES[$i]} |"
  done
  if [ "$FAILED_ANY" = 1 ]; then
    echo
    echo "## Failing"
    for i in "${!NAMES[@]}"; do
      [ "${RESULTS[$i]}" = FAIL ] || continue
      echo
      echo "${NAMES[$i]}:"
      if [ -n "${FAILS[$i]}" ]; then printf '%s\n' "${FAILS[$i]}" | head -40 | sed 's/^/- /'
      else echo "- (no test names in the log; see it)"; fi
    done
  fi
  if [ "${#WARN[@]}" -gt 0 ]; then
    echo
    echo "## Warnings"
    echo
    printf -- '- %s\n' "${WARN[@]}"
  fi
  echo
  echo "Logs: $LOGS/. Worktree: $WT_NOTE."
} >"$REPORT"

# --- 6. comment, clean up ------------------------------------------------------------------------------------------------
if [ "$COMMENT" = 1 ]; then
  if [ -n "$PR" ]; then
    {
      echo "**tools/test-pr.sh: $VERDICT.** Head \`${HEAD_SHA:0:8}\` merged onto main \`${MAIN_SHA:0:8}\`, in a fresh worktree."
      for i in "${!NAMES[@]}"; do
        line="- ${NAMES[$i]}: ${RESULTS[$i]}${NOTES[$i]:+ (${NOTES[$i]})}"
        if [ "${RESULTS[$i]}" = FAIL ] && [ -n "${FAILS[$i]}" ]; then
          n="$(printf '%s\n' "${FAILS[$i]}" | grep -c .)"
          first="$(printf '%s\n' "${FAILS[$i]}" | head -3 | sed 's/^/`/; s/$/`/' | paste -sd ',' - | sed 's/,/, /g')"
          line="$line: $first$([ "$n" -gt 3 ] && echo ", and $((n - 3)) more")"
        fi
        echo "$line"
      done
    } >"$TMP/comment.md"
    gh pr comment "$PR" -R "$GH_REPO" --body-file "$TMP/comment.md" >/dev/null && say "posted the summary on PR #$PR" \
      || say "couldn't post on PR #$PR"
  else
    say "no PR for $LABEL: nothing posted"
  fi
fi

if [ "$FAILED_ANY" = 1 ] || [ "$KEEP" = 1 ]; then
  say "worktree kept: $WT"
else
  remove_worktree
fi
say "$VERDICT. Report: $REPORT"
[ "$FAILED_ANY" = 1 ] && exit 1
exit 0

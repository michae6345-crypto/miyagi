#!/usr/bin/env bash
# The first-lesson harness, both layers (docs/WORKFLOW.md, "The first-lesson harness"):
#
#   tools/test-first-lesson.sh            # engine scenarios, then the app's Playwright spec
#   tools/test-first-lesson.sh --engine   # engine only (Python, ~20 s, no browser)
#   tools/test-first-lesson.sh --app      # app only (browser stage + mock engine)
#
# No Mac, no apps, no model keys, no network beyond the local stage. Linux CI and a container are fine.
#   MIYAGI_TEST_PYTHON=/path/to/python    the engine's Python (default: python3)
#   FIRST_LESSON_CHROMIUM=/path/to/chrome a Chromium other than the one @playwright/test pins (a preinstalled one)
#   STAGE_PORT=5741                       the stage's port (a free one when another stage already runs)
# Exit code: 0 both passed, 1 a layer failed.
set -o pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$PWD"
PY="${MIYAGI_TEST_PYTHON:-python3}"
run_engine=1
run_app=1
case "${1:-}" in
  --engine) run_app=0 ;;
  --app) run_engine=0 ;;
  "") ;;
  *) echo "usage: $0 [--engine|--app]" >&2; exit 1 ;;
esac
NO_KEYS=(-u ANTHROPIC_API_KEY -u GEMINI_API_KEY -u GOOGLE_API_KEY -u OPENAI_API_KEY -u ELEVENLABS_API_KEY)
status=0

if [ "$run_engine" = 1 ]; then
  echo "[first-lesson] engine: server/orchestrator/tests/test_first_lesson_e2e.py"
  env "${NO_KEYS[@]}" "$PY" -m pytest server/orchestrator/tests/test_first_lesson_e2e.py -q -p no:cacheprovider -rxX \
    || status=1
fi

if [ "$run_app" = 1 ]; then
  echo "[first-lesson] app: app/e2e/tests/first-lesson.spec.ts"
  if [ ! -d app/node_modules ]; then
    echo "[first-lesson] app/node_modules is missing (npm ci in app/ first)" >&2
    exit 1
  fi
  if [ ! -d app/e2e/node_modules ]; then
    (cd app/e2e && npm ci --ignore-scripts) || exit 1
  fi
  if [ -z "${FIRST_LESSON_CHROMIUM:-}" ] && [ -x /opt/pw-browsers/chromium ]; then
    export FIRST_LESSON_CHROMIUM=/opt/pw-browsers/chromium  # this container's preinstalled Chromium
  fi
  (cd "$ROOT/app/e2e" && env "${NO_KEYS[@]}" npx playwright test tests/first-lesson.spec.ts --project=1280 --trace off \
    --reporter=line) || status=1
fi

[ "$status" = 0 ] && echo "[first-lesson] passed" || echo "[first-lesson] FAILED"
exit "$status"

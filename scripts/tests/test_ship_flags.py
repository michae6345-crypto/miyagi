"""Ship check, engine side: with none of the dev switches set, the engine runs with every one of them off.

Offline: no model call, no network, no engine started. TUT_ENV points at a file that does not exist, so importing
server config never loads a .env, and LESSON_NO_DOTENV=1 keeps the lesson builder from loading one. The app side (bundle contents, the env a built app passes) is
app/test/shipCheck.test.ts.

    uv run --offline --with pytest --with rapidfuzz python -m pytest scripts/tests/test_ship_flags.py -q
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
os.environ["TUT_ENV"] = str(REPO / "nonexistent" / "ship-check.env")
os.environ["LESSON_NO_DOTENV"] = "1"  # server/lesson/gemini.py would otherwise read a checkout's .env
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

DEV_SWITCHES = (
    "DEMO", "MIYAGI_STAGE", "MIYAGI_DEBUG_ROUTES", "MIYAGI_SKIP_LOGIN", "MIYAGI_VOICE", "MIYAGI_ALLOW_OPUS",
    "MIYAGI_OFFLINE_SAFE", "LESSON_ENGINE", "LESSON_ALLOW_OPUS", "FINDER_GEMINI_FALLBACK",
)


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for k in DEV_SWITCHES:
        monkeypatch.delenv(k, raising=False)
    for k in list(os.environ):
        if k.startswith(("COACH_MODEL_", "LESSON_CLAUDE_MODEL")) or k.endswith("_MODEL"):
            monkeypatch.delenv(k, raising=False)


def test_demo_stage_voice_debug_off():
    from server.orchestrator import config, stage
    from server.orchestrator.main import debug_routes_on

    assert config.demo_mode() is False
    assert config.voice_enabled() is False
    assert stage.forced() is False
    assert stage.offline_safe() is False
    assert debug_routes_on() is False


def test_gemini_off_by_default():
    from server.lesson import builder

    assert builder.DEFAULT_ENGINE == "claude"
    assert builder.engine_mode() == "claude"
    assert builder.gemini_enabled() is False
    assert builder.engines() == ["claude"]


def test_no_opus_in_default_models(monkeypatch):
    from server import config, models

    assert config.opus_allowed() is False
    for purpose, route in models.ROUTES.items():
        assert not config.is_premium(route.default), f"{purpose} defaults to {route.default}"
        assert not config.is_premium(models.model_for(purpose)), purpose
    assert not config.is_premium(models.FALLBACK.default)
    # An Opus override without the opt-in still runs on Sonnet.
    monkeypatch.setenv("COACH_MODEL_DIAGNOSE", "claude-opus-5-5")
    assert not config.is_premium(models.model_for("coach.diagnose"))


def test_demo_lesson_files_are_where_the_engine_reads_them():
    from server.orchestrator import curated, stage

    assert curated.LESSON_FILE.is_file()
    assert curated.STARTER_FILE.is_file()
    assert stage.RUNS_FILE.is_file()
    assert stage.COACH_FILE.is_file()

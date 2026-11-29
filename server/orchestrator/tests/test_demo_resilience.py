"""Demo-path resilience, engine side: a failed command, a failed question or a judge that got no answer gives one
calm line and a way forward, never the exception's own text. Offline only (no model, no network)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from server import config as server_config
from server.coach.llm import CoachLLMError, CoachUnavailable
from server.orchestrator import check_health, main
from server.orchestrator.session import LessonSession

RAW = ("KeyError", "Traceback", "API 503", "httpx", "status_code", "{")


def _calm(text: str) -> None:
    assert text and not any(r in text for r in RAW), text
    assert len(text.split()) <= 12, text


@pytest.mark.parametrize("exc", [KeyError("step"), RuntimeError("API 503: overloaded {'type': 'error'}"),
                                 ValueError("httpx.ReadError: status_code=None")])
def test_a_failed_command_never_shows_its_exception(exc):
    for type_ in ("action", "learn", "learn_url", "check_step", "open_file"):
        _calm(main._failure_text({"type": type_}, exc))


def test_a_failed_command_names_a_cloud_refusal_plainly():
    e = CoachUnavailable("explanation unavailable: explain: miyagi_quota: " + server_config.CLOUD_ERRORS["miyagi_quota"])
    assert main._failure_text({"type": "action"}, e) == server_config.CLOUD_ERRORS["miyagi_quota"]


def test_key_and_v2_commands_keep_their_fixed_lines():
    assert main._failure_text({"type": "config.keys"}, ValueError("sk-ant-secret")) == main.KEYS_FAILED
    assert main._failure_text({"type": "health.get"}, ValueError("x")) == main.V2_FAILED


def _ask_card(e: Exception, text: str = "why is the loss flat") -> dict:
    return LessonSession._ask_failed_card(SimpleNamespace(step={"id": "s1"}), "ask", text, e)


@pytest.mark.parametrize("code", ["miyagi_paused", "miyagi_quota", "miyagi_auth"])
def test_a_question_the_cloud_refused_says_the_clouds_line(code):
    e = CoachUnavailable(f"explanation unavailable: {CoachLLMError(f'explain: {code}: {server_config.CLOUD_ERRORS[code]}', 'cloud')}")
    card = _ask_card(e)
    assert card["body"].endswith(server_config.CLOUD_ERRORS[code]) and card["actions"] == ["retry"]
    assert "API" not in card["body"]


def test_a_question_with_a_rejected_key_never_points_at_a_key_setting():
    """No own key (Nov 29): there is no key to fix in Settings, so the card says to reopen miyagi."""
    card = _ask_card(CoachUnavailable("explanation unavailable: explain: API 401: invalid x-api-key"))
    assert card["title"] == "miyagi isn't set up" and "reopen miyagi" in card["body"] and card["actions"] == ["retry"]
    assert "Settings" not in card["body"] and "key" not in card["body"].lower()
    assert "401" not in card["body"]


@pytest.mark.parametrize("msg,title", [("explain: connection error (ReadError)", "Couldn't reach miyagi cloud"),
                                       ("explain: API 429: rate limited", "miyagi couldn't answer"),
                                       ("explain: API 503: overloaded", "miyagi couldn't answer")])
def test_a_question_that_failed_is_answered_with_retry(msg, title):
    card = _ask_card(CoachUnavailable(f"explanation unavailable: {msg}"))
    assert card["title"] == title and card["actions"] == ["retry"]
    assert "API" not in card["body"] and "ReadError" not in card["body"]


REP = {"screen": "ok", "ocr": "ok", "vscode": "connected", "cloud": "unknown"}


def test_a_busy_judge_says_try_again_not_check_your_internet():
    issue = check_health.issue_for(REP, has_files=True, judge_error={"kind": "api", "message": "judge: API 529: overloaded"})
    assert issue["kind"] == "cloud_unreachable" and issue["title"] == "miyagi is busy" and not issue["blocking"]
    assert "internet" not in issue["next"] and "again" in issue["next"]


def test_an_offline_judge_says_check_your_connection():
    issue = check_health.issue_for(REP, has_files=True, judge_error={"kind": "connection", "message": "judge: connection error"})
    assert issue["title"] == "Couldn't reach miyagi cloud" and "internet" in issue["next"]
    issue = check_health.issue_for({**REP, "cloud": "unreachable"}, has_files=True,
                                   judge_error={"kind": "api", "message": "judge: API 503"})
    assert issue["title"] == "Couldn't reach miyagi cloud"


def test_screen_recording_off_is_one_calm_line_and_a_next_step():
    issue = check_health.issue_for({**REP, "screen": "off"}, has_files=False)
    assert issue["kind"] == "screen_off" and issue["blocking"] and "Screen Recording" in issue["next"]
    issue = check_health.issue_for({**REP, "screen": "off"}, has_files=True, file="nn.py")
    assert not issue["blocking"] and "nn.py" in issue["body"]

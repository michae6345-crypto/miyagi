"""offline-safe (the app's hidden live-demo mode, MIYAGI_OFFLINE_SAFE=1 with DEMO=1): the engine's coach is offline but
the lesson stays real. No cued passes (not even the launcher's Demo chip), no /debug or /demo routes."""
from __future__ import annotations

import pytest

from server.orchestrator import main, stage


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    for k in ("MIYAGI_OFFLINE_SAFE", "MIYAGI_STAGE", "MIYAGI_DEBUG_ROUTES", "DEMO"):
        monkeypatch.delenv(k, raising=False)


def test_the_demo_chip_cues_passes_when_offline_safe_is_off():
    assert stage.wanted("demo") is True


def test_offline_safe_never_stages_even_the_demo_chip(monkeypatch):
    monkeypatch.setenv("MIYAGI_OFFLINE_SAFE", "1")
    monkeypatch.setenv("DEMO", "1")
    assert stage.wanted("demo") is False
    assert stage.wanted(None) is False
    monkeypatch.setenv("MIYAGI_STAGE", "1")  # even a stray stage flag
    assert stage.forced() is False and stage.wanted("demo") is False


def test_demo_engine_opens_debug_routes_normally(monkeypatch):
    monkeypatch.setenv("DEMO", "1")
    assert main.debug_routes_on() is True


def test_offline_safe_demo_engine_keeps_debug_routes_closed(monkeypatch):
    monkeypatch.setenv("DEMO", "1")
    monkeypatch.setenv("MIYAGI_OFFLINE_SAFE", "1")
    assert main.debug_routes_on() is False
    for p in ("/debug/pass", "/debug/goto", "/debug/lesson", "/demo/x"):
        assert main.is_dev_route(p)


def test_offline_safe_still_honors_the_explicit_debug_var(monkeypatch):
    monkeypatch.setenv("MIYAGI_OFFLINE_SAFE", "1")
    monkeypatch.setenv("MIYAGI_DEBUG_ROUTES", "1")
    assert main.debug_routes_on() is True

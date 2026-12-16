"""offline-safe (the app's hidden live-demo mode, MIYAGI_OFFLINE_SAFE=1 with DEMO=1): the engine's coach is offline but
the lesson stays real. No cued passes (not even the launcher's Demo chip), no /debug or /demo routes."""
from __future__ import annotations

import asyncio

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


# ---- every launcher path starts the hero lesson (DEMO=1 has no real search or build: only the canned PINN stubs) ----
@pytest.fixture
def rig(tmp_path, monkeypatch):
    from server.orchestrator.tests.test_session import Rig

    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("DEMO", "1")
    monkeypatch.setenv("MIYAGI_OFFLINE_SAFE", "1")
    return Rig(tmp_path)


async def _settle(rig):
    for _ in range(6):
        await rig.settle()
        await asyncio.sleep(0)


@pytest.mark.parametrize("query,mode", [
    ("build a neural network", "lesson"),  # Just teach me: as before
    ("neural network in pytorch", "lesson"),  # a goal the curated match turns down
    ("build a neural network", "demo"),  # the Demo chip (a dev build)
    ("how do rockets land", "demo"),
    ("build a neural network", None),  # the video path
])
def test_offline_safe_every_learn_is_the_hero_lesson_graded_for_real(rig, query, mode):
    async def go():
        await rig.s.learn(query, mode=mode)
        await _settle(rig)
    asyncio.run(go())
    assert rig.of("lesson.ready")[-1]["lesson"]["id"] == "lesson-nn-from-scratch"
    assert not rig.of("search.result")  # never the canned PINN rows
    assert not stage.on(rig.s)  # not staged: no cued passes


def test_offline_safe_a_pasted_link_is_the_hero_lesson_too(rig):
    async def go():
        await rig.s.learn_url("https://www.youtube.com/watch?v=abcdefghijk")
        await _settle(rig)
    asyncio.run(go())
    assert rig.of("lesson.ready")[-1]["lesson"]["id"] == "lesson-nn-from-scratch"
    assert not stage.on(rig.s)


def test_without_offline_safe_a_demo_engine_still_searches(rig, monkeypatch):
    monkeypatch.delenv("MIYAGI_OFFLINE_SAFE")

    async def go():
        await rig.s.learn("build a neural network")
        await _settle(rig)
    asyncio.run(go())
    assert rig.of("search.result")  # DEMO=1 alone: the video path as before

"""action goto_step (Dec 6, beta feedback "step navigation", MIC-158): after Back there was no way forward again. The
lesson panel's Next / "Continue to step N" sends goto_step with text = a stepId the learner already reached this
lesson; a step before the furthest one starts like one reached by Back (never auto-passed), a step past it gets a
notice card and no step change. Offline: the stub fixture lesson (s1..s6), no API calls."""

from __future__ import annotations

import asyncio

import pytest

from server.orchestrator.tests.test_launch_contract import _engine, quiet_env  # noqa: F401 - quiet_env: a fixture
from server.orchestrator.tests.test_session import Rig


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def rig(tmp_path, monkeypatch):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.delenv("DEMO", raising=False)
    return Rig(tmp_path)


async def _on_s3_then_back_to_s1(rig: Rig) -> None:
    await rig.start_lesson()
    for _ in range(2):  # s1 -> s2 -> s3: the furthest step reached is s3 (index 2)
        await rig.s.action("skip_step")
        await rig.settle()
    assert rig.s.step["id"] == "s3"
    for _ in range(2):
        await rig.s.action("back")
        await rig.settle()
    assert rig.s.step["id"] == "s1"


def _started(events: list[dict]) -> list[str]:
    return [e["payload"]["stepId"] for e in events if e["type"] == "step.started"]


def _notices(events: list[dict]) -> list[str]:
    return [e["payload"]["title"] for e in events if e["type"] == "card" and e["payload"].get("kind") == "answer"]


def test_goto_the_furthest_step_after_back_starts_it_again(rig):
    async def go():
        await _on_s3_then_back_to_s1(rig)
        m = rig.mark()
        await rig.s.action("goto_step", "s3")
        await rig.settle()
        return rig.since(m)

    ev = run(go())
    assert rig.s.step["id"] == "s3" and rig.s.idx == 2
    assert _started(ev) == ["s3"]
    assert not _notices(ev)


def test_an_earlier_step_is_a_revisit_the_furthest_is_not(rig):
    async def go():
        await _on_s3_then_back_to_s1(rig)
        await rig.s.action("goto_step", "s2")  # reached before, and before the furthest: like Back
        await rig.settle()
        assert rig.s.step["id"] == "s2"
        assert rig.s._revisit_gen == rig.s.step_gen and not rig.s.acted_since_step_start()  # never auto-passed
        await rig.s.action("goto_step", "s3")  # the latest step reached: a plain start
        await rig.settle()
        assert rig.s.step["id"] == "s3"
        assert rig.s._revisit_gen != rig.s.step_gen

    run(go())


def test_a_step_never_reached_is_refused_with_a_notice(rig):
    async def go():
        await _on_s3_then_back_to_s1(rig)
        out = {}
        for target in ("s4", "s6", "nope", ""):  # past the furthest (s3), or no such step
            m = rig.mark()
            await rig.s.action("goto_step", target)
            await rig.settle()
            out[target] = rig.since(m)
        return out

    out = run(go())
    assert rig.s.step["id"] == "s1"
    for target, ev in out.items():
        assert not _started(ev), target
        assert _notices(ev) == ["Not there yet"], target


def test_goto_the_current_step_changes_nothing_and_says_nothing(rig):
    async def go():
        await _on_s3_then_back_to_s1(rig)
        gen = rig.s.step_gen
        m = rig.mark()
        await rig.s.action("goto_step", "s1")  # a double-pressed Next whose step.started already arrived
        await rig.settle()
        assert rig.s.step_gen == gen
        return rig.since(m)

    ev = run(go())
    assert rig.s.step["id"] == "s1"
    assert not _started(ev) and not _notices(ev)


def test_a_new_lesson_forgets_the_last_ones_reached_steps(rig):
    async def go():
        await _on_s3_then_back_to_s1(rig)
        await rig.start_lesson()  # load_graph again: step 1 of a fresh lesson
        m = rig.mark()
        await rig.s.action("goto_step", "s3")
        await rig.settle()
        return rig.since(m)

    ev = run(go())
    assert rig.s.step["id"] == "s1"
    assert not _started(ev) and _notices(ev) == ["Not there yet"]


def test_goto_step_is_not_work_on_the_step():
    from server.orchestrator.session import LessonSession

    assert "goto_step" in LessonSession.NOT_WORK_ACTIONS  # navigation never opens the check gate


def test_hello_lists_goto_step(quiet_env, monkeypatch):  # noqa: F811
    _main, eng, _ws, _calls = _engine(monkeypatch)
    assert "goto_step" in eng.hello()["capabilities"]  # the app sends goto_step only when this lists it

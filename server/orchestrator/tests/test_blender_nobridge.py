"""Dec 14: a Blender step whose scene check cannot see the learner's scene says why, once per step, within ~5 s.
Offline: fake bridge answers, a fake 'Blender runs' seam, a contract-validating hub, no process ever starts."""
from __future__ import annotations

import asyncio
import subprocess

import pytest

from server.orchestrator import blender_nobridge as N
from server.orchestrator import open_in_app as O
from server.orchestrator.tests.test_open_in_app import Fakes, graph, rig, fakes, no_launch  # noqa: F401  fixtures
from server.orchestrator.tests.test_session import run
from server.workspace import blender_ext as bx


async def _at_scene_step(rig) -> None:
    await rig.s.load_graph(graph())
    for _ in range(3):
        await rig.settle()
        await asyncio.sleep(0.02)
    await rig.s.goto_step(1)  # s2: "Save the scene", a scene check on donut.scene.json
    await rig.settle()


def cards(rig, title: str) -> list[dict]:
    return [c for c in rig.of("card") if c.get("title") == title]


async def _ticks(rig, seconds: int) -> None:
    for _ in range(seconds):
        rig.clock.t += 1
        await N.tick(rig.s)
        await rig.settle()


def test_blender_running_without_the_bridge_gets_the_quit_card_once(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = True
        await _ticks(rig, 2)
        assert not cards(rig, N.RUNNING_TITLE)  # too early: the step is not 3 s old
        await _ticks(rig, 3)
        shown = cards(rig, N.RUNNING_TITLE)
        assert len(shown) == 1
        c = shown[0]
        assert c["kind"] == "step" and c["actions"] == ["open_in_app"] and c["body"] == N.RUNNING_BODY
        assert c["setup"]["actionLabels"] == {"open_in_app": "Open in Blender"}
        assert len(c["title"].split()) <= 12 and len(c["body"].split()) <= 12
        await _ticks(rig, 30)
        assert len(cards(rig, N.RUNNING_TITLE)) == 1  # once per step

    run(go())


def test_the_card_lands_within_five_seconds_of_the_step(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = True
        t0 = rig.s.step_t0
        for _ in range(8):
            rig.clock.t += 1
            await N.tick(rig.s)
            await rig.settle()
            if cards(rig, N.RUNNING_TITLE):
                break
        assert rig.clock() - t0 <= 5

    run(go())


def test_no_blender_at_all_says_why_and_offers_open(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = False
        await _ticks(rig, 4)
        shown = cards(rig, N.CLOSED_TITLE)
        assert len(shown) == 1 and shown[0]["actions"] == ["open_in_app"]
        assert "Blender isn't open" in shown[0]["body"]

    run(go())


def test_a_blender_with_the_bridge_gets_nothing(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.instances = [{"app": "blender", "port": 8801, "file": str(O.blend_path(rig.s)), "pid": 7}]
        await _ticks(rig, 10)
        assert not cards(rig, N.RUNNING_TITLE) and not cards(rig, N.CLOSED_TITLE)

    run(go())


def test_a_step_without_a_scene_check_gets_nothing(rig):
    async def go():
        await rig.s.load_graph(graph())
        await rig.settle()
        rig.fakes.unbridged = True
        assert rig.s.step["id"] == "s1"  # "Look around": a UI step, no scene check
        await _ticks(rig, 10)
        assert not cards(rig, N.RUNNING_TITLE) and not cards(rig, N.CLOSED_TITLE)

    run(go())


def test_a_passing_scene_check_gets_nothing(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = True
        rig.s.check_state["c1"] = {"label": "saved", "status": "pass", "detail": None}
        await _ticks(rig, 10)
        assert not cards(rig, N.RUNNING_TITLE)

    run(go())


def test_the_next_scene_step_gets_its_own_card(rig):
    async def go():
        g = graph()
        g["steps"].append({**g["steps"][1], "id": "s3", "index": 3, "title": "Add a torus",
                           "checks": [{"id": "c2", "type": "file_contains", "label": "torus",
                                       "file": "donut.scene.json", "pattern": "Torus"}]})
        await rig.s.load_graph(g)
        await rig.settle()
        rig.fakes.unbridged = True
        await rig.s.goto_step(1)
        await _ticks(rig, 5)
        assert len(cards(rig, N.RUNNING_TITLE)) == 1
        rig.s.furthest = 2
        await rig.s.goto_step(2)
        await rig.settle()
        await _ticks(rig, 5)
        assert [c["stepId"] for c in cards(rig, N.RUNNING_TITLE)] == ["s2", "s3"]

    run(go())


def test_a_failing_probe_never_raises(rig, monkeypatch):
    async def go():
        await _at_scene_step(rig)
        monkeypatch.setattr(N, "_probe", lambda: (_ for _ in ()).throw(RuntimeError("boom")))
        await _ticks(rig, 6)
        assert not cards(rig, N.RUNNING_TITLE)

    run(go())


def test_the_button_on_the_card_opens_blender_once_it_has_quit(rig):
    """The card's open_in_app press goes through act(): with Blender gone it launches the lesson's scene."""
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = False
        await O.act(rig.s, None)
        assert [a for a in rig.fakes.launched if a[:1] == [O.blender.find_blender()]]

    run(go())


def test_no_card_while_blender_is_launching_then_one_after_the_grace(rig):
    async def go():
        await _at_scene_step(rig)
        rig.fakes.unbridged = True
        O._state(rig.s)["launched"][str(O.blend_path(rig.s))] = O._now(rig.s)
        await _ticks(rig, 10)
        assert not cards(rig, N.RUNNING_TITLE)  # just pressed Open in Blender: no false hint
        await _ticks(rig, int(O.LAUNCH_GRACE_S))
        assert len(cards(rig, N.RUNNING_TITLE)) == 1  # still unbridged after the grace: say so

    run(go())

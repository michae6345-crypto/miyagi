"""A full beginner Blender lesson (the donut), graded offline from recorded scene dumps (Nov 28).

The dumps in server/workspace/tests/fixtures/blender_donut_scenes/ were made by real Blender 5.3 running the learner's
steps headless (fixtures/record_donut_scenes.py) through the bridge's own dumper. The lesson
(fixtures/blender_donut_scene.json) is shaped like the builder's output for a Blender lesson: scene checks, the screen
checks the builder tends to add next to them, one UI-only step, demo names in precision_checks.

What this pins:
  - adapt keeps the scene checks, drops the screen checks a scene check already proves, keeps the UI-only step's
  - each scene step passes on the scene the learner leaves after it, and NOT on the scene before it (nothing passes on
    cue), and keeps passing on every later scene (no step un-passes as the lesson goes on)
  - the live path: scene_refresh writes what the bridge returns, a Blender that quits mid-lesson leaves the last scene,
    a Blender that comes back is read again, and no Blender at all is a calm "not found", never an exception
Offline: no Blender, no network, no API calls.
"""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

import pytest

from server.checks import evaluator, scene_refresh
from server.checks.evaluator import RunContext
from server.lesson import app_lesson

FIX = Path(__file__).resolve().parents[2] / "workspace" / "tests" / "fixtures"
SCENES = FIX / "blender_donut_scenes"
# after which recorded scene each lesson step is done (s4 is UI-only: the scene does not change)
DONE_AT = {"s1": 1, "s2": 2, "s3": 3, "s5": 4, "s6": 5, "s7": 6}


def lesson() -> dict:
    return app_lesson.adapt(json.loads((FIX / "blender_donut_scene.json").read_text(encoding="utf-8")))


def scene(n: int) -> str:
    return (SCENES / f"s{n}.scene.json").read_text(encoding="utf-8")


def step(sid: str) -> dict:
    return next(s for s in lesson()["steps"] if s["id"] == sid)


def gate(st: dict, workdir: Path, text: str | None) -> dict:
    dump = workdir / "donut.scene.json"
    if text is None:
        dump.unlink(missing_ok=True)
    else:
        dump.write_text(text, encoding="utf-8")
    return evaluator.evaluate_gate(st, RunContext(workdir=str(workdir)))


@pytest.fixture(autouse=True)
def _refresh_off():
    scene_refresh.enable(False)
    scene_refresh.reset()
    yield
    scene_refresh.enable(False)
    scene_refresh.reset()


def test_recorded_scenes_are_real_dumps():
    for n in range(7):
        doc = json.loads(scene(n))
        assert doc["dump"] == scene_refresh.FORMAT and isinstance(doc["objects"], list)
    assert [o["name"] for o in json.loads(scene(0))["objects"]][0] == "Cube"  # the factory scene


def test_adapt_keeps_only_the_checks_that_prove_the_step():
    g = lesson()
    assert g["lesson"]["app"]["tool"] == "blender"
    by_id = {s["id"]: s for s in g["steps"]}
    for sid in DONE_AT:
        types = {c["type"] for c in by_id[sid]["checks"]}
        assert types == {"file_contains"}, sid  # the scene proves it: no OCR on Blender's UI left in the gate
    assert [c["id"] for c in by_id["s3"]["checks"]] == ["s3c2", "s3c3", "s3c4"]  # s3c5 was s3c2 twice
    assert [c["id"] for c in by_id["s4"]["checks"]] == ["s4c1"]  # UI-only: its screen check is its only proof
    assert by_id["s4"]["checks"][0]["app"] == "Blender"
    assert [c["id"] for c in by_id["s5"]["precision_checks"]] == ["s5p1"]  # demo names stay, never gating


@pytest.mark.parametrize("sid", sorted(DONE_AT))
def test_each_step_passes_on_its_scene_and_not_before(sid, tmp_path):
    st, n = step(sid), DONE_AT[sid]
    before = gate(st, tmp_path, scene(n - 1))
    assert before["passed"] is False, (sid, before["checks"])
    after = gate(st, tmp_path, scene(n))
    assert after["passed"] is True, (sid, after["checks"])
    for later in range(n, 7):
        assert gate(st, tmp_path, scene(later))["passed"] is True, (sid, later)


def test_the_whole_lesson_in_order(tmp_path):
    # a learner walking the lesson: the current step is the first not yet passed, on the scene as it is now
    order = [s for s in lesson()["steps"] if s["id"] in DONE_AT]
    seen = []
    for n in range(7):
        current = next((s["id"] for s in order if not gate(s, tmp_path, scene(n))["passed"]), "done")
        seen.append(current)
    assert seen == ["s1", "s2", "s3", "s5", "s6", "s7", "done"]


def test_precision_checks_never_block(tmp_path):
    st = copy.deepcopy(step("s5"))
    st["precision_checks"][0]["pattern"] = r'"name":\s*"Donut Icing"'  # a learner who kept Blender's own names
    (tmp_path / "donut.scene.json").write_text(scene(4), encoding="utf-8")
    assert evaluator.evaluate_gate(st, RunContext(workdir=str(tmp_path)))["passed"] is True
    assert evaluator.evaluate_gate(st, RunContext(workdir=str(tmp_path)), precision_mode=True)["passed"] is True


def test_no_scene_yet_is_not_found_never_a_crash(tmp_path):
    res = gate(step("s3"), tmp_path, None)
    assert res["passed"] is False
    assert all("not found" in c["detail"] for c in res["checks"])


# ------------------------------------------------------------------ the live path, through scene_refresh


class Learner:
    """Stands in for the bridge's live_state: the scene the learner has in Blender right now, or None (Blender quit)."""

    def __init__(self):
        self.n: int | None = 0
        self.calls = 0

    def __call__(self, blend_path):
        self.calls += 1
        return None if self.n is None else json.loads(scene(self.n))


def test_live_scene_grades_every_step_and_survives_blender_quitting(tmp_path):
    scene_refresh.enable(True)
    learner = Learner()
    t = [0.0]
    refresh = scene_refresh.refresh

    def live_refresh(path, **kw):
        return refresh(path, live=learner, headless=lambda *a: None, clock=lambda: t[0])

    steps = {s["id"]: s for s in lesson()["steps"]}
    ctx = RunContext(workdir=str(tmp_path))
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(scene_refresh, "refresh", live_refresh)
        for sid, n in sorted(DONE_AT.items(), key=lambda kv: kv[1]):
            learner.n = n - 1
            t[0] += 2.0  # past the 1 s throttle
            assert evaluator.evaluate_gate(steps[sid], ctx)["passed"] is False, sid
            learner.n = n
            t[0] += 2.0
            assert evaluator.evaluate_gate(steps[sid], ctx)["passed"] is True, sid
        on_disk = (tmp_path / "donut.scene.json").read_text(encoding="utf-8")
        assert json.loads(on_disk)["scene"]["render"]["engine"] == "CYCLES"
        # Blender quits: the last scene stays on disk and still grades; nothing raises
        learner.n = None
        t[0] += 2.0
        assert evaluator.evaluate_gate(steps["s7"], ctx)["passed"] is True
        assert (tmp_path / "donut.scene.json").read_text(encoding="utf-8") == on_disk
        # the learner opens Blender again on an older scene (undo, a crash recovery): graded on what is there now
        learner.n = 4
        t[0] += 2.0
        assert evaluator.evaluate_gate(steps["s7"], ctx)["passed"] is False
        assert evaluator.evaluate_gate(steps["s5"], ctx)["passed"] is True


def test_no_blender_at_all_with_refresh_on(tmp_path, monkeypatch):
    # the engine turned refresh on, but no Blender is installed or running and nothing was saved: a calm Not yet
    scene_refresh.enable(True)
    from server.workspace import blender, blender_ext

    monkeypatch.setattr(blender_ext, "instances", lambda timeout=0.3: [])
    monkeypatch.setattr(blender, "find_blender", lambda: None)
    res = gate(step("s1"), tmp_path, None)
    assert res["passed"] is False and "not found" in res["checks"][0]["detail"]
    # a saved .blend but no Blender to dump it: still Not yet, and the failed dump is not retried until the next save
    (tmp_path / "donut.blend").write_bytes(b"BLENDER-v300")
    assert gate(step("s1"), tmp_path, None)["passed"] is False
    assert scene_refresh.refresh(str(tmp_path / "donut.scene.json")) == "fresh"
    assert not os.path.exists(tmp_path / "donut.scene.json")

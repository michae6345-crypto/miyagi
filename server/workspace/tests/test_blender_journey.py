"""A beginner's donut in REAL headless Blender, through the miyagi bridge and on into the engine's scene checks (Dec 14).

PR #399 merged twelve branches that were each only unit-tested. This runs the Blender demo journey end to end with the
real Blender, the real bridge add-on (change handlers, dump cache, HTTP) and the real dumper, then grades what was
really done with the engine's own lesson gates. What it pins:

  - after EVERY action of the journey /state is read and its dump equals a fresh full dump (the dump-only-on-change
    cache is never stale), an unchanged scene is served from the cache, a change is rebuilt, Edit Mode is never cached
  - the donut lesson's scene checks pass on the scene the learner leaves with dragged (not exact) values, and not
    before: about-N takes 2.76 for 2.8 and refuses 1.0 and 4.0, counts and booleans stay exact, a check whose value is
    the wrong shape for its key is dropped (and the shape table agrees with a real dump)
  - a heavy scene (100k+ vertices) answers well inside the bridge's 1.5 s wait, from the cache after the first read
  - the engine's own client and refresh read a real bridge; a Blender without the bridge gets one card, and not while a
    launch is under way

Blender runs headless (--background --factory-startup), one process at a time, in a temp dir with a temp HOME. The
driver (fixtures/blender_journey_driver.py) says which parts are not the GUI: no timer loop (the driver plays the
timer, with a real HTTP client against the bridge's own port), no window loop (it plays the depsgraph evaluation after
each action with view_layer.update()), no ed.undo (its poll fails without a window). Skipped when Blender is missing.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import re
import shutil
import socket
import subprocess
import time
from pathlib import Path

import pytest

from server.checks import evaluator, scene_refresh
from server.checks.evaluator import RunContext
from server.lesson import app_lesson

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DRIVER = HERE / "fixtures" / "blender_journey_driver.py"
LESSON = HERE / "fixtures" / "blender_donut_scene.json"
BLENDER_ENV = "MIYAGI_BLENDER"
SYSTEM_BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"


def _blender() -> str | None:
    for cand in (os.environ.get(BLENDER_ENV), SYSTEM_BLENDER, shutil.which("blender")):
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


pytestmark = pytest.mark.skipif(_blender() is None, reason="Blender is not installed")


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _env(tmp: Path, port: int) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY")}
    env.update(HOME=str(tmp / "home"), MIYAGI_BLENDER_PORTS=str(port), MIYAGI_ENGINE_TOKEN_DIR=str(tmp / "tokens"))
    (tmp / "home").mkdir(exist_ok=True)
    return env


def _argv(mode: str, out: Path, work: Path) -> list[str]:
    return [_blender(), "--background", "--factory-startup", "--python-exit-code", "1", "--python", str(DRIVER), "--",
            str(REPO / "blender-addon"), str(out), str(work), mode]


def drive(mode: str, tmp_path_factory) -> dict:
    tmp = tmp_path_factory.mktemp(f"journey-{mode}")
    out, work = tmp / "out.json", tmp / "work"
    work.mkdir()
    proc = subprocess.run(_argv(mode, out, work), capture_output=True, text=True, timeout=150,
                          env=_env(tmp, _free_port()), check=False)
    assert proc.returncode == 0 and out.exists(), proc.stdout[-3000:] + proc.stderr[-3000:]
    return json.loads(out.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def journey(tmp_path_factory) -> dict:
    return drive("journey", tmp_path_factory)


@pytest.fixture(scope="module")
def extras(tmp_path_factory) -> dict:
    return drive("extras", tmp_path_factory)


@pytest.fixture(scope="module")
def heavy(tmp_path_factory) -> dict:
    return drive("heavy", tmp_path_factory)


def rec(run: dict, step: str) -> dict:
    return next(r for r in run["records"] if r["step"] == step)


def as_text(doc: dict) -> str:
    return scene_refresh.to_text(doc)


# ------------------------------------------------------------------ the dump cache, after every action
def test_blender_is_the_real_one(journey):
    assert journey["blender"].split(".")[0].isdigit() and all(r["status"] == 200 for r in journey["records"])
    assert len(journey["records"]) >= 25


def test_state_equals_a_fresh_dump_after_every_action(journey, extras):
    stale = [(r["step"], r["diff"]) for run in (journey, extras) for r in run["records"] if r["stale"]]
    assert stale == []
    stale_again = [r["step"] for run in (journey, extras) for r in run["records"] if r.get("again", {}).get("stale")]
    assert stale_again == []


def test_an_unchanged_scene_is_served_from_the_cache_and_a_change_is_rebuilt(journey):
    quiet = {"handlers present", "save as donut.blend"}  # nothing changed in the scene, or only fields read fresh
    for r in journey["records"]:
        if r["step"] in quiet:
            assert r["built"] == 0, r["step"]
        else:
            assert r["built"] == 1, r["step"]  # every other action of the journey changed the scene or its file
        if "again" in r and not r["mode"].startswith("EDIT"):
            assert (r["again"]["built"], r["again"]["served"]) == (0, 1), r["step"]


def test_edit_mode_is_never_cached(journey, extras):
    # Blender's mode there is "EDIT_MESH" (not "EDIT"): the cache must still step aside, the edit mesh moves unannounced
    edits = [r for run in (journey, extras) for r in run["records"] if r["mode"].startswith("EDIT") and "again" in r]
    assert len(edits) >= 5
    for r in edits:
        assert (r["again"]["built"], r["again"]["served"]) == (1, 0), r["step"]


def test_a_vertex_moved_in_the_edit_mesh_without_any_update_is_read(extras):
    r = rec(extras, "edit: vertex moved straight in the edit mesh")
    assert r["mode"] == "EDIT_MESH" and not r["stale"] and not r["again"]["stale"]
    cube = next(o for o in r["dump"]["objects"] if o["name"] == "Cube")
    assert cube["mesh"]["uv"]["layer"] == "UVMap"  # the first read after such an edit once named the layer ""


def test_the_change_handlers_survive_opening_other_files(journey):
    assert journey["handlers_after_loads"] is True
    for step in ("open donut.blend again", "open other.blend", "back to donut.blend"):
        assert rec(journey, step)["built"] == 1  # load_post bumped the generation: never the previous file's dump
    other = rec(journey, "open other.blend")["dump"]
    assert other["file"] == "other.blend" and [o["name"] for o in other["objects"]] == ["Cube"]
    assert rec(journey, "back to donut.blend")["dump"]["file"] == "donut.blend"


def test_file_name_and_unsaved_flag_move_without_a_scene_change(journey):
    before, after = rec(journey, "resolution 1920 x 1080")["dump"], rec(journey, "save as donut.blend")["dump"]
    assert before["file"] == "" and after["file"] == "donut.blend" and after["is_dirty"] is False
    assert rec(journey, "save as donut.blend")["built"] == 0  # read fresh, the scene was not rebuilt for it


# ------------------------------------------------------------------ the engine's scene checks on what was really done
def lesson() -> dict:
    return app_lesson.adapt(json.loads(LESSON.read_text(encoding="utf-8")))


def gate(step_id: str, tmp: Path, doc: dict) -> bool:
    (tmp / "donut.scene.json").write_text(as_text(doc), encoding="utf-8")
    st = next(s for s in lesson()["steps"] if s["id"] == step_id)
    return evaluator.evaluate_gate(st, RunContext(workdir=str(tmp)))["passed"]


@pytest.fixture(autouse=True)
def _refresh_off():
    scene_refresh.enable(False)
    scene_refresh.reset()
    yield
    scene_refresh.enable(False)
    scene_refresh.reset()


# step -> (the action it is not yet done at, the action it is done at)
DONE = {
    "s1": ("delete Cube", "add Torus"),
    "s2": ("add Torus", "adjust last operation: minor radius 0.4137"),
    "s3": ("add Subdivision modifier", "subdivision levels = 2"),
    "s5": ("subdivision levels = 2", "add Solidify modifier"),
    "s6": ("material.new (not on the object yet)", "material on the donut"),
    "s7": ("leave Edit Mode", "render engine Cycles"),
}


@pytest.mark.parametrize("sid", sorted(DONE))
def test_each_step_passes_when_the_learner_did_it_and_not_before(journey, tmp_path, sid):
    before, at = DONE[sid]
    assert gate(sid, tmp_path, rec(journey, before)["dump"]) is False, (sid, before)
    assert gate(sid, tmp_path, rec(journey, at)["dump"]) is True, (sid, at)


def test_the_finished_donut_passes_every_scene_step_after_a_save_and_a_reopen(journey, tmp_path):
    final = rec(journey, "back to donut.blend")["dump"]
    assert [gate(sid, tmp_path, final) for sid in ("s2", "s3", "s5", "s6", "s7")] == [True] * 5


def test_the_dragged_numbers_are_not_the_lessons_numbers(journey):
    """The point of about-N: nothing a learner drags lands on the lesson's 2.8 x 2.8 x 0.8 exactly."""
    dims = next(o for o in rec(journey, "scale (S, dragged)")["dump"]["objects"] if o["name"] == "Torus")["dimensions"]
    assert all(abs(d - w) > 1e-3 for d, w in zip(dims, (2.8, 2.8, 0.8), strict=True))
    assert 2.7 < dims[0] < 2.9


def with_dims(doc: dict, dims: list[float]) -> dict:
    out = copy.deepcopy(doc)
    next(o for o in out["objects"] if o["name"] == "Torus")["dimensions"] = dims
    return out


def test_about_n_takes_2_76_for_2_8_and_refuses_1_and_4(journey, tmp_path):
    doc = rec(journey, "scale (S, dragged)")["dump"]
    assert gate("s2", tmp_path, with_dims(doc, [2.76, 2.76, 0.8])) is True
    assert gate("s2", tmp_path, with_dims(doc, [2.7634, 2.8512, 0.8104])) is True
    for far in (1.0, 4.0):
        assert gate("s2", tmp_path, with_dims(doc, [far, far, 0.8])) is False, far
        assert gate("s2", tmp_path, with_dims(doc, [2.8, 2.8, far])) is False, far


def test_counts_and_booleans_stay_exact(journey, tmp_path):
    doc = rec(journey, "subdivision levels = 2")["dump"]
    assert gate("s3", tmp_path, doc) is True

    def edited(fn):
        out = copy.deepcopy(doc)
        fn(next(o for o in out["objects"] if o["name"] == "Torus"))
        return out

    for levels in (1, 3):  # "levels": 2 is a count: no tolerance
        bad = edited(lambda o, n=levels: o["modifiers"][0].update(levels=n))
        assert gate("s3", tmp_path, bad) is False, levels
    assert gate("s3", tmp_path, edited(lambda o: o["mesh"].update(smooth=False))) is False


IMPOSSIBLE = [
    r'"material_slots":\s*[1-9]',           # a list, never a number
    r'"modifiers":\s*2\b',
    r'"smooth":\s*"true"',                  # a bool, never a string
    r'"location":\s*\{',                    # a list, never an object
    r'"levels":\s*\[',                      # a number, never a list
    r'"name":\s*\[',                        # a string, never a list
]
POSSIBLE = [
    r'"material_slots":\s*\[\s*\{', r'"modifiers":\s*\[\s*\{', r'"smooth":\s*true', r'"location":\s*\[',
    r'"levels":\s*2\b', r'"name":\s*"Camera"', r'"dimensions":\s*\[\s*~2.8,\s*~2.8,\s*~0.8\s*\]',
]


def test_checks_with_impossible_shapes_are_dropped_and_possible_ones_kept(journey):
    texts = [as_text(r["dump"]) for r in journey["records"]]
    for pattern in IMPOSSIBLE:
        assert app_lesson.scene_check_problem({"pattern": pattern}), pattern
        assert not any(re.search(pattern, t) for t in texts), pattern  # it really never matches a real dump
    for pattern in POSSIBLE:
        assert app_lesson.scene_check_problem({"pattern": pattern}) is None, pattern
    g = json.loads(LESSON.read_text(encoding="utf-8"))
    g["steps"][0]["checks"] += [{"id": f"x{i}", "type": "file_contains", "label": "x", "file": "donut.scene.json",
                                 "pattern": p} for i, p in enumerate(IMPOSSIBLE + POSSIBLE)]
    kept = [c["pattern"] for c in app_lesson.adapt(g)["steps"][0]["checks"] if c["id"].startswith("x")]
    assert kept == POSSIBLE


def test_the_shape_table_agrees_with_a_real_dump(journey, extras):
    """DUMP_SHAPES is written by hand: every key it knows must hold that kind of value (or null) in a real dump."""
    def kind(v):
        if isinstance(v, bool):
            return "bool"
        return {int: "number", float: "number", str: "str", list: "list", dict: "obj"}.get(type(v))

    wrong, seen = [], set()

    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                want = app_lesson.DUMP_SHAPES.get(k)
                if want:
                    seen.add(k)
                    if v is not None and kind(v) != want:
                        wrong.append((k, want, kind(v)))
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)

    for run in (journey, extras):
        for r in run["records"]:
            walk(r["dump"])
    assert wrong == []
    assert seen == set(app_lesson.DUMP_SHAPES)  # and the journey wrote every key the table judges


# ------------------------------------------------------------------ a heavy scene
def test_a_heavy_scene_is_read_inside_the_bridges_wait_and_cached_after(heavy):
    assert heavy["vertices"] > 100_000
    first, scaled, modified = (rec(heavy, s) for s in ("heavy: first /state", "heavy: after a scale",
                                                       "heavy: after a modifier"))
    for r in (first, scaled, modified):
        assert r["status"] == 200 and r["built"] == 1 and not r["stale"]
        assert r["seconds"] < 1.5, r["step"]  # the bridge answers 503 busy after 1.5 s; the engine waits 2 s
        assert (r["again"]["built"], r["again"]["served"]) == (0, 1) and not r["again"]["stale"]
    assert first["dump"]["objects"][-1]["mesh"]["verts"] == heavy["vertices"]


# ------------------------------------------------------------------ the engine's own client, against a real bridge
@pytest.fixture(scope="module")
def served(tmp_path_factory):
    """A real Blender with the finished donut open and the bridge up; stopped (only this one) at the end."""
    tmp = tmp_path_factory.mktemp("journey-serve")
    out, work = tmp / "out.json", tmp / "work"
    work.mkdir()
    port = _free_port()
    proc = subprocess.Popen(_argv("serve", out, work), env=_env(tmp, port), stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)
    try:
        end = time.monotonic() + 60
        while not out.exists() and proc.poll() is None and time.monotonic() < end:
            time.sleep(0.1)
        assert out.exists(), (proc.stdout.read() if proc.poll() is not None else "no bridge within 60 s")
        info = json.loads(out.read_text(encoding="utf-8"))
        yield {"pid": proc.pid, "port": port, "dump": info["dump"], "work": work, "tmp": tmp}
    finally:
        (work / "stop").write_text("")
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.kill()
        if proc.stdout:
            proc.stdout.close()


def test_engine_client_reads_the_real_bridge_and_refresh_writes_the_scene_file(served, monkeypatch):
    from server.workspace import blender_ext as bx
    from server.workspace import vscode_ext

    monkeypatch.setenv("MIYAGI_BLENDER_PORTS", str(served["port"]))
    monkeypatch.setattr(vscode_ext, "link_token", lambda: None)
    found = bx.instances()
    assert [h["port"] for h in found] == [served["port"]] and found[0]["pid"] == served["pid"]
    assert bx.live_state(served["work"] / "donut.blend") == served["dump"]
    scene_refresh.enable(True)
    path = served["work"] / "donut.scene.json"
    assert scene_refresh.refresh(str(path)) == "live"
    assert path.read_text(encoding="utf-8") == as_text(served["dump"])
    for sid in ("s1", "s2", "s3", "s5", "s6", "s7"):
        st = next(s for s in lesson()["steps"] if s["id"] == sid)
        assert evaluator.evaluate_gate(st, RunContext(workdir=str(served["work"])))["passed"] is True, sid


def test_the_headless_dump_of_the_saved_file_matches_the_live_scene(served, monkeypatch):
    from server.workspace import blender

    monkeypatch.setenv(blender.BLENDER_ENV, _blender())
    monkeypatch.setenv("HOME", str(served["tmp"] / "home"))
    doc = blender.dump_blend(str(served["work"] / "donut.blend"), str(served["tmp"] / "headless.scene.json"))
    assert doc is not None
    live = served["dump"]
    for volatile in ("is_dirty", "blender"):
        doc.pop(volatile, None)
        live = {k: v for k, v in live.items() if k != volatile}
    assert doc == live


# ------------------------------------------------------------------ Blender without the bridge, a real one running
@pytest.fixture
def bridgeless(tmp_path_factory):
    """A real headless Blender with no bridge, started here and the only process this stops."""
    tmp = tmp_path_factory.mktemp("journey-nobridge")
    proc = subprocess.Popen([_blender(), "--background", "--factory-startup", "--python-expr",
                             "import time; time.sleep(120)"], env=_env(tmp, _free_port()),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        yield proc
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def _no_bridge_rig(tmp_path, monkeypatch, port: int, pids: list[int]):
    """The engine's session rig with the REAL bridge client (nothing answers on `port`) and these pids as 'Blender runs'."""
    from server.orchestrator import open_in_app as oia
    from server.orchestrator import workspace as wsmod
    from server.orchestrator.tests.test_open_in_app import EXE, Fakes, blender_row
    from server.orchestrator.tests.test_session import Rig
    from server.orchestrator.workspace import Workspace
    from server.workspace import blender, vscode_ext

    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.setenv("MIYAGI_BLENDER_PORTS", str(port))
    monkeypatch.setattr(vscode_ext, "link_token", lambda: None)
    monkeypatch.setattr("server.workspace.editor.editor_id", lambda: "vscode")
    monkeypatch.setattr(wsmod, "requirements", lambda g, folder: [blender_row()])
    monkeypatch.setattr(wsmod, "find_resources", lambda g: [])
    monkeypatch.setattr(blender, "find_blender", lambda: EXE)
    monkeypatch.setattr(oia, "_running_pids", lambda: list(pids))  # NSWorkspace does not list a headless Blender
    rig = Rig(tmp_path)
    rig.fakes = Fakes()
    rig.s.workspace = Workspace(enabled=True, runner=rig.fakes.run)  # nothing is ever launched
    return rig


def _titles(rig) -> list[str]:
    return [c.get("title") for c in rig.of("card") if c.get("kind") == "step"]


async def _at_scene_step(rig) -> None:
    from server.orchestrator.tests.test_open_in_app import graph

    await rig.s.load_graph(graph())
    for _ in range(3):
        await rig.settle()
        await asyncio.sleep(0.02)
    await rig.s.goto_step(1)  # "Save the scene": a scene check on donut.scene.json
    await rig.settle()


async def _ticks(rig, n: int) -> None:
    from server.orchestrator import blender_nobridge as N

    for _ in range(n):
        rig.clock.t += 1
        await N.tick(rig.s)
        await rig.settle()


def test_a_real_blender_without_the_bridge_gets_one_card(bridgeless, tmp_path, monkeypatch):
    from server.orchestrator import blender_nobridge as N
    from server.orchestrator.tests.test_session import run

    rig = _no_bridge_rig(tmp_path, monkeypatch, _free_port(), [bridgeless.pid])

    async def go():
        await _at_scene_step(rig)
        assert N._probe() == "running"  # the real client found no bridge, the real pid is a Blender without one
        await _ticks(rig, 40)
        assert _titles(rig).count(N.RUNNING_TITLE) == 1

    run(go())


def test_no_card_while_a_launch_is_under_way(bridgeless, tmp_path, monkeypatch):
    from server.orchestrator import blender_nobridge as N
    from server.orchestrator import open_in_app as oia
    from server.orchestrator.tests.test_session import run

    rig = _no_bridge_rig(tmp_path, monkeypatch, _free_port(), [bridgeless.pid])

    async def go():
        await _at_scene_step(rig)
        oia._state(rig.s)["launched"][str(oia.blend_path(rig.s))] = oia._now(rig.s)  # Open in Blender just pressed
        await _ticks(rig, int(oia.LAUNCH_GRACE_S) - 5)
        assert N.RUNNING_TITLE not in _titles(rig)
        await _ticks(rig, 12)  # the grace is over and still no bridge: now it says so, once
        assert _titles(rig).count(N.RUNNING_TITLE) == 1

    run(go())


def test_a_blender_with_the_bridge_gets_no_card(served, tmp_path, monkeypatch):
    from server.orchestrator import blender_nobridge as N
    from server.orchestrator.tests.test_session import run

    rig = _no_bridge_rig(tmp_path, monkeypatch, served["port"], [served["pid"]])

    async def go():
        await _at_scene_step(rig)
        assert N._probe() == "bridge"
        await _ticks(rig, 10)
        assert N.RUNNING_TITLE not in _titles(rig) and N.CLOSED_TITLE not in _titles(rig)

    run(go())

"""The engine's bridge client against the real add-on in a real Blender (headless), with the real scene dumper.

test_blender_addon_server.test_real_blender_smoke runs the bridge in Blender with a stub dumper and its own HTTP calls.
This one runs what a lesson runs: blender_ext.live_state over HTTP -> the bridge's /state on Blender's main thread ->
scene_dump.dump -> scene_refresh writes donut.scene.json -> the evaluator grades the donut lesson's steps. The
"learner" is a command file the Blender script polls between pumps. Then Blender quits (the client says None, the last
scene still grades) and a second Blender comes up on the same file (the client reads it again, nothing to reset).

Skipped when Blender is not installed. Blender runs --background --factory-startup: no window, no render, loopback
only, a free port of its own. Offline: no network, no API calls.
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import time
from pathlib import Path

import pytest

from server.checks import evaluator, scene_refresh
from server.checks.evaluator import RunContext
from server.lesson import app_lesson
from server.workspace import blender
from server.workspace import blender_ext as bx
from server.workspace import vscode_ext as vx

EXE = blender.find_blender()
pytestmark = pytest.mark.skipif(EXE is None, reason="Blender is not installed")

REPO = Path(__file__).resolve().parents[3]
ADDON = REPO / "blender-addon"
FIX = Path(__file__).resolve().parent / "fixtures"

LEARNER = r'''
import os, sys, time
import bpy
addon, cmd = sys.argv[sys.argv.index("--") + 1:]
sys.path.insert(0, addon)
import miyagi_bridge
from miyagi_bridge import server
miyagi_bridge.register()
done = set()
end = time.monotonic() + 90
while time.monotonic() < end:
    server.pump()
    try:
        want = open(cmd).read().split()
    except OSError:
        want = []
    for w in want:
        if w in done:
            continue
        done.add(w)
        if w == "torus":
            bpy.data.objects.remove(bpy.data.objects["Cube"], do_unlink=True)
            bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.25)
        elif w == "smooth":
            ob = bpy.data.objects["Torus"]
            m = ob.modifiers.new("Subdivision", "SUBSURF")
            m.levels = 2
            for p in ob.data.polygons:
                p.use_smooth = True
    if "quit" in done:
        break
    time.sleep(0.02)
miyagi_bridge.unregister()
'''


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait(fn, timeout=40.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        out = fn()
        if out:
            return out
        time.sleep(0.2)
    return None


@pytest.fixture
def env(tmp_path, monkeypatch):
    port = _free_port()
    monkeypatch.setenv("MIYAGI_BLENDER_PORTS", str(port))
    monkeypatch.setenv("MIYAGI_ENGINE_TOKEN_DIR", str(tmp_path / "tokens"))  # no live engine: no token needed
    monkeypatch.setattr(vx, "_link_token", None)
    monkeypatch.setattr(vx, "_disk_token", (0.0, None))
    scene_refresh.reset()
    scene_refresh.enable(True)
    yield port
    scene_refresh.enable(False)
    scene_refresh.reset()


def _start(blend: Path, cmd: Path, port: int) -> subprocess.Popen:
    script = cmd.with_suffix(".py")
    script.write_text(LEARNER)
    e = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY")}
    e["MIYAGI_BLENDER_PORTS"] = str(port)
    argv = [EXE, "--background", "--factory-startup", str(blend), "--python", str(script), "--", str(ADDON), str(cmd)]
    return subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=e)


def _stop(proc: subprocess.Popen, cmd: Path) -> None:
    cmd.write_text(cmd.read_text() + " quit" if cmd.exists() else "quit")
    try:
        proc.wait(timeout=20)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=10)


def test_live_bridge_grades_the_donut_and_reconnects(tmp_path, env):
    work = tmp_path / "lesson"
    work.mkdir()
    blend = work / "donut.blend"
    assert blender.create_blend(blend, blender=EXE), "headless Blender could not make the factory scene"
    steps = {s["id"]: s for s in app_lesson.adapt(json.loads((FIX / "blender_donut_scene.json").read_text()))["steps"]}
    ctx = RunContext(workdir=str(work))
    cmd = tmp_path / "learner.txt"
    proc = _start(blend, cmd, env)
    try:
        h = _wait(bx.health)
        assert h and h["app"] == "blender" and bx.same_file(h["file"], blend), h
        doc = _wait(lambda: bx.live_state(blend))
        assert doc and doc["dump"] == "dump_scene.py 1" and doc["objects"][0]["name"] == "Cube"
        assert evaluator.evaluate_gate(steps["s1"], ctx)["passed"] is False  # the factory cube: not yet

        cmd.write_text("torus")
        assert _wait(lambda: any(o["name"] == "Torus" for o in (bx.live_state(blend) or {}).get("objects", [])))
        time.sleep(1.1)  # scene_refresh asks the bridge at most once a second per file
        assert evaluator.evaluate_gate(steps["s1"], ctx)["passed"] is True
        assert evaluator.evaluate_gate(steps["s3"], ctx)["passed"] is False

        cmd.write_text("torus smooth")
        assert _wait(lambda: '"SUBSURF"' in json.dumps(bx.live_state(blend) or {}))
        time.sleep(1.1)
        assert evaluator.evaluate_gate(steps["s3"], ctx)["passed"] is True
    finally:
        _stop(proc, cmd)

    # Blender is gone: the client says None fast, the last scene on disk still grades, nothing raises
    assert _wait(lambda: bx.health() is None, timeout=10)
    assert bx.live_state(blend) is None
    time.sleep(1.1)
    assert evaluator.evaluate_gate(steps["s3"], ctx)["passed"] is True

    # the learner opens Blender again on the saved (factory) file: read again with no reset, graded on what is there
    cmd2 = tmp_path / "learner2.txt"
    proc = _start(blend, cmd2, env)
    try:
        assert _wait(lambda: bx.live_state(blend))
        time.sleep(1.1)
        assert evaluator.evaluate_gate(steps["s1"], ctx)["passed"] is False  # the save had only the cube
        cmd2.write_text("torus")
        assert _wait(lambda: any(o["name"] == "Torus" for o in (bx.live_state(blend) or {}).get("objects", [])))
        time.sleep(1.1)
        assert evaluator.evaluate_gate(steps["s1"], ctx)["passed"] is True
    finally:
        _stop(proc, cmd2)

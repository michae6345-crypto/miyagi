"""Offline latency benchmark for the engine's check path (no network, no model, fake screen / companion).

Times, on the NN demo lesson (demo/cache/lessons/text-nn-from-scratch.json), from the action arriving to the last
check.updated / step.passed emitted:
  (a) manual "Check my work"      (b) a file-save evaluate      (c) the screen-tick evaluate
and (d) the Blender bridge /state dump for a medium scene (recorded data, headless, a fake bpy).

Run:  env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY python tools/bench_latency.py [--n 20] [--json]
Prints the median and p95 of each case in milliseconds."""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _stats(xs: list[float]) -> dict:
    xs = sorted(xs)
    return {"n": len(xs), "median_ms": round(statistics.median(xs) * 1000, 2),
            "p95_ms": round(xs[min(len(xs) - 1, int(len(xs) * 0.95))] * 1000, 2)}


def bench_engine(n: int, sim: bool = False) -> dict:
    import copy
    import os

    from server.orchestrator import curated
    from server.orchestrator.tests.test_check_verdicts import _rig
    from server.orchestrator.tests.test_check_live import CODE_STEPS, _to_step

    class MP:  # a minimal monkeypatch: setenv / delenv only
        def setenv(self, k, v):
            os.environ[k] = v

        def delenv(self, k, raising=True):
            os.environ.pop(k, None)

    out: dict[str, list[float]] = {"check": [], "save": [], "screen": []}
    with tempfile.TemporaryDirectory() as td:
        os.environ["MIYAGI_VSCODE_USER_SETTINGS"] = str(Path(td) / "none.json")
        rig, screen = _rig(Path(td), MP())
        graph = curated.lesson_for("a neural network", force=True)

        async def build(goal, workdir, on_update=None, **kw):
            return copy.deepcopy(graph)

        rig.s.m.build_text_lesson = build
        if sim:  # real-world waits, as measured live: a capture + OCR 0.4 s, the companion's save 0.15 s, the folder look 0.1 s
            async def fresh_frame(timeout):
                await asyncio.sleep(0.4)
                return True

            async def slow_save(step):
                await asyncio.sleep(0.15)
                return False

            async def slow_folder(step):
                await asyncio.sleep(0.1)

            screen.fresh_frame = fresh_frame
            rig.s._save_step_file, rig.s._refresh_wrong_folder = slow_save, slow_folder

        async def go():
            await _to_step(rig, screen, "nn3")  # nn3 step: code before it is in nn.py
            from server.orchestrator.tests.test_nn_demo_lesson import nn_py

            after = nn_py("nn3")
            (rig.workdir / "nn.py").write_text(after, encoding="utf-8")
            screen.text["Code"] = ["nn.py", *after.splitlines()]
            idx = [s["id"] for s in rig.s.steps].index("nn3")
            for _ in range(n):
                for name, fn in (("check", lambda: rig.s.action("check_step")),
                                 ("save", lambda: rig.s.on_file_change([str(rig.workdir / "nn.py")])),
                                 ("screen", lambda: rig.s.evaluate("screen"))):
                    await rig.s.goto_step(idx)  # the same step again each round (not timed)
                    await rig.settle()
                    t = time.perf_counter()
                    await fn()
                    await rig.settle()
                    out[name].append(time.perf_counter() - t)

        asyncio.run(go())
    return {k: _stats(v) for k, v in out.items()}


def bench_blender(n: int) -> dict:
    """The bridge's /state dump for a medium scene (200 objects, 40 materials), headless: a fake bpy and a fake
    scene_dump that builds a dump of that shape (recorded data: server/workspace/tests/fixtures/blender_donut_scene.json
    scaled up). The fake's per-object cost is a stand-in for Blender's RNA reads, so the absolute numbers are
    indicative; the uncached / cached ratio is the point."""
    import importlib.util
    import types
    from types import SimpleNamespace

    pkg_dir = ROOT / "blender-addon" / "miyagi_bridge"
    spec = importlib.util.spec_from_file_location("miyagi_bridge", pkg_dir / "__init__.py",
                                                  submodule_search_locations=[str(pkg_dir)])
    pkg = importlib.util.module_from_spec(spec)
    sys.modules["miyagi_bridge"] = pkg
    spec.loader.exec_module(pkg)
    server = importlib.import_module("miyagi_bridge.server")
    donut = json.loads((ROOT / "server/workspace/tests/fixtures/blender_donut_scene.json").read_text())
    obj = (donut.get("objects") or [{}])[0]

    bpy = types.ModuleType("bpy")
    names = ("depsgraph_update_post", "frame_change_post", "undo_post", "redo_post", "load_post")
    bpy.app = SimpleNamespace(version_string="5.3.0", handlers=SimpleNamespace(**{k: [] for k in names}))
    bpy.data = SimpleNamespace(filepath="/tmp/scene.blend", is_dirty=False)
    ctx = SimpleNamespace(mode="OBJECT")
    sys.modules["bpy"] = bpy
    mod = types.ModuleType("miyagi_bridge.scene_dump")

    def dump(context=None):
        doc = {"dump": "dump_scene.py 1", "file": "scene.blend", "is_dirty": False, "mode": "OBJECT", "objects": []}
        for i in range(200):  # one object: its fields are rebuilt (as scene_dump rebuilds them from bpy) every time
            o = json.loads(json.dumps(obj))
            o["name"] = f"Obj.{i:03d}"
            doc["objects"].append(o)
        doc["materials"] = [{"name": f"Mat.{i}", "nodes": json.loads(json.dumps(obj))} for i in range(40)]
        return doc

    mod.dump = dump
    sys.modules["miyagi_bridge.scene_dump"] = mod
    out = {}
    server.remove_handlers()
    t = []
    for _ in range(n):
        s0 = time.perf_counter()
        json.dumps(server._dump_now(ctx))
        t.append(time.perf_counter() - s0)
    out["before_every_state_rebuilds"] = _stats(t)
    server.install_handlers()
    server._dump_now(ctx)  # the first read builds it
    t = []
    for _ in range(n):
        s0 = time.perf_counter()
        json.dumps(server._dump_now(ctx))
        t.append(time.perf_counter() - s0)
    out["after_cached_while_unchanged"] = _stats(t)
    server.mark_dirty()  # a depsgraph update: one rebuild, then cached again
    s0 = time.perf_counter()
    server._dump_now(ctx)
    out["after_first_read_after_a_change_ms"] = round((time.perf_counter() - s0) * 1000, 2)
    server.remove_handlers()
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    res = {"engine": bench_engine(a.n), "engine_simulated_waits": bench_engine(max(3, a.n // 4), sim=True),
           "blender": bench_blender(a.n)}
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()

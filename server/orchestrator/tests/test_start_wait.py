"""Starting a lesson never waits on slow setup: a fresh Mac's .venv build (up to ~2 min) runs beside step 1, as the setup
gate's "Python environment" row, and VS Code opens once it's there (Dec 19, start path review)."""

from __future__ import annotations

import asyncio
import threading

from server.orchestrator import setup_gate as G
from server.orchestrator import workspace as wsmod
from server.orchestrator.tests.test_session import _lesson_rig, _text_lesson, run


def _spy_open(rig) -> list:
    """What Workspace.open was asked (the runner alone needs a real editor on this machine)."""
    opened, real = [], rig.s.workspace.open

    def spy(folder, *a, **k):
        opened.append((folder, k.get("file")))
        return real(folder, *a, **k)

    rig.s.workspace.open = spy
    return opened


async def _build(goal, workdir, on_update=None, **kw):
    g = _text_lesson()
    await on_update(g, True)
    return g


def test_lesson_mode_starts_step_one_while_the_venv_builds(tmp_path, monkeypatch):
    rig, _screen, _calls = _lesson_rig(tmp_path, monkeypatch, _build)
    calls = _spy_open(rig)
    (tmp_path / "calc.py").write_text("# add goes here\n", encoding="utf-8")
    rig.s.workspace.venv_check = lambda folder: True  # a fresh Mac: open() would build the .venv first
    release, built = threading.Event(), []

    def slow_venv(folder, python_lesson=False):
        release.wait(5)  # the build takes a while
        built.append(folder)
        return True

    monkeypatch.setattr(wsmod, "ensure_lesson_venv", slow_venv)

    async def go():
        await asyncio.wait_for(rig.s.learn("build a calculator in Python", mode="lesson"), 3)
        await asyncio.sleep(0.05)
        during = (list(rig.types()), list(calls), rig.s.editor_open, G.gate(rig.s).payload())
        release.set()
        await rig.settle()
        await asyncio.sleep(0.05)
        await rig.settle()
        return during

    types, opened, editor_open, gp = run(go())
    assert "lesson.ready" in types and "step.started" in types  # step 1 is live before the build ends
    assert not opened and not editor_open  # VS Code waits for the .venv (its terminal's python3 is the lesson's)
    assert gp["phase"] == "running" and gp["items"][0]["tool"] == "venv"
    assert built and calls and rig.s.editor_open  # then it opens, on its own, on the step's file
    assert str(calls[-1][1]).endswith("calc.py")
    assert G.gate(rig.s).payload()["phase"] == "done"
    assert rig.s._loaded_evt is None or rig.s._loaded_evt.is_set()


def test_lesson_mode_with_a_venv_opens_the_editor_before_step_one(tmp_path, monkeypatch):
    """The .venv is already there (or not needed): unchanged, VS Code opens on step 1's file before step.started."""
    rig, _screen, _calls = _lesson_rig(tmp_path, monkeypatch, _build)
    calls = _spy_open(rig)
    (tmp_path / "calc.py").write_text("# add goes here\n", encoding="utf-8")
    rig.s.workspace.venv_check = lambda folder: False

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()

    run(go())
    assert calls and rig.s.editor_open
    assert not G.gate(rig.s).rows  # no "Python environment" row


def test_lesson_venv_needed_matches_ensure_lesson_venv(tmp_path, monkeypatch):
    from server.workspace import paths
    from server.workspace import setup as S

    monkeypatch.setattr(paths, "lessons_root", lambda: tmp_path)
    monkeypatch.setattr(S, "best_python", lambda: "/bundled/python3")
    monkeypatch.setattr(S, "is_bundled", lambda py: True)
    monkeypatch.setattr(S, "venv_python", lambda folder: None)
    wd = tmp_path / "lesson"
    wd.mkdir()
    assert not wsmod.lesson_venv_needed(wd) and wsmod.lesson_venv_needed(wd, True)
    (wd / "main.py").write_text("print(1)\n", encoding="utf-8")
    assert wsmod.lesson_venv_needed(wd)
    assert not wsmod.lesson_venv_needed(tmp_path)  # the lessons root itself: never
    monkeypatch.setattr(S, "venv_python", lambda folder: "/x/.venv/bin/python")
    assert not wsmod.lesson_venv_needed(wd)  # already there


def test_a_saved_lesson_counts_as_built_before(tmp_path, monkeypatch):
    """library.start: a video coding lesson from the library opens VS Code alongside the setup check (as a cache hit
    does, test_t10_layout), never after it (wsmod.requirements: a Claude call, up to 90 s)."""
    from server.orchestrator.tests.test_demo_editor import _engine

    eng, _ws = _engine()
    seen = []

    async def load(graph):
        seen.append(getattr(eng.session, "_build_cached", None))

    eng.session.load_graph = load
    graph = {"lesson": {"id": "l1", "title": "Saved"}, "steps": [{"id": "s1", "title": "One", "instructions": "x"}]}
    monkeypatch.setattr("server.orchestrator.main._library_folder", lambda g: str(tmp_path / "saved"))
    run(eng._load_library(graph, "Saved"))
    assert seen == [True]


def test_lesson_mode_builds_the_venv_once_on_a_real_mac(tmp_path, monkeypatch):
    """Review: the deferred open (_open_editor_after_venv) owns this lesson's .venv build; the setup check never starts a
    second one (it restarted the row's timer, took Retry's job, and ran on after the first one failed)."""
    rig, _screen, _calls = _lesson_rig(tmp_path, monkeypatch, _build)
    _spy_open(rig)
    (tmp_path / "calc.py").write_text("# add goes here\n", encoding="utf-8")
    ws = rig.s.workspace
    ws.enabled = True  # the setup check runs
    ws.venv_check = lambda folder: True  # a fresh Mac
    ws.editor_check = lambda: None  # real windows (no runner-only shortcut)
    monkeypatch.setattr(type(rig.s), "_venv_will_build", lambda self, folder: True)
    monkeypatch.setattr(wsmod, "requirements", lambda graph, folder: [{"tool": "python", "label": "Python",
                                                                         "kind": "runtime", "needed": True, "ok": True}])
    monkeypatch.setattr(wsmod, "find_resources", lambda graph: [])
    release, built = threading.Event(), []

    def slow_venv(folder, python_lesson=False):
        built.append(python_lesson)
        release.wait(5)
        return False  # the build fails

    monkeypatch.setattr(wsmod, "ensure_lesson_venv", slow_venv)
    monkeypatch.setattr(G, "_venv_exists", lambda folder: False)

    async def go():
        await asyncio.wait_for(rig.s.learn("build a calculator in Python", mode="lesson"), 3)
        for _ in range(20):
            await asyncio.sleep(0.02)
        n = len(built)
        release.set()
        await rig.settle()
        await asyncio.sleep(0.05)
        await rig.settle()
        return n

    during = run(go())
    assert during == 1 and len(built) == 1, built  # one build, not a second queued behind the lock
    row = G.gate(rig.s).rows[G.VENV]
    assert row.status == G.FAILED
    built.clear()
    run(G.retry_rows(rig.s, [G.VENV]))  # Retry runs the one real job, once
    assert len(built) == 1


def test_the_deferred_open_waits_for_a_venv_build_already_running(tmp_path, monkeypatch):
    """The setup check got there first: VS Code waits for that build and opens after it; it never starts another."""
    rig, _screen, _calls = _lesson_rig(tmp_path, monkeypatch, _build)
    opened = _spy_open(rig)
    built = []
    monkeypatch.setattr(wsmod, "ensure_lesson_venv", lambda folder, python_lesson=False: built.append(folder) or True)

    async def go():
        G.gate(rig.s).start(G.VENV, "Python environment")
        task = asyncio.ensure_future(rig.s._open_editor_after_venv(str(tmp_path)))
        await asyncio.sleep(0.25)
        waiting = not opened and not task.done()
        G.gate(rig.s).finish(G.VENV, {"ok": True})
        await asyncio.wait_for(task, 2)
        return waiting

    assert run(go())
    assert not built and opened and rig.s.editor_open

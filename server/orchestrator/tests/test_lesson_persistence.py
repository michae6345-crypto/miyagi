"""Passed steps stay passed when a lesson is opened again (tester report, Nov 28: "a finished lesson was not saved:
reopening it treated a step he had passed as unfinished").

Two causes, both fixed here:
  * The launcher's Continue row sends library.start. The engine only restored a save made before an engine restart
    that the learner never ended; a save kept by the bar's End (`stopped`) or one on the recent list was dropped
    (curated.forget_saved) and the lesson started over at step 1 with nn.py reset to the starter.
  * A reconnecting app (the app reopened) got the finished lesson's last step as step.started and never its pass, so
    the drawer showed that passed step as the current, unfinished one.

Offline: stub modules, the curated lesson in a temp library, no editor, no companion, no model."""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

from server.orchestrator import curated, lesson_end, stage
from server.orchestrator.tests.test_demo_editor import (LESSON_ID, _engine, _old_demo_folder, _solved_step1,  # noqa: F401
                                                        lib_env)
from server.orchestrator.tests.test_session import run
from server.orchestrator.tests.test_stage import rig, settle  # noqa: F401


def _graph(folder: Path) -> dict:
    g = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))
    g["lesson"]["workdir"] = str(folder)
    return g


def _start_with(eng, cont: bool) -> None:
    """library.start as the app sends it: continue true only from a Continue row."""
    async def go():
        await eng.library_start("text-nn-from-scratch", cont=cont)
        await asyncio.sleep(0.05)
        await eng.session.drain()
    asyncio.run(go())


def _cont(eng) -> None:
    _start_with(eng, cont=True)


def test_start_lesson_without_continue_is_a_fresh_start(lib_env):  # noqa: F811
    """Review round 1: library.start also comes from Start lesson, onboarding, Up next and Plans. Only a Continue row
    sends continue: true; anything else starts at step 1 with the clean starter, a save kept by End or not."""
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    (folder / "nn.py").write_text(_solved_step1() + "\n# rehearsal\n", encoding="utf-8")
    store.save({"lessonId": LESSON_ID, "stepIndex": 3, "workdir": str(folder), "stopped": True,
                "lastActiveAt": time.time()}, graph=_graph(folder))
    eng, _ = _engine()
    _start_with(eng, cont=False)
    assert eng.session.idx == 0 and (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()
    assert eng.resumer._continue is None


def test_the_contract_carries_continue():
    from server.orchestrator import main

    msg = main.parse_command({"type": "library.start", "payload": {"id": "text-nn-from-scratch", "continue": True}})
    assert getattr(msg.payload, "continue_", None) is True
    msg = main.parse_command({"type": "library.start", "payload": {"id": "text-nn-from-scratch"}})
    assert not getattr(msg.payload, "continue_", None)


def test_a_cancelled_continue_never_arms_a_later_fresh_start(lib_env):  # noqa: F811
    """Review round 1: a Continue cancelled mid-load (End, a new learn) must not leave the restore armed: the next
    fresh start of the same lesson is step 1 on a clean nn.py."""
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    store.save({"lessonId": LESSON_ID, "stepIndex": 3, "workdir": str(folder), "stopped": True,
                "lastActiveAt": time.time()}, graph=_graph(folder))
    eng, _ = _engine()

    async def go():
        task = asyncio.ensure_future(eng._load_library(_graph(folder), "A neural net", cont=True))
        for _ in range(3):
            await asyncio.sleep(0)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        assert eng.resumer._continue is None

    asyncio.run(go())
    _start_with(eng, cont=False)
    assert eng.session.idx == 0 and (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()


def test_continue_after_end_keeps_the_place_and_the_code(lib_env):  # noqa: F811
    """End at step 4 (the save is kept `stopped`), then the launcher's Continue row (library.start): step 4 again,
    steps 1 to 3 passed, nn.py byte for byte. It used to start over at step 1 with the starter back in nn.py."""
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    mine = _solved_step1() + "\n# mine\n"
    (folder / "nn.py").write_text(mine, encoding="utf-8")
    store.save({"lessonId": LESSON_ID, "stepIndex": 3, "workdir": str(folder), "stopped": True,
                "lastActiveAt": time.time()}, graph=_graph(folder))
    eng, _ = _engine()
    _cont(eng)
    s = eng.session
    assert s.idx == 3 and s.step["id"] == "nn4"
    assert (folder / "nn.py").read_text(encoding="utf-8") == mine
    assert Path(s.workdir).resolve() == folder
    saved = store.load()
    assert saved["lessonId"] == LESSON_ID and saved["stepIndex"] == 3 and not saved.get("stopped")
    assert saved["passedSteps"] == ["nn1", "nn2", "nn3"]


def test_continue_from_the_recent_list(lib_env):  # noqa: F811
    """Another lesson replaced it (the recent list keeps its place): Continue still goes back to that step."""
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    mine = _solved_step1() + "\n# mine too\n"
    (folder / "nn.py").write_text(mine, encoding="utf-8")
    store.remember({"lessonId": LESSON_ID, "title": "A neural net from scratch", "mode": "lesson", "stepIndex": 2,
                    "stepCount": 6, "workdir": str(folder), "lastActiveAt": time.time()})
    eng, _ = _engine()
    _cont(eng)
    assert eng.session.idx == 2 and (folder / "nn.py").read_text(encoding="utf-8") == mine


def test_a_lesson_finished_since_its_save_starts_fresh(lib_env):  # noqa: F811
    """The history says it finished after that save was last active: Ready to run's replay, step 1 and the starter."""
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    store.remember({"lessonId": LESSON_ID, "stepIndex": 2, "workdir": str(folder), "lastActiveAt": time.time() - 60})
    store.record_completed(_graph(folder))
    assert store.saved_for(LESSON_ID) is None
    eng, _ = _engine()
    _cont(eng)
    assert eng.session.idx == 0 and (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()


def test_typing_the_goal_still_starts_over(lib_env):  # noqa: F811
    """Only Continue continues a save the learner ended: "Just teach me" with the goal again is a fresh start."""
    from server.orchestrator.session import LessonSession
    from server.sessions import store

    _, folder = lib_env
    store.save({"lessonId": LESSON_ID, "stepIndex": 3, "workdir": str(folder), "stopped": True})
    graph = _graph(folder)
    assert LessonSession._continues_save(graph) is False
    assert LessonSession._continues_save(graph, cont=True) is False  # no nn.py in that folder: nothing to keep
    _old_demo_folder(folder)
    assert LessonSession._continues_save(graph, cont=True) is True


def test_a_reopened_app_sees_the_finished_lessons_last_step_passed(rig):  # noqa: F811
    """The app reconnects after the lesson finished: the snapshot replays the last step (step.started) AND its pass
    (step.passed already: quiet, no card), then the completion card. Before, only step.started: step 6 looked open."""
    async def go():
        await rig.s.learn("anything", mode="demo")
        await settle(rig)
        for _ in range(6):
            assert await stage.next_step(rig.s)
            await settle(rig)
        assert lesson_end.finished(rig.s)
        snap = rig.s.snapshot()
        types = [t for t, _ in snap]
        i = types.index("step.started")
        passed = [p for t, p in snap if t == "step.passed"]
        assert passed == [{"stepId": "nn6", "already": True}] and types.index("step.passed") > i
        ending = lesson_end.card(rig.s)["title"]
        assert any(t == "card" and p.get("title") == ending for t, p in snap)  # then the completion card

    run(go())


def test_the_replayed_pass_never_clears_or_rewrites_the_save(tmp_path, monkeypatch):
    """A replayed step.passed (already, no next step) going through the session's emit is not a new finish."""
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path / "state"))
    from server.sessions import store
    from server.sessions.resume import Resumer

    class S:
        graph = {"lesson": {"id": "L"}, "steps": [{"id": "a"}]}
        steps = graph["steps"]
        idx, phase, step, passed, workdir, check_state = 0, "done", None, True, str(tmp_path), {}

        async def emit(self, t, p=None):
            return None

        async def load_graph(self, g):
            return None

        async def video_state(self, t, playing):
            return None

        def snapshot(self, **kw):
            return []

        async def resume(self):
            return None

        def resume_card(self):
            return {}

    store.save({"lessonId": "L", "stepIndex": 0, "lastActiveAt": 1.0})
    s = S()
    Resumer(s)
    asyncio.run(s.emit("step.passed", {"stepId": "a", "already": True}))
    assert store.load() is not None and store.completed() == []

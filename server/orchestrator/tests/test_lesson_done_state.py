"""A finished lesson is done everywhere (demo test 1, Nov 28, main 2a0e76c8, the curated NN lesson).

  G1  a finished lesson showed as in progress: home "Step 3 of 6 · Continue", launcher "2 of 6". A replay of it (started
      from the library after the finish) had left a save at step 3, and a save active after the finish was kept as
      Continue (progress.superseded).
  G2  typing the goal ("Just teach me") of that finished lesson continued the replay's step 3 on its old nn.py
      (curated.resumable_save / Resumer.load_graph: "a save the learner never ended").
  G4  after Reset + finishing again: Skills 0 of 13 (was 8 of 13). history.json keeps one entry per lesson, and the second
      finish (assisted steps drawn as learning) replaced the first one's skill map. Recently passed missed the new run
      (activity counts a step key once, ever, and only a counted pass joined `recent`).
  Eyuel: an ask after the last step passed did not know the lesson was done.

Offline: stub modules, the curated lesson in a temp library, a temp state dir, no editor, no model."""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

from server.orchestrator import curated
from server.orchestrator.tests.test_demo_editor import (LESSON_ID, _engine, _old_demo_folder, _solved_step1,  # noqa: F401
                                                        lib_env)


def _graph(folder: Path) -> dict:
    g = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))
    g["lesson"]["workdir"] = str(folder)
    return g


def _map(state: str) -> dict:
    labels = ["NumPy arrays", "Forward pass", "Backpropagation"]
    return {"track": "Neural networks", "headline": "x", "edges": [], "cross": [], "next": [],
            "nodes": [{"id": f"n{i}", "label": lb, "state": state} for i, lb in enumerate(labels)]}


def _finished_then_replayed(folder: Path) -> None:
    """The demo Mac before the test: the lesson finished, then a replay left a save at step 3 (not ended)."""
    from server.sessions import store

    _old_demo_folder(folder)
    (folder / "nn.py").write_text(_solved_step1() + "\n# the replay's code\n", encoding="utf-8")
    store.record_completed(_graph(folder))
    store.save({"lessonId": LESSON_ID, "title": "A neural net from scratch", "mode": "lesson", "stepIndex": 2,
                "stepCount": 6, "stepTitle": "Write the training loop", "workdir": str(folder),
                "lastActiveAt": time.time() + 60}, graph=_graph(folder))


def test_g1_a_finished_lesson_has_no_continue_row_anywhere(lib_env):  # noqa: F811
    from server.lesson import library
    from server.sessions import progress, store

    _, folder = lib_env
    _finished_then_replayed(folder)
    assert store.finished_before(LESSON_ID)
    assert not [r for r in library.listing()["continue"] if r["lessonId"] == LESSON_ID]
    p = progress.progress() or {}
    assert not [r for r in p.get("inProgress") or [] if r["lessonId"] == LESSON_ID]
    assert [r for r in p.get("completed") or [] if r["lessonId"] == LESSON_ID]  # shown as finished
    from server.orchestrator.main import contract_library

    items = contract_library(library.listing())["items"]
    assert items and not any(i.get("progress") for i in items)  # no "2 of 6" in the launcher
    eng, _ = _engine()
    assert eng.resumer.pending_offer() is None  # no "Continue where you left off?" card either


def test_a_lesson_never_finished_still_continues(lib_env):  # noqa: F811
    from server.lesson import library
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    store.save({"lessonId": LESSON_ID, "stepIndex": 2, "stepCount": 6, "workdir": str(folder),
                "lastActiveAt": time.time()}, graph=_graph(folder))
    assert [r for r in library.listing()["continue"] if r["lessonId"] == LESSON_ID]
    assert curated.resumable_save(_graph(folder)) == str(folder)


def test_g2_typing_the_goal_of_a_finished_lesson_starts_fresh(lib_env):  # noqa: F811
    from server.sessions import store

    _, folder = lib_env
    _finished_then_replayed(folder)
    assert curated.resumable_save(_graph(folder)) is None
    eng, _ = _engine()  # the save was there before this engine started (pending), as on the demo Mac

    async def go():
        await eng.session.learn_text("build a neural network")
        await asyncio.sleep(0.05)
        await eng.session.drain()
    asyncio.run(go())
    s = eng.session
    assert s.idx == 0 and s.step["id"] == "nn1"
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()  # a clean file
    assert list((folder.parent / ".miyagi-state" / "attempts").rglob("nn-*.py"))  # the replay's code kept aside
    assert store.finished_before(LESSON_ID)  # the history is untouched


def test_g4_reset_keeps_history_and_a_second_finish_keeps_mastery(lib_env):  # noqa: F811
    from server.sessions import progress, store

    _, folder = lib_env
    _old_demo_folder(folder)
    g = _graph(folder)
    store.record_completed(g, skill_map=_map("mastered"))
    eng, _ = _engine()

    async def reset():
        async def reply(t, p):
            return None
        await eng.library_reset(None, LESSON_ID, reply)
    asyncio.run(reset())
    assert store.finished_before(LESSON_ID)  # Reset never wipes the history
    # finish again with every step assisted: the card's map draws them as learning
    store.record_completed(g, skill_map=_map("learning"))
    assert store.attach_completion(LESSON_ID, _map("learning"), {"passed": 6, "skipped": 0, "total": 6})
    [e] = [e for e in store.completed() if e["lessonId"] == LESSON_ID]
    assert {n["state"] for n in e["skillMap"]["nodes"]} == {"mastered"} and e["runs"] == 2
    [t] = (progress.progress() or {})["skills"]
    assert t["mastered"] == t["total"] == 3  # Skills stays 3 of 3, never 0 of 3


def test_best_map_keeps_the_best_state_and_old_skills():
    from server.sessions.store import best_map

    old = _map("mastered")
    new = {**_map("next"), "nodes": _map("next")["nodes"][:2] + [{"id": "z", "label": "Training loop", "state": "learning"}]}
    out = best_map(old, new)
    states = {n["label"]: n["state"] for n in out["nodes"]}
    assert states == {"NumPy arrays": "mastered", "Forward pass": "mastered", "Training loop": "learning",
                      "Backpropagation": "mastered"}
    assert best_map(None, new) is new and best_map(old, None) is old
    assert best_map({**old, "track": "Python"}, new) is new  # another track: the newer map


def test_g4_a_second_run_shows_in_recently_passed(monkeypatch, tmp_path):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path))
    from server.sessions import activity as act

    a = act.Activity()
    row = {"lessonId": LESSON_ID, "stepId": "nn1", "stepTitle": "Build the network", "lessonTitle": "A neural net"}
    assert a.pass_step(f"{LESSON_ID}:nn1", row, 1000.0)[0] is True
    assert a.pass_step(f"{LESSON_ID}:nn2", {**row, "stepId": "nn2"}, 1001.0)[0] is True
    counted, marks = a.pass_step(f"{LESSON_ID}:nn1", {**row, "assisted": True}, 5000.0)
    assert counted is False and marks == [] and a.count == 2  # bon still counts a step once
    snap = a.snapshot(5000.0)["recent"]
    assert [r["stepId"] for r in snap] == ["nn1", "nn2"] and snap[0]["assisted"] is True  # newest first, one row each
    assert snap[0]["at"] == act.local_iso(5000.0)


def test_g4_the_feed_pushes_a_repass(monkeypatch, tmp_path):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path))
    from server.orchestrator.activity_feed import ActivityFeed
    from server.sessions import activity as act

    class S:
        graph = {"lesson": {"id": LESSON_ID, "title": "A neural net"}, "steps": [{"id": "nn1", "title": "Build"}]}

    pushed: list[str] = []

    async def push(t, p):
        pushed.append(t)

    async def go():
        clock = [1000.0]
        feed = ActivityFeed(push, data=act.Activity(), wall=lambda: clock[0])
        feed.asked = True
        feed._pushed_t = float("-inf")
        for t in (1000.0, 9000.0):
            clock[0] = t
            p = feed.annotate(S(), "step.passed", {"stepId": "nn1"})
            await feed.observe(S(), "step.passed", p)
            feed._pushed_t = float("-inf")
        await feed.flush()
        return feed
    feed = asyncio.run(go())
    assert pushed.count("activity") == 2  # the second (not counted) pass still refreshed Recently passed
    assert feed.a.count == 1


def test_eyuel_the_ask_knows_the_lesson_is_done(monkeypatch):
    import importlib

    ex = importlib.import_module("server.coach.explain")
    from server.coach import llm
    from server.orchestrator.session import LessonSession

    class Done:
        phase, passed, waiting_more = "done", True, False
        graph = {"lesson": {"id": "lesson-x"}}
        _lesson_id_of = staticmethod(LessonSession._lesson_id_of)

    assert LessonSession._lesson_status(Done()) == "done"
    calls: list[dict] = []

    async def fake(**kw):
        calls.append(kw)
        return llm.CallResult(data={"title": "Review", "body": "You built it."}, model="m", usage={}, latency_s=0.1)

    monkeypatch.setattr(llm, "structured_call_retrying", fake)
    step = {"id": "s6", "title": "Test it", "instructions": "Print the outputs."}
    asyncio.run(ex.explain(step, "what next?", {"lesson_status": "done"}))
    assert "LESSON STATUS: finished" in calls[-1]["user_text"]
    asyncio.run(ex.explain(step, "what next?", {}))
    assert "LESSON STATUS" not in calls[-1]["user_text"]  # unchanged when the lesson is still going

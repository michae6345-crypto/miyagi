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


# ------------------------------------------------------------------------------------------------ review round 1

def test_an_unfinished_lessons_ask_has_no_status_line(lib_env):  # noqa: F811
    import importlib

    from server.orchestrator.session import LessonSession
    from server.sessions import store

    _, folder = lib_env
    store.record_completed(_graph(folder))  # finished on an earlier run (a rehearsal)

    class Going:
        phase, passed, waiting_more = "active", False, False
        graph = {"lesson": {"id": LESSON_ID}}

    assert LessonSession._lesson_status(Going()) is None  # an earlier finish never shows
    assert "done_before" not in importlib.import_module("server.coach.explain").LESSON_STATUS


def test_a_hand_marked_lesson_keeps_its_continue_row(lib_env):  # noqa: F811
    from server.lesson import library
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    store._write_atomic(store._history(), [{"lessonId": LESSON_ID, "title": "A neural net", "covered": [],
                                            "finishedAt": time.time() - 60, "manual": True}])
    store.save({"lessonId": LESSON_ID, "stepIndex": 2, "stepCount": 6, "workdir": str(folder),
                "lastActiveAt": time.time()}, graph=_graph(folder))
    assert not store.finished_before(LESSON_ID)
    assert [r for r in library.listing()["continue"] if r["lessonId"] == LESSON_ID]


class _S:
    """The session bits Resumer reads: a one-step lesson whose last step passes."""

    def __init__(self, graph):
        self.graph, self.steps = graph, graph["steps"]
        self.idx, self.phase, self.step, self.passed, self.workdir, self.check_state = 0, "active", None, True, "/tmp", {}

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


def test_a_finished_demo_take_never_marks_the_real_lesson_finished(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path / "state"))
    from server.sessions import progress, store
    from server.sessions.resume import Resumer

    g = {"lesson": {"id": LESSON_ID, "title": "A neural net", "stage": {"take": 1}}, "steps": [{"id": "nn1", "title": "x"}]}
    s = _S(g)
    Resumer(s)
    asyncio.run(s.emit("step.passed", {"stepId": "nn1"}))
    assert store.completed() == [] and not store.finished_before(LESSON_ID)
    s2 = _S({"lesson": {"id": LESSON_ID, "title": "A neural net"}, "steps": [{"id": "nn1", "title": "x"}]})
    Resumer(s2)
    asyncio.run(s2.emit("step.passed", {"stepId": "nn1"}))  # the real lesson still records
    assert store.finished_before(LESSON_ID)
    # an entry tagged stage never counts as a finish either
    store._write_atomic(store._history(), [{"lessonId": "L2", "title": "t", "covered": [], "finishedAt": 5.0, "stage": True}])
    assert not store.finished_before("L2") and "L2" not in progress.finished_at(store.completed())


def test_a_step_built_map_never_carries_over_without_the_card(lib_env):  # noqa: F811
    """The card never attached (quit before it, an error, > 1 h): the step-built map (assisted steps as mastered) is
    provisional and a later run does not inherit it."""
    from server.sessions import store

    _, folder = lib_env
    g = _graph(folder)
    first = store.record_completed(g)  # no card: the map comes from the steps
    assert first["provisional"] is True and any(n["state"] == "mastered" for n in first["skillMap"]["nodes"])
    second = store.record_completed(g, skill_map=_map("learning"))
    assert "priorSkillMap" not in second and "provisional" not in second
    assert {n["state"] for n in second["skillMap"]["nodes"]} == {"learning"}
    # the card attached: the mark goes, and the next run keeps that card's mastery
    store.record_completed(g)
    assert store.attach_completion(LESSON_ID, _map("mastered"))
    [e] = [e for e in store.completed() if e["lessonId"] == LESSON_ID]
    assert "provisional" not in e
    third = store.record_completed(g, skill_map=_map("learning"))
    assert {n["state"] for n in third["skillMap"]["nodes"]} == {"mastered"}


def test_the_merged_headline_counts_the_merged_nodes():
    from server.sessions.store import best_map

    new = {**_map("learning"), "headline": "A net. Loss 0.8 → 0.001 in your last run. 3 learning in Neural networks."}
    out = best_map(_map("mastered"), new)
    assert out["headline"] == "A net. Loss 0.8 → 0.001 in your last run. 3 mastered in Neural networks."
    assert best_map(None, new)["headline"] == new["headline"]


def _interrupted_replay(folder: Path) -> str:
    from server.sessions import store

    _finished_then_replayed(folder)
    assert store.done_for(store.load())
    store.save({**store.load(), "interrupted": True})
    assert not store.done_for(store.load())
    return (folder / "nn.py").read_text(encoding="utf-8")


def test_a_replay_cut_off_by_a_quit_keeps_continue_and_the_card(lib_env):  # noqa: F811
    """Mid-replay engine restart (a deploy's /end "interrupted", an app quit): the save is marked, so the learner still
    gets the Continue row and the resume card. Unmarked, the lesson stays done."""
    from server.lesson import library

    _, folder = lib_env
    _interrupted_replay(folder)
    assert [r for r in library.listing()["continue"] if r["lessonId"] == LESSON_ID]
    eng, _ = _engine()
    assert eng.resumer.pending_offer() is not None
    assert curated.resumable_save(_graph(folder)) is None  # the typed-goal path: never this save
    assert curated.resumable_save(_graph(folder), cont=True) == str(folder)  # the Continue row's path


def test_an_interrupted_replay_typed_goal_is_step_1_and_continue_is_step_3(lib_env):  # noqa: F811
    """Coordinator, Nov 28: a typed goal ("Just teach me") of a lesson finished before always starts at step 1 on a
    clean nn.py, also over an interrupted save newer than the finish; Continue goes back to step 3, the files kept."""
    _, folder = lib_env
    _interrupted_replay(folder)
    eng, _ = _engine()

    async def typed():
        await eng.session.learn_text("build a neural network")
        await asyncio.sleep(0.05)
        await eng.session.drain()
    asyncio.run(typed())
    assert eng.session.idx == 0 and eng.session.step["id"] == "nn1"
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()

    _, folder2 = lib_env
    mine = _interrupted_replay(folder2)  # the same Mac state again, a new engine, then the Continue row
    eng2, _ = _engine()

    async def cont():
        await eng2.library_start("text-nn-from-scratch", cont=True)
        await asyncio.sleep(0.05)
        await eng2.session.drain()
    asyncio.run(cont())
    assert eng2.session.idx == 2 and eng2.session.step["id"] == "nn3"
    assert (folder2 / "nn.py").read_text(encoding="utf-8") == mine


def test_save_progress_marks_the_save_interrupted(lib_env):  # noqa: F811
    from server.sessions import store

    _, folder = lib_env
    _old_demo_folder(folder)
    eng, _ = _engine()

    async def go():
        await eng.library_start("text-nn-from-scratch")
        await asyncio.sleep(0.05)
        await eng.session.drain()
    asyncio.run(go())
    eng.save_progress()  # the app left / the engine stops
    assert store.load().get("interrupted") is True
    eng.resumer.save_now()  # the learner goes on: an ordinary save drops the mark
    assert not store.load().get("interrupted")


# ------------------------------------------------------------------------------------------------ review round 2

def test_interrupted_replay_shows_on_home_and_launcher_a_plain_finish_on_neither(lib_env):  # noqa: F811
    """Home's Continue (progress.inProgress) and the launcher (library item progress) follow one engine rule."""
    from server.lesson import library
    from server.orchestrator.main import contract_library
    from server.sessions import progress, store

    _, folder = lib_env
    _finished_then_replayed(folder)  # plain: a finished lesson's replay save, not interrupted
    assert not [r for r in (progress.progress() or {}).get("inProgress") or [] if r["lessonId"] == LESSON_ID]
    assert not any(i.get("progress") for i in contract_library(library.listing())["items"])
    store.save({**store.load(), "interrupted": True})  # the same replay, cut off by a quit
    home = [r for r in (progress.progress() or {}).get("inProgress") or [] if r["lessonId"] == LESSON_ID]
    assert home and home[0]["stepIndex"] == 2 and home[0].get("libraryId")
    launcher = [i["progress"] for i in contract_library(library.listing())["items"] if i.get("progress")]
    assert launcher == [{"stepIndex": 2, "stepTitle": "Write the training loop", "total": 6}]


def _resumer_with_save(tmp_path, monkeypatch, reason: str):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path / "state"))
    from server.sessions import store
    from server.sessions.resume import Resumer

    g = {"lesson": {"id": "L", "title": "t"}, "steps": [{"id": "a", "title": "x"}, {"id": "b", "title": "y"}]}
    store.save({"lessonId": "L", "title": "t", "stepIndex": 1, "stepCount": 2, "lastActiveAt": 10.0,
                "interrupted": True}, graph=g)
    s = _S(g)
    r = Resumer(s)
    r._pending = False  # the save is the running lesson's own
    asyncio.run(s.emit("lesson.ended", {"reason": reason}))
    return store


def test_the_bars_end_drops_the_interrupted_mark(tmp_path, monkeypatch):
    store = _resumer_with_save(tmp_path, monkeypatch, "stopped")
    saved = store.load()
    assert saved["stopped"] is True and "interrupted" not in saved


def test_a_new_lesson_puts_the_save_on_recent_without_the_mark(tmp_path, monkeypatch):
    store = _resumer_with_save(tmp_path, monkeypatch, "new lesson")
    assert store.load() is None
    [row] = store.recent()
    assert row["lessonId"] == "L" and "interrupted" not in row


def test_an_interrupted_end_keeps_the_mark_any_other_end_drops_it(tmp_path, monkeypatch):
    store = _resumer_with_save(tmp_path, monkeypatch, "interrupted")
    assert store.load()["interrupted"] is True
    from server.sessions.resume import Resumer

    g = {"lesson": {"id": "L", "title": "t"}, "steps": [{"id": "a"}]}
    s = _S(g)
    Resumer(s)  # pending: a save from before this engine started
    asyncio.run(s.emit("lesson.ended", {"reason": "something else"}))
    assert store.load() is not None and "interrupted" not in store.load()


def test_manual_unmarked_and_stage_entries_are_not_finishes(lib_env):  # noqa: F811
    from server.sessions import progress, store

    store._write_atomic(store._history(), [
        {"lessonId": "M", "title": "Marked", "covered": [], "finishedAt": 5.0, "manual": True},
        {"lessonId": "U", "title": "Unmarked", "covered": [], "finishedAt": 6.0, "unmarked": True},
        {"lessonId": "S", "title": "Demo", "covered": [], "finishedAt": 7.0, "stage": True},
        {"lessonId": "R", "title": "Real", "covered": [], "finishedAt": 8.0}])
    fin = progress.finished_at(store.completed())
    assert set(fin) == {"R"}
    assert not any(store.finished_before(x) for x in "MUS") and store.finished_before("R")
    done = {r["lessonId"]: r for r in (progress.progress() or {})["completed"]}
    assert set(done) == {"M", "R"} and done["M"]["manual"] is True and "manual" not in done["R"]
    from server.orchestrator.main import contract_progress

    wire = {r["lessonId"]: r for r in contract_progress(progress.progress())["completed"]}
    assert wire["M"]["manual"] is True and "manual" not in wire["R"]  # the app's isFinished / Recent read it


def test_an_unattached_provisional_map_never_shows_mastered(lib_env):  # noqa: F811
    from server.sessions import progress, skills_graph, store

    _, folder = lib_env
    entry = store.record_completed(_graph(folder))  # the card never attached: step-built, assisted steps "passed"
    assert entry["provisional"] and any(n["state"] == "mastered" for n in entry["skillMap"]["nodes"])
    p = progress.progress() or {}
    assert not any(t["mastered"] for t in p.get("skills") or [])
    g = skills_graph.build_graph(store.completed())
    assert not any(sk.get("state") == "mastered" for sk in (g or {}).get("skills") or [])
    # a second, unattached run shows the first run's card map (priorSkillMap), never its own step-built one
    store.attach_completion(LESSON_ID, _map("mastered"))
    store.record_completed(_graph(folder))
    [t] = (progress.progress() or {})["skills"]
    assert t["track"] == "Neural networks" and {s["state"] for s in t["skills"]} == {"mastered"} and t["total"] == 3

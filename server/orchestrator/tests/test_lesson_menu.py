"""Nov 28 (lesson menu): library.reset starts one lesson over, library.remove takes one off the library.

Testers found starting a lesson over, or switching lessons, hard. Reset drops the save and the Continue row (the next
start is step 1, no resume card) and sets the learner's files aside (never deleted); Remove moves the cached lesson to
a sibling folder (recoverable) and never touches the lesson folder. Offline: stub modules, a recording workspace, a
fake screen reader; never the real editor, `open` or Electron."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from server.orchestrator import curated, stubs
from server.orchestrator.tests.test_demo_editor import (LESSON_ID, LID, _engine, _old_demo_folder, _solved_step1,
                                                        _start, _step1_not_passed, lib_env)  # noqa: F401 - fixture

OTHER_LID = "vid-menu-test"
OTHER_LESSON = "lesson-menu-test"


def _other_graph() -> dict:
    g = stubs.load_fixture_lesson()
    g["lesson"]["id"] = OTHER_LESSON  # never the hero lesson (its folder is the repo's demo folder)
    g["lesson"]["title"] = "Menu test lesson"
    g["lesson"].pop("workdir", None)
    return g


@pytest.fixture
def menu_env(lib_env, tmp_path):
    """lib_env (the curated lesson in the library) plus one ordinary cached lesson."""
    lib = tmp_path / "library"
    (lib / f"{OTHER_LID}.json").write_text(json.dumps(_other_graph()), encoding="utf-8")
    return lib_env


def _call(coro_fn) -> list[tuple[str, dict]]:
    """Run one engine call with a recording reply; returns what it answered."""
    got: list[tuple[str, dict]] = []

    async def reply(type_: str, payload: dict) -> None:
        got.append((type_, payload))

    asyncio.run(coro_fn(reply))
    return got


def _dispatch(eng, raw: dict) -> list[tuple[str, dict]]:
    """eng.dispatch with ws=None: replies go through hub.emit, recorded here."""
    got: list[tuple[str, dict]] = []

    async def emit(type_: str, payload: dict, *a, **k) -> None:
        got.append((type_, payload))

    eng.hub.emit = emit
    asyncio.run(eng.dispatch(raw))
    return got


def _ids(listing: dict) -> list[str]:
    return [it["id"] for it in listing.get("items") or []]


def test_engine_lists_both_commands(menu_env):
    eng, _ = _engine()
    caps = eng.capabilities()
    assert "library.reset" in caps and "library.remove" in caps


def test_reset_starts_the_curated_lesson_over_at_step_one(menu_env):
    from server.sessions import store

    root, folder = menu_env
    _old_demo_folder(folder)
    mine = _solved_step1() + "\n# mine\n"
    (folder / "nn.py").write_text(mine, encoding="utf-8")
    # a save the learner never ended past step 1: without a reset, library.start would continue there
    store.save({"lessonId": LESSON_ID, "stepIndex": 2, "workdir": str(folder)})
    eng, _ = _engine()

    got = _call(lambda reply: eng.library_reset(LID, None, reply))
    assert [t for t, _ in got] == ["library"]
    assert LID in _ids(got[0][1])
    assert store.load() is None  # no save: no resume card, no Continue row
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()
    kept = list((root / ".miyagi-state" / "attempts" / folder.name).glob("nn-*.py"))
    assert [k.read_text(encoding="utf-8") for k in kept] == [mine]  # the learner's file, kept aside

    _start(eng)
    _step1_not_passed(eng.session)
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()


def test_reset_sets_an_ordinary_lessons_files_aside_and_keeps_it_in_recent_at_step_one(menu_env, tmp_path):
    from server.lesson import library
    from server.orchestrator import workspace as wsmod
    from server.sessions import store

    graph = _other_graph()
    folder = Path(wsmod.lesson_folder(graph))
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "mine.py").write_text("print('my work')\n", encoding="utf-8")
    store.remember({"lessonId": OTHER_LESSON, "title": "Menu test lesson", "stepIndex": 3, "stepCount": 5})
    assert any(r.get("lessonId") == OTHER_LESSON for r in library.listing()["continue"])

    eng, _ = _engine()
    got = _call(lambda reply: eng.library_reset(OTHER_LID, None, reply))
    assert [t for t, _ in got] == ["library"]
    # G4: the place stays in Recent, moved back to step 1 (never deleted)
    row = next(r for r in store.recent() if r.get("lessonId") == OTHER_LESSON)
    assert row["stepIndex"] == 0 and row["stepCount"] == len(_other_graph()["steps"])
    assert any(r.get("lessonId") == OTHER_LESSON and r.get("stepIndex") == 0 for r in got[0][1].get("continue") or [])
    assert eng.session.graph is None  # a card's Restart resets only: no start, no window
    assert not (folder / "mine.py").exists()
    aside = list((folder / ".miyagi-previous").glob("*/mine.py"))
    assert len(aside) == 1 and aside[0].read_text(encoding="utf-8") == "print('my work')\n"
    assert (tmp_path / "library" / f"{OTHER_LID}.json").exists()  # still in the library


def test_reset_by_engine_lesson_id_alone(menu_env):
    from server.sessions import store

    store.remember({"lessonId": OTHER_LESSON, "title": "Menu test lesson", "stepIndex": 1})
    eng, _ = _engine()
    got = _call(lambda reply: eng.library_reset(None, OTHER_LESSON, reply))
    assert [t for t, _ in got] == ["library"]
    assert [(r["lessonId"], r["stepIndex"]) for r in store.recent()] == [(OTHER_LESSON, 0)]


def _recording(eng) -> list[tuple[str, dict]]:
    """Every event the session emits, in order (the engine's real emit still runs)."""
    seen: list[tuple[str, dict]] = []
    real_emit = eng.session.emit

    async def emit(type_, payload=None, *a, **k):
        seen.append((type_, payload or {}))
        return await real_emit(type_, payload, *a, **k)

    eng.session.emit = emit
    return seen


def _no_model_no_window(monkeypatch, eng):
    """A model-written scaffold, a layout restore (windows moved back) or a Library / home open fails the test."""
    from server.orchestrator import workspace as wsmod

    def boom(*a, **k):
        raise AssertionError("an in-lesson restart must not call this")

    monkeypatch.setattr(wsmod, "prepare", boom)
    monkeypatch.setattr(eng.workspace, "restore_layout", boom)


def _restart_running(eng, lesson_id: str | None = LESSON_ID) -> list[tuple[str, dict]]:
    """The lesson panel / Home / Progress live card send lessonId (the app's start guard follows only that)."""
    async def go(reply):
        await eng.library_reset(LID, lesson_id, reply)
        await asyncio.sleep(0.05)
        await eng.session.drain()

    return _call(go)


def test_restart_of_the_running_curated_lesson_happens_in_place(menu_env, monkeypatch):
    """G3 (demo test 1): Restart from step 1 in the lesson panel keeps the SAME lesson open at step 1, nn.py back to the
    starter (the learner's kept in attempts), VS Code where it was, zero model calls, no other lesson."""
    from server.sessions import store

    root, folder = menu_env
    eng, _ = _engine()
    _start(eng)
    s = eng.session
    mine = _solved_step1() + "\n# mine\n"
    (folder / "nn.py").write_text(mine, encoding="utf-8")
    store.save({"lessonId": LESSON_ID, "title": "A neural net from scratch", "stepIndex": 2, "workdir": str(folder)})
    _no_model_no_window(monkeypatch, eng)
    seen = _recording(eng)
    got = _restart_running(eng)
    assert [t for t, _ in got] == ["library"]
    assert s.graph is not None and s._lesson_id_of(s.graph) == LESSON_ID  # the same lesson, still open
    _step1_not_passed(s)
    types = [t for t, _ in seen]
    assert "lesson.ready" in types and "step.started" in types
    assert types.index("lesson.ready") < types.index("step.started")
    ready = next(p for t, p in seen if t == "lesson.ready")
    assert ready["lesson"]["id"] == LESSON_ID
    first = next(p for t, p in seen if t == "step.started")
    assert first.get("stepId") == "nn1" or first.get("index") == 0
    ended = [p for t, p in seen if t == "lesson.ended"]
    assert [e.get("reason") for e in ended] == ["new lesson"]  # quiet: no "stopped" (no Undo card), no home
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()
    kept = list((root / ".miyagi-state" / "attempts" / folder.name).glob("nn-*.py"))
    assert mine in [k.read_text(encoding="utf-8") for k in kept]
    assert Path(s.workdir).resolve() == folder


def test_restart_then_finishing_again_keeps_skills_history_recent_and_activity(menu_env, monkeypatch, tmp_path):
    """G4: a restart and an assisted second run never lower Skills, never drop the history entry, Recently passed
    shows the new run, and the lesson stays in Recent."""
    from server.orchestrator import activity_feed
    from server.sessions import activity as act
    from server.sessions import progress, store

    from server.lesson.skillmap import skill_map

    graph = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))
    ids = [st["id"] for st in graph["steps"]]
    # the real call shape (sessions/resume.py, then lesson_end.py): record_completed(graph) with no map, then the card's
    # map through attach_completion. The first run: every step passed unassisted -> mastered skills.
    store.record_completed(graph)
    store.attach_completion(LESSON_ID, skill_map(graph, {"passed": ids, "skipped": []}), {"passed": 6, "skipped": 0, "total": 6})
    first = progress.progress()["skills"]
    mastered_before = sum(t["mastered"] for t in first)
    assert mastered_before > 0
    eng, _ = _engine()

    async def push(*a, **k):
        return None

    feed = activity_feed.ActivityFeed(push, data=act.Activity())
    eng.activity = feed
    key = f"{LESSON_ID}:nn1"
    feed.a.pass_step(key, {"lessonId": LESSON_ID, "stepId": "nn1", "stepTitle": "Step 1"}, 1_000.0)
    count = feed.a.count
    store.remember({"lessonId": LESSON_ID, "title": "A neural net from scratch", "stepIndex": 3, "stepCount": 6})

    _call(lambda reply: eng.library_reset(LID, None, reply))
    assert store.completed() and store.completed()[-1]["lessonId"] == LESSON_ID  # history kept
    assert [(r["lessonId"], r["stepIndex"]) for r in store.recent()] == [(LESSON_ID, 0)]  # still in Recent

    # the second run: every step assisted ("Do it for me"): its own map says "learning" only
    assisted_map = skill_map(graph, {"passed": ids, "skipped": [], "assisted": ids})
    assert not any(n["state"] == "mastered" for n in assisted_map["nodes"])
    feed.a.pass_step(key, {"lessonId": LESSON_ID, "stepId": "nn1", "stepTitle": "Step 1"}, 2_000.0)
    store.record_completed(graph)
    store.attach_completion(LESSON_ID, assisted_map, {"passed": 6, "skipped": 0, "total": 6})
    entry = store.completed()[-1]
    assert "_prevMap" not in entry  # private, dropped once the card's map is in
    tally = sum(n["state"] == "mastered" for n in entry["skillMap"]["nodes"])
    assert f"{tally} mastered" in entry["skillMap"]["headline"]  # the headline follows the kept states

    after = progress.progress()["skills"]
    assert sum(t["mastered"] for t in after) == mastered_before  # Skills never drop (was 8 of 13 -> 0 of 13)
    assert len([e for e in store.completed() if e["lessonId"] == LESSON_ID]) == 1
    assert feed.a.count == count  # bon: a key counts once, ever
    assert [r["key"] for r in feed.a.recent] == [key]  # one row per key: the new run's pass, moved up to now
    assert feed.a.recent[-1]["at"] == act.iso(2_000.0)
    assert sum(feed.a.day_steps.values()) <= feed.a.count  # this week's steps never exceed steps passed
    assert feed.a.pass_step(key, {"lessonId": LESSON_ID, "stepId": "nn1"}, 3_000.0) == (False, [])
    assert feed.a.recent[-1]["at"] == act.iso(2_000.0)  # only once per restart
    assert act.Activity(feed.a.to_json()).again == feed.a.again  # kept across an engine restart


def test_remove_hides_the_lesson_and_keeps_it_on_disk(menu_env, tmp_path):
    from server.lesson import library
    from server.orchestrator import workspace as wsmod
    from server.sessions import store

    folder = Path(wsmod.lesson_folder(_other_graph()))
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "mine.py").write_text("x = 1\n", encoding="utf-8")
    store.remember({"lessonId": OTHER_LESSON, "title": "Menu test lesson", "stepIndex": 1})
    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.remove", "payload": {"id": OTHER_LID}})
    assert [t for t, _ in got] == ["library"]
    assert OTHER_LID not in _ids(got[0][1]) and LID in _ids(got[0][1])
    assert OTHER_LID not in _ids(library.listing())
    assert not (tmp_path / "library" / f"{OTHER_LID}.json").exists()
    assert (tmp_path / "library-removed" / f"{OTHER_LID}.json").is_file()  # recoverable
    assert (folder / "mine.py").read_text(encoding="utf-8") == "x = 1\n"  # the lesson folder untouched
    assert store.recent() == []  # no Continue row left for it


def test_unknown_ids_answer_an_error_without_crashing(menu_env):
    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.remove", "payload": {"id": "no-such-lesson"}})
    assert [t for t, _ in got] == ["error"]
    got = _dispatch(eng, {"type": "library.reset", "payload": {"id": "no-such-lesson"}})
    assert [t for t, _ in got] == ["error"]
    got = _dispatch(eng, {"type": "library.reset", "payload": {"lessonId": "never-seen"}})
    assert [t for t, _ in got] == ["error"]
    got = _dispatch(eng, {"type": "library.reset", "payload": {}})
    assert [t for t, _ in got] == ["error"]
    with pytest.raises(Exception):  # a path is never an id: the contract rejects it before the engine acts
        _dispatch(eng, {"type": "library.remove", "payload": {"id": "../etc"}})
    assert eng.session.graph is None


def test_reset_keeps_history_and_pushes_plans_when_a_plan_links_it(menu_env, monkeypatch):
    from server.orchestrator import lesson_menu
    from server.sessions import store

    store.record_completed(_other_graph())
    before = store.completed()
    monkeypatch.setattr(lesson_menu, "plan_links", lambda lid, les: True)
    eng, _ = _engine()
    pushed: list[int] = []

    async def push_plans() -> None:
        pushed.append(1)

    eng.push_plans = push_plans
    _call(lambda reply: eng.library_reset(OTHER_LID, None, reply))
    assert pushed == [1]
    assert store.completed() == before  # finished-lesson history is the learner's


def test_remove_keeps_the_curated_demo_lesson(menu_env, tmp_path):
    """The NN demo lesson never leaves the library (nothing in the UI brings a removed lesson back)."""
    from server.lesson import library
    from server.orchestrator import lesson_menu

    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.remove", "payload": {"id": LID}})
    assert got == [("error", {"message": lesson_menu.KEPT})]
    assert LID in _ids(library.listing())
    assert (tmp_path / "library" / f"{LID}.json").is_file()


# ================================================================================ lesson menu v2 (Nov 28)
# library.restore (the Undo after a remove), library.open_folder (VS Code, patched: never a real window) and
# library.mark (the learner's own done / not done: never a counted pass).


@pytest.fixture
def opened(monkeypatch):
    """server.workspace.editor.open_editor patched: records the folders, never opens VS Code. A model-written scaffold
    (workspace.prepare) fails the test."""
    from server.orchestrator import workspace as wsmod
    from server.workspace import editor

    seen: list[tuple[str, dict]] = []

    def fake_open(path, file=None, **kw):
        seen.append((str(path), kw))
        return True

    def no_model(*a, **k):
        raise AssertionError("open_folder must never scaffold with a model call")

    monkeypatch.setattr(editor, "open_editor", fake_open)
    monkeypatch.setattr(wsmod, "prepare", no_model)
    return seen


def test_engine_lists_the_v2_commands(menu_env):
    from shared.contracts.events import APP_COMMANDS, V2_CAPABILITIES

    eng, _ = _engine()
    caps = eng.capabilities()
    for t in ("library.restore", "library.open_folder", "library.mark"):
        assert t in caps and t in V2_CAPABILITIES and t in APP_COMMANDS, t


def test_restore_round_trip(menu_env, tmp_path):
    from server.lesson import library

    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.remove", "payload": {"id": OTHER_LID}})
    assert [t for t, _ in got] == ["library"] and OTHER_LID not in _ids(got[0][1])
    got = _dispatch(eng, {"type": "library.restore", "payload": {"id": OTHER_LID}})
    assert [t for t, _ in got] == ["library"]
    assert OTHER_LID in _ids(got[0][1]) and OTHER_LID in _ids(library.listing())
    assert (tmp_path / "library" / f"{OTHER_LID}.json").is_file()
    assert not (tmp_path / "library-removed" / f"{OTHER_LID}.json").exists()
    # a second Undo of a lesson already back just answers
    got = _dispatch(eng, {"type": "library.restore", "payload": {"id": OTHER_LID}})
    assert [t for t, _ in got] == ["library"]


def test_restore_brings_back_the_newest_copy(menu_env, tmp_path):
    from server.lesson import library

    removed = tmp_path / "library-removed"
    removed.mkdir()
    older = _other_graph()
    older["lesson"]["title"] = "Older copy"
    (removed / f"{OTHER_LID}.json").write_text(json.dumps(older), encoding="utf-8")
    eng, _ = _engine()
    _dispatch(eng, {"type": "library.remove", "payload": {"id": OTHER_LID}})  # lands as <id>.1.json
    assert (removed / f"{OTHER_LID}.1.json").is_file()
    assert library.restore(OTHER_LID) is not None
    assert json.loads((tmp_path / "library" / f"{OTHER_LID}.json").read_text())["lesson"]["title"] == "Menu test lesson"
    assert (removed / f"{OTHER_LID}.json").is_file()  # the older copy stays aside


def test_restore_unknown_answers_an_error(menu_env):
    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.restore", "payload": {"id": "never-removed"}})
    assert [t for t, _ in got] == ["error"]
    with pytest.raises(Exception):
        _dispatch(eng, {"type": "library.restore", "payload": {"id": "../etc"}})


def test_open_folder_opens_the_library_folder_in_vscode(menu_env, opened):
    from server.orchestrator import workspace as wsmod

    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.open_folder", "payload": {"id": OTHER_LID}})
    assert [t for t, _ in got] == ["library"]
    want = Path(wsmod.lesson_folder(_other_graph())).resolve()
    assert [Path(p).resolve() for p, _ in opened] == [want]
    assert want.is_dir()  # made, as library.start makes it
    assert opened[0][1].get("arrange_windows") is False  # no windows moved from the menu


def test_open_folder_of_the_curated_lesson_never_resets_its_file(menu_env, opened):
    _, folder = menu_env
    folder.mkdir(parents=True, exist_ok=True)
    mine = _solved_step1() + "\n# mine\n"
    (folder / "nn.py").write_text(mine, encoding="utf-8")
    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.open_folder", "payload": {"id": LID}})
    assert [t for t, _ in got] == ["library"]
    assert [Path(p).resolve() for p, _ in opened] == [folder]
    assert (folder / "nn.py").read_text(encoding="utf-8") == mine


def test_open_folder_prefers_the_learners_saved_folder(menu_env, opened, tmp_path):
    from server.sessions import store

    mine = tmp_path / "elsewhere"
    mine.mkdir()
    store.remember({"lessonId": OTHER_LESSON, "title": "Menu test lesson", "stepIndex": 1, "workdir": str(mine)})
    eng, _ = _engine()
    got = _dispatch(eng, {"type": "library.open_folder", "payload": {"lessonId": OTHER_LESSON}})
    assert [t for t, _ in got] == ["library"]
    assert [Path(p).resolve() for p, _ in opened] == [mine.resolve()]


def test_open_folder_unknown_and_a_failed_open_answer_errors(menu_env, opened, monkeypatch):
    from server.orchestrator import lesson_menu

    eng, _ = _engine()
    assert [t for t, _ in _dispatch(eng, {"type": "library.open_folder", "payload": {"id": "no-such-lesson"}})] == ["error"]
    assert [t for t, _ in _dispatch(eng, {"type": "library.open_folder", "payload": {}})] == ["error"]
    assert opened == []
    monkeypatch.setattr(lesson_menu, "open_in_vscode", lambda folder: False)
    got = _dispatch(eng, {"type": "library.open_folder", "payload": {"id": OTHER_LID}})
    assert got == [("error", {"message": lesson_menu.NOT_OPENED})]


def _skills_and_review():
    """What a manual mark must never change: the skill maps the history carries and the review schedule's input."""
    from server.sessions import store

    return [e.get("skillMap") for e in store.completed() if e.get("skillMap")], \
        [e.get("covered") for e in store.completed() if e.get("covered")]


def test_mark_done_and_not_done_round_trip(menu_env):
    from server.sessions import progress, store

    eng, _ = _engine()
    before = _skills_and_review()
    got = _dispatch(eng, {"type": "library.mark", "payload": {"id": OTHER_LID, "done": True}})
    assert [t for t, _ in got] == ["library", "progress"]
    done = [r for r in got[1][1].get("completed") or [] if r.get("lessonId") == OTHER_LESSON]
    assert len(done) == 1 and done[0].get("libraryId") == OTHER_LID
    entry = next(e for e in store.completed() if e["lessonId"] == OTHER_LESSON)
    assert entry.get("manual") is True and not entry.get("skillMap") and entry.get("covered") == []
    assert _skills_and_review() == before  # never a counted pass

    got = _dispatch(eng, {"type": "library.mark", "payload": {"id": OTHER_LID, "done": False}})
    assert [t for t, _ in got] == ["library", "progress"]
    assert not any(r.get("lessonId") == OTHER_LESSON for r in got[1][1].get("completed") or [])
    assert not any(e["lessonId"] == OTHER_LESSON for e in store.completed())  # a manual mark leaves nothing behind
    assert not any(r.get("lessonId") == OTHER_LESSON for r in (progress.progress() or {}).get("completed") or [])


def test_unmark_of_a_real_finish_keeps_its_skill_map(menu_env):
    from server.sessions import progress, store

    store.record_completed(_other_graph())
    real = next(e for e in store.completed() if e["lessonId"] == OTHER_LESSON)
    eng, _ = _engine()
    _dispatch(eng, {"type": "library.mark", "payload": {"lessonId": OTHER_LESSON, "done": False}})
    kept = next(e for e in store.completed() if e["lessonId"] == OTHER_LESSON)
    assert kept.get("unmarked") is True and kept.get("skillMap") == real.get("skillMap")
    assert not any(r.get("lessonId") == OTHER_LESSON for r in (progress.progress() or {}).get("completed") or [])
    _dispatch(eng, {"type": "library.mark", "payload": {"lessonId": OTHER_LESSON, "done": True}})
    back = next(e for e in store.completed() if e["lessonId"] == OTHER_LESSON)
    assert "unmarked" not in back and not back.get("manual") and back.get("skillMap") == real.get("skillMap")
    assert len([e for e in store.completed() if e["lessonId"] == OTHER_LESSON]) == 1


def test_mark_marks_a_linked_plan_lesson_and_pushes_plans(menu_env, monkeypatch):
    from server.orchestrator import lesson_menu

    calls: list[tuple] = []
    monkeypatch.setattr(lesson_menu, "mark_plans", lambda lid, les, done: calls.append((lid, les, done)) or True)
    eng, _ = _engine()
    pushed: list[int] = []

    async def push_plans() -> None:
        pushed.append(1)

    eng.push_plans = push_plans
    _dispatch(eng, {"type": "library.mark", "payload": {"id": OTHER_LID, "done": True}})
    assert calls == [(OTHER_LID, OTHER_LESSON, True)] and pushed == [1]


def test_mark_plans_uses_the_plan_cards_own_mark(menu_env, monkeypatch):
    from server.orchestrator import lesson_menu
    from server.plans import progress as plans_progress

    data = {"plans": {"intro-python": {"started": {"1": {"at": 1.0, "libraryId": OTHER_LID}}}}}
    monkeypatch.setattr(plans_progress, "_load", lambda: data)
    marks: list[tuple] = []
    monkeypatch.setattr(plans_progress, "mark_done", lambda key, i, done=True: marks.append((key, i, done)) or {})
    assert lesson_menu.mark_plans(OTHER_LID, None, True) is True
    assert marks == [("intro-python", 1, True)]
    assert lesson_menu.mark_plans("other-id", "other-lesson", True) is False


def test_mark_unknown_answers_an_error(menu_env):
    eng, _ = _engine()
    assert [t for t, _ in _dispatch(eng, {"type": "library.mark", "payload": {"id": "no-such-lesson", "done": True}})] == ["error"]
    assert [t for t, _ in _dispatch(eng, {"type": "library.mark", "payload": {"lessonId": "never-seen", "done": True}})] == ["error"]
    with pytest.raises(Exception):  # done is required
        _dispatch(eng, {"type": "library.mark", "payload": {"id": OTHER_LID}})


def test_curated_demo_lesson_still_cannot_be_removed_and_restore_leaves_it(menu_env, tmp_path):
    from server.lesson import library
    from server.orchestrator import lesson_menu

    eng, _ = _engine()
    assert _dispatch(eng, {"type": "library.remove", "payload": {"id": LID}}) == [("error", {"message": lesson_menu.KEPT})]
    got = _dispatch(eng, {"type": "library.restore", "payload": {"id": LID}})  # already in the library: just answers
    assert [t for t, _ in got] == ["library"]
    assert LID in _ids(library.listing())
    assert not (tmp_path / "library-removed" / f"{LID}.json").exists()


def test_a_manual_mark_never_finishes_a_save(menu_env):
    """Review round 1: a manual mark is not a finish: the save stays resumable (the curated nn.py is never reset by
    it), its in-progress row and skills stay, and it never pushes a real finish out of the history."""
    from server.sessions import progress, store

    store.save({"lessonId": OTHER_LESSON, "title": "Menu test lesson", "stepIndex": 2, "lastActiveAt": 1.0})
    assert store.mark_finished(OTHER_LESSON, "Menu test lesson", True)
    assert store.saved_for(OTHER_LESSON) is not None
    assert OTHER_LESSON not in progress.finished_at(store.completed())
    store._write_atomic(store._history(), [])
    real = {"lessonId": "real-0", "title": "Real", "covered": [], "finishedAt": 1.0}
    store._write_atomic(store._history(), [real] + [{"lessonId": f"m{i}", "title": "M", "covered": [], "finishedAt": 2.0,
                                                    "manual": True} for i in range(store.HISTORY_MAX - 1)])
    store.mark_finished("one-more", "One more", True)
    rows = store.completed()
    assert len(rows) == store.HISTORY_MAX and rows[0]["lessonId"] == "real-0"


def test_a_first_run_with_do_it_for_me_keeps_the_cards_map(menu_env):
    """Review round 2: record_completed(graph) (no map: every non-skipped step reads mastered) then the card's own map
    (assisted steps: learning). With no earlier run, the history says what the card said, never more."""
    from server.lesson.skillmap import skill_map
    from server.sessions import store

    graph = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))
    ids = [st["id"] for st in graph["steps"]]
    card = skill_map(graph, {"passed": ids, "skipped": [], "assisted": ids[1:]})
    store.record_completed(graph)
    store.attach_completion(LESSON_ID, card, {"passed": 6, "skipped": 0, "total": 6})
    entry = store.completed()[-1]
    assert entry["skillMap"] == card and "_prevMap" not in entry


def test_a_restarted_step_keeps_one_recently_passed_row_per_key():
    """Review round 2: the app keys Recently passed by step key: a re-pass after a restart never adds a second row."""
    from server.sessions import activity as act

    a = act.Activity()
    a.pass_step("l:s1", {"lessonId": "l", "stepId": "s1"}, 1_000.0)
    a.pass_step("l:s2", {"lessonId": "l", "stepId": "s2"}, 1_001.0)
    a.restart("l")
    a.pass_step("l:s1", {"lessonId": "l", "stepId": "s1"}, 2_000.0)
    keys = [r["key"] for r in a.recent]
    assert keys == ["l:s2", "l:s1"] and len(set(keys)) == len(keys)
    assert a.count == 2 and sum(a.day_steps.values()) == 2
    assert [r["key"] for r in a.snapshot(2_001.0)["recent"]] == ["l:s1", "l:s2"]


def test_an_id_only_reset_of_the_running_lesson_ends_it_without_restarting(menu_env, monkeypatch):
    """A Library row / preview sends {id} only: the app's start guard (app/src/main/freshStart.ts) would drop a restarted
    lesson's events and blank the overlay, so the engine ends the lesson (reason "reset") and does not start it again."""
    root, folder = menu_env
    eng, _ = _engine()
    _start(eng)
    s = eng.session
    from server.orchestrator import workspace as wsmod

    monkeypatch.setattr(wsmod, "prepare", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no model scaffold")))
    seen = _recording(eng)
    got = _restart_running(eng, lesson_id=None)
    assert [t for t, _ in got] == ["library"]
    assert s.graph is None  # ended, not restarted
    types = [t for t, _ in seen]
    assert "lesson.ready" not in types and "step.started" not in types
    assert [p.get("reason") for t, p in seen if t == "lesson.ended"] == ["reset"]
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()  # still reset to the starter

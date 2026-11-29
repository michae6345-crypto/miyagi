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


def test_reset_sets_an_ordinary_lessons_files_aside_and_drops_its_continue_row(menu_env, tmp_path):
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
    assert not any(r.get("lessonId") == OTHER_LESSON for r in got[0][1].get("continue") or [])
    assert not any(r.get("lessonId") == OTHER_LESSON for r in store.recent())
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
    assert store.recent() == []


def test_reset_of_the_running_lesson_ends_it_first(menu_env):
    from server.sessions import store

    _, folder = menu_env
    eng, _ = _engine()
    _start(eng)
    assert eng.session.graph is not None
    ended: list[dict] = []
    real_emit = eng.session.emit

    async def emit(type_, payload=None, *a, **k):
        if type_ == "lesson.ended":
            ended.append(payload)
        return await real_emit(type_, payload, *a, **k)

    eng.session.emit = emit
    got = _call(lambda reply: eng.library_reset(LID, None, reply))
    assert [t for t, _ in got] == ["library"]
    assert eng.session.graph is None
    assert [e.get("reason") for e in ended] == ["reset"]
    assert store.load() is None
    assert (folder / "nn.py").read_text(encoding="utf-8") == curated._starter()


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

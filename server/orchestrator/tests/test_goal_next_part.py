"""MIC-162 follow-up: finishing part N of a big goal offers part N+1 (card.nextPart + action next_part); the engine builds it
as a new lesson in the SAME folder. The model is faked: no live call."""

import asyncio
import copy

from server.lesson import goalscope
from server.orchestrator import lesson_end, stubs
from server.orchestrator.modules import Modules
from server.orchestrator.tests.test_session import Rig
from server.orchestrator.workspace import Workspace
from server.sessions import store
from shared.contracts.events import Card, LessonInfo

PARTS = [{"title": "the cipher", "summary": "Encrypt a message"}, {"title": "the command line"}, {"title": "tests"}]


def lesson_graph(index: int, folder: str, parts=PARTS) -> dict:
    g = copy.deepcopy(stubs.load_fixture_lesson())
    g["lesson"].update({"id": f"lesson-part{index}", "mode": "lesson", "complete": True, "workdir": folder,
                        "goal": "build a Plato-style encryption project", "goalBase": "build a Plato-style encryption project",
                        "goalParts": parts, "goalPart": index})
    for st in g["steps"]:
        st.pop("video", None)
    return g


def make_rig(tmp_path, monkeypatch):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    rig = Rig(tmp_path, modules=Modules(demo=False, force_stubs="all"))
    rig.s.workspace = Workspace(enabled=False, runner=lambda argv: True)
    calls: list[dict] = []

    async def build(goal, workdir, on_update=None, on_progress=None, part=None):
        calls.append({"goal": goal, "workdir": workdir, "part": part})
        return lesson_graph(part["index"] if part else 1, workdir)

    rig.s.m.build_text_lesson = build
    return rig, calls


def finish(rig) -> None:
    rig.s.phase, rig.s.passed, rig.s.waiting_more = "done", True, False


def test_finishing_part_1_offers_part_2(tmp_path, monkeypatch):
    rig, _ = make_rig(tmp_path, monkeypatch)

    async def go():
        await rig.s.load_graph(lesson_graph(1, str(tmp_path)))
        finish(rig)

    asyncio.run(go())
    c = lesson_end.card(rig.s)
    assert c["nextPart"] == {"index": 2, "total": 3, "title": "the command line"}
    assert c["actions"] == ["next_part", "end_lesson"]
    assert c["setup"]["actionLabels"]["next_part"] == "Continue with part 2: the command line"
    assert Card.model_validate(c).nextPart.title == "the command line"
    ready = rig.s._lesson_ready_payload()["lesson"]
    assert ready["partIndex"] == 1 and LessonInfo.model_validate(ready).parts[1].title == "the command line"


def test_next_part_builds_part_2_in_the_same_folder_with_the_earlier_parts(tmp_path, monkeypatch):
    rig, calls = make_rig(tmp_path, monkeypatch)
    (tmp_path / "cipher.py").write_text("def encrypt(m): return m\n")

    async def go():
        await rig.s.load_graph(lesson_graph(1, str(tmp_path)))
        finish(rig)
        await rig.s.action("next_part")
        await rig.built()

    asyncio.run(go())
    assert len(calls) == 1
    call = calls[0]
    assert call["workdir"] == str(tmp_path) and (tmp_path / "cipher.py").read_text() == "def encrypt(m): return m\n"
    assert call["goal"] == "build a Plato-style encryption project, part 2: the command line"
    assert call["part"]["index"] == 2 and call["part"]["parts"] == PARTS
    assert call["part"]["base"] == "build a Plato-style encryption project"
    lesson = rig.s.graph["lesson"]
    assert lesson["goalPart"] == 2 and lesson["workdir"] == str(tmp_path)
    assert rig.of("lesson.ready")[-1]["lesson"]["partIndex"] == 2
    assert "lesson.ended" in rig.types()  # part 1 ended first


def test_the_last_part_offers_nothing_and_next_part_is_a_notice(tmp_path, monkeypatch):
    rig, calls = make_rig(tmp_path, monkeypatch)

    async def go():
        await rig.s.load_graph(lesson_graph(3, str(tmp_path)))
        finish(rig)
        await rig.s.action("next_part")
        await rig.s.drain()

    asyncio.run(go())
    c = lesson_end.card(rig.s)
    assert "nextPart" not in c and c["actions"] == ["end_lesson"] and "next_part" not in c["setup"]["actionLabels"]
    assert calls == []  # nothing built
    assert rig.s.graph["lesson"]["goalPart"] == 3


def test_a_lesson_that_is_not_finished_or_has_no_parts_does_not_continue(tmp_path, monkeypatch):
    rig, calls = make_rig(tmp_path, monkeypatch)

    async def go():
        await rig.s.load_graph(lesson_graph(1, str(tmp_path)))  # part 1, still running
        await rig.s.action("next_part")
        await rig.s.load_graph(lesson_graph(1, str(tmp_path), parts=[]))
        finish(rig)
        await rig.s.action("next_part")
        await rig.s.drain()

    asyncio.run(go())
    assert calls == [] and "nextPart" not in lesson_end.card(rig.s)


def test_restart_keeps_the_part_index(tmp_path, monkeypatch):
    """The saved graph (autosave) carries goalParts / goalPart; a restarted engine offers the same next part."""
    rig, _ = make_rig(tmp_path, monkeypatch)
    g = lesson_graph(2, str(tmp_path))
    state = {"lessonId": "lesson-part2", "title": "Part 2", "stepIndex": 0, "stepCount": len(g["steps"]), "stepId": g["steps"][0]["id"],
             "mode": "lesson", "passedSteps": [], "skippedSteps": [], "checks": {}, "workdir": str(tmp_path), "startedAt": 1.0,
             "lastActiveAt": 1.0}
    store.save(state, g)
    loaded = store.load_graph(store.load())
    assert loaded["lesson"]["goalPart"] == 2 and loaded["lesson"]["goalParts"] == PARTS
    assert goalscope.next_part(loaded["lesson"]) == {"index": 3, "total": 3, "title": "tests"}

    async def go():
        await rig.s.load_graph(loaded)
        finish(rig)

    asyncio.run(go())
    assert rig.of("lesson.ready")[-1]["lesson"]["partIndex"] == 2
    assert lesson_end.card(rig.s)["nextPart"]["index"] == 3

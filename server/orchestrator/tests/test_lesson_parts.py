"""MIC-162: a lesson that is part 1 of a bigger goal sends its parts and the honest scope sentence in lesson.ready."""

from server.orchestrator import curated
from server.orchestrator.tests.test_stage import rig  # noqa: F401 (fixture)
from shared.contracts.events import LessonInfo


def test_lesson_ready_carries_the_parts(rig):  # noqa: F811
    rig.s.graph = curated.lesson_for("x", force=True)
    lesson = rig.s.graph["lesson"]
    lesson["overview"] = "We'll build it in 2 parts. Part 1: the cipher."
    lesson["parts"] = [{"title": "the cipher", "summary": "Encrypt a message", "junk": 1}, {"title": "the CLI"}, {"nope": 1}]
    info = rig.s._lesson_ready_payload()["lesson"]
    assert info["parts"] == [{"title": "the cipher", "summary": "Encrypt a message"}, {"title": "the CLI"}]
    assert info["overview"].startswith("We'll build it in 2 parts.")
    assert LessonInfo.model_validate(info).parts[1].title == "the CLI"
    lesson["parts"] = [{"title": "only one"}]  # one part is the whole goal: nothing sent
    assert "parts" not in rig.s._lesson_ready_payload()["lesson"]

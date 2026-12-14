"""MIC-162: a lesson that is part 1 of a bigger goal sends its parts and the honest scope sentence in lesson.ready."""

from server.orchestrator import curated
from server.orchestrator.tests.test_stage import rig  # noqa: F401 (fixture)
from shared.contracts.events import LessonInfo


def test_lesson_ready_carries_the_parts(rig):  # noqa: F811
    rig.s.graph = curated.lesson_for("x", force=True)
    lesson = rig.s.graph["lesson"]
    lesson["overview"] = "This lesson is part 1 of 2: the cipher."
    lesson["goalParts"] = [{"title": "the cipher", "summary": "Encrypt a message", "junk": 1}, {"title": "the CLI"}, {"nope": 1}]
    info = rig.s._lesson_ready_payload()["lesson"]
    assert info["parts"] == [{"title": "the cipher", "summary": "Encrypt a message"}, {"title": "the CLI"}]
    assert info["overview"].startswith("This lesson is part 1 of 2")
    assert LessonInfo.model_validate(info).parts[1].title == "the CLI"
    lesson["goalParts"] = [{"title": "only one"}]  # one part is the whole goal: nothing sent
    assert "parts" not in rig.s._lesson_ready_payload()["lesson"]


def test_goal_parts_do_not_collide_with_lazy_video_parts(rig):  # noqa: F811
    """`lesson["parts"]` is the lazy video-parts dict; a big-goal graph must not break the code that reads it."""
    from server.lesson import progressive
    from server.orchestrator.session import _has_parts
    rig.s.graph = curated.lesson_for("x", force=True)
    rig.s.graph["lesson"]["goalParts"] = [{"title": "the cipher"}, {"title": "the CLI"}]
    rig.s.graph["lesson"].pop("parts", None)
    assert _has_parts(rig.s.graph) is False
    assert progressive.needs_more(rig.s.graph, 1) is False
    assert not isinstance(rig.s.graph["lesson"].get("parts"), list)  # the video-parts readers (.get on it) stay safe
    assert "parts" in rig.s._lesson_ready_payload()["lesson"]

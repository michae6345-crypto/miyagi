"""MIC-173 (Luke Barousse, Dec 16, an Intro to Python video lesson): "I was supposed to write two lines and only wrote
one. It didn't flag it until much later, then blocked me from continuing without showing me the right answer."

The step that types two lines doesn't pass on one (lesson/coverage.py cover_video_steps); a later step that fails on
the missing line names that step, then after earlier_gap.ANSWER_AFTER tries shows the line to copy
(orchestrator/earlier_gap.py). Real checks on a FakeScreen, no model call."""

from __future__ import annotations

from server.lesson import coverage
from server.orchestrator import earlier_gap
from server.orchestrator.modules import Modules
from server.orchestrator.screen_bridge import FakeScreen
from server.orchestrator.tests.test_session import Rig, run

S1 = 'print("Hello, world!")\n'
S2 = 'name = input("What is your name? ")\nage = input("How old are you? ")\n'  # the step with two lines
S3 = 'print(name + " is " + age + " years old")\n'


def _graph(extra_s3_checks: list[dict] = ()) -> dict:
    steps = [
        {"id": "s1", "index": 0, "title": "Say hello", "instructions": "Print a greeting.", "code": S1,
         "video": {"sourceId": "v", "start": 0, "end": 30}, "checks": [], "targets": []},
        {"id": "s2", "index": 1, "title": "Ask for a name and age", "instructions": "Type both input lines.",
         "code": S2, "video": {"sourceId": "v", "start": 30, "end": 95}, "checks": [], "targets": []},
        {"id": "s3", "index": 2, "title": "Print the sentence", "instructions": "Print it and run the file.",
         "code": S3, "video": {"sourceId": "v", "start": 95, "end": 140}, "targets": [],
         "checks": [{"id": "s3x", "type": "screen_contains", "label": "Sentence printed",
                     "pattern": r"is \d+ years old"}, *extra_s3_checks]},
    ]
    coverage.cover_video_steps(steps)  # what builder.assemble does (PR #410)
    return {"lesson": {"id": "py-intro", "title": "Intro to Python", "goal": "learn python", "complete": True},
            "sources": [{"id": "v", "kind": "video", "title": "Intro to Python", "videoId": "abc123", "url": "https://youtu.be/abc123"}],
            "steps": steps}


def _rig(tmp_path, monkeypatch) -> tuple[Rig, FakeScreen]:
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("TUT_SPOOL_DIR", str(tmp_path / "spool"))
    monkeypatch.delenv("DEMO", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    screen = FakeScreen()
    rig = Rig(tmp_path, modules=Modules(demo=False, force_stubs="lesson,coach,finder,diagrams"), screen=screen)
    rig.s.check_wait_s = 0

    async def no_judge(step, screen=None, files=None, **kw):
        return None

    rig.s.m.judge_step = no_judge
    return rig, screen


async def _check(rig: Rig) -> list[dict]:
    rig.clock.t += 10  # a press well after the step began (not the cue guard's "that was the step before")
    m = rig.mark()
    await rig.s.action("check_step")
    await rig.settle()
    return [e["payload"] for e in rig.since(m) if e["type"] == "card"]


async def _to_step3(rig: Rig, screen: FakeScreen, graph: dict) -> None:
    """Luke's path: step 1 done, step 2 with ONE of its two lines (it no longer passes: he skips it), then step 3."""
    await rig.s.load_graph(graph)
    await rig.settle()
    screen.text["Code"] = ["intro.py", S1.strip()]
    await rig.end_segment()
    await _check(rig)
    assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"]
    screen.text["Code"] = ["intro.py", S1.strip(), S2.splitlines()[0]]  # name = input(...) only
    await rig.end_segment()
    cards = await _check(rig)
    assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"], "one line of two must not pass step 2"
    assert any(c.get("title") == "Not yet" for c in cards)
    await rig.s.action("skip_step")
    await rig.settle()
    assert rig.s.step["id"] == "s3"
    screen.text["Code"] = ["intro.py", S1.strip(), S2.splitlines()[0], S3.strip()]
    await rig.end_segment()


def test_step_two_with_one_of_its_two_lines_does_not_pass(tmp_path, monkeypatch):
    rig, screen = _rig(tmp_path, monkeypatch)

    async def go():
        await rig.s.load_graph(_graph())
        await rig.settle()
        screen.text["Code"] = ["intro.py", S1.strip()]
        await rig.end_segment()
        await _check(rig)
        screen.text["Code"] = ["intro.py", S1.strip(), S2.splitlines()[0]]
        await rig.end_segment()
        await _check(rig)
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"]
        screen.text["Code"] = ["intro.py", S1.strip(), *S2.splitlines()]  # both lines: it passes
        await _check(rig)
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1", "s2"]

    run(go())


def test_a_later_name_error_names_the_earlier_step_then_shows_its_line(tmp_path, monkeypatch):
    """Step 3 runs into NameError: name 'age' is not defined. Check says it comes from step 2 (with a jump to its
    clip), twice; the third try shows the missing line to copy. Never a dead end."""
    rig, screen = _rig(tmp_path, monkeypatch)

    async def go():
        await _to_step3(rig, screen, _graph())
        screen.text["Terminal"] = ["$ python intro.py", "Traceback (most recent call last):",
                                   "NameError: name 'age' is not defined"]
        tries = []
        for _ in range(earlier_gap.ANSWER_AFTER + 1):
            cards = [c for c in await _check(rig) if c.get("stepId") == "s3"]
            assert cards, "every Check answers"
            tries.append(cards[-1])
        for c in tries[:-1]:
            assert c["title"] == "Not yet" and "step 2" in c["body"] and "Ask for a name and age" in c["body"]
            assert "age" in c["body"] and "output" not in c
            assert c["videoJump"]["t"] == 30.0
        last = tries[-1]
        assert last["title"] == "Add this from step 2"
        assert last["output"] == 'age = input("How old are you? ")'
        assert "skip_step" in last["actions"]
        assert not [p for p in rig.of("step.passed") if p["stepId"] == "s3"]
        # he pastes it in and reruns: step 3 passes
        screen.text["Code"] = ["intro.py", S1.strip(), *S2.splitlines(), S3.strip()]
        screen.text["Terminal"] = ["$ python intro.py", "Luke is 30 years old"]
        await _check(rig)
        assert [p for p in rig.of("step.passed") if p["stepId"] == "s3"]

    run(go())


def test_a_later_check_on_an_earlier_line_points_back_and_hint_counts_as_a_try(tmp_path, monkeypatch):
    """A check of step 3 that is really about step 2's line (the builder's own `age = input(` check on step 3)."""
    rig, screen = _rig(tmp_path, monkeypatch)
    need_age = {"id": "s3age", "type": "screen_contains", "label": "age asked", "pattern": r"age\s*=\s*input\("}

    async def go():
        await _to_step3(rig, screen, _graph([need_age]))
        screen.text["Terminal"] = ["$ python intro.py", "Luke is 30 years old"]  # s3x passes, s3age doesn't
        first = [c for c in await _check(rig) if c.get("stepId") == "s3"][-1]
        assert first["title"] == "Not yet" and "step 2" in first["body"]
        m = rig.mark()
        await rig.s.action("hint")
        await rig.settle()
        hint = [e["payload"] for e in rig.since(m) if e["type"] == "card"][-1]
        assert hint["kind"] == "hint" and hint["title"] == "From step 2" and "Still needed" in hint["body"]
        answer = [c for c in await _check(rig) if c.get("stepId") == "s3"][-1]
        assert answer["title"] == "Add this from step 2"
        assert answer["output"] == 'age = input("How old are you? ")'

    run(go())


def test_this_steps_own_missing_line_keeps_its_usual_not_yet(tmp_path, monkeypatch):
    rig, screen = _rig(tmp_path, monkeypatch)

    async def go():
        await rig.s.load_graph(_graph())
        await rig.settle()
        screen.text["Code"] = ["intro.py", S1.strip()]
        await rig.end_segment()
        await _check(rig)
        screen.text["Code"] = ["intro.py", S1.strip(), S2.splitlines()[0]]
        await rig.end_segment()
        cards = [c for c in await _check(rig) if c.get("stepId") == "s2"]
        assert cards and not any("comes from" in c.get("body", "") or c.get("output") for c in cards)

    run(go())

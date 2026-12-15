"""A passed step whose code the learner deletes is reopened once (Eyuel, Dec 7). Offline: a fake session and a temp
workdir, no editor, no model."""

from __future__ import annotations

import asyncio
from pathlib import Path

from server.orchestrator import lesson_end, step_regress
from server.orchestrator.session import LessonSession

CLEAN = "def clean(df):\n    df = df.dropna()\n    df = df.drop_duplicates()\n    return df\n"
LOAD = "import pandas as pd\ndf = pd.read_csv('data.csv')\n"


class Fake:
    """Just what step_regress reads from a Session."""

    _real_file = staticmethod(LessonSession._real_file)

    def __init__(self, workdir: Path, steps: list[dict], graph: dict | None = None):
        self.workdir, self.steps = str(workdir), steps
        self.graph = graph or {"lesson": {}}
        self.lesson_mode, self.notebook_lesson = True, False
        self.phase, self.passed, self.idx = "active", False, 1
        self.awaiting_resume = self.awaiting_start = False
        self.skipped_steps: list[str] = []
        self.now, self.keys_down, self.events, self.cards, self.unsaved = 100.0, False, [], [], None
        self.ending_spawned = 0

    step = property(lambda self: self.steps[self.idx])
    clock = lambda self: self.now  # noqa: E731
    typing = lambda self: self.keys_down  # noqa: E731
    _step_file = lambda self, step: step.get("file")  # noqa: E731
    _run_command = lambda self, step: step.get("run_command") or ""  # noqa: E731
    _unsaved_texts = lambda self, paths: [self.unsaved]  # noqa: E731
    _spawn_lesson_end = lambda self: setattr(self, "ending_spawned", self.ending_spawned + 1)  # noqa: E731

    async def emit(self, type_, payload):
        step_regress.observe(self, type_, payload)
        if type_ == "step.passed" and payload["stepId"] == self.step["id"] and not payload.get("already"):
            self.passed = True  # like _pass_step
        self.events.append((type_, payload))

    async def _emit_card(self, card, window_s=15.0, auto=False):
        self.cards.append(card)
        return True

    def tick(self, secs=2.0):
        self.now += secs


def _lesson(tmp_path: Path, **over) -> Fake:
    steps = [{"id": "s1", "file": "load.py", "code": LOAD}, {"id": "s2", "file": "clean.py", "code": CLEAN},
             {"id": "s3", "file": "model.py", "code": "model = fit(df)\nprint(model.score)\n"}]
    s = Fake(tmp_path, steps, over.pop("graph", None))
    for k, v in over.items():
        setattr(s, k, v)
    (tmp_path / "load.py").write_text(LOAD)
    (tmp_path / "clean.py").write_text(CLEAN)
    (tmp_path / "model.py").write_text("")
    return s


def run(coro):
    return asyncio.run(coro)


async def _passed(s: Fake, *ids: str):
    for sid in ids:
        await s.emit("step.passed", {"stepId": sid})


def types(s: Fake) -> list[str]:
    return [t for t, _ in s.events if t != "step.passed"]


def test_delete_reopens_once_with_a_card(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s1", "s2")
        s.idx = 2
        await step_regress.check(s, "file")
        assert types(s) == [] and not s.cards  # the code is there: nothing
        (tmp_path / "clean.py").write_text("")
        s.tick()
        await step_regress.check(s, "file")
        assert ("step.reopened", {"stepId": "s2"}) in s.events and len(s.cards) == 1
        for _ in range(3):  # tick after tick: still gone, still one card
            s.tick()
            await step_regress.check(s, "file")
            await step_regress.check(s, "check")

    run(go())
    c = s.cards[0]
    assert c["kind"] == "step" and c["title"] == "Step 2's code is gone"
    assert c["body"] == "It was in clean.py. Put it back, or go back to step 2."
    assert [t for t in types(s) if t == "step.reopened"] == ["step.reopened"]
    assert step_regress.reopened(s) == ["s2"]


def test_code_back_counts_as_done_again(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s1", "s2")
        (tmp_path / "clean.py").write_text("# nothing\n")
        await step_regress.check(s, "check")
        assert step_regress.reopened(s) == ["s2"]
        (tmp_path / "clean.py").write_text(CLEAN)
        s.tick()
        await step_regress.check(s, "file")

    run(go())
    assert step_regress.reopened(s) == []
    assert s.events[-1] == ("step.passed", {"stepId": "s2", "already": True})
    assert len(s.cards) == 1
    # and it can regress again later: a second deletion is a new regression
    (tmp_path / "clean.py").write_text("")
    s.tick()
    run(step_regress.check(s, "check"))
    assert len(s.cards) == 2


def test_a_partial_edit_does_not_trigger(tmp_path):
    s = _lesson(tmp_path)
    (tmp_path / "clean.py").write_text(CLEAN.replace("df.dropna()", "df.dropna( )").replace("return df", "return  df2"))

    async def go():
        await _passed(s, "s1", "s2")
        await step_regress.check(s, "check")
        (tmp_path / "clean.py").write_text(CLEAN.replace("drop_duplicates", "drop_duplicate"))  # a few characters
        await step_regress.check(s, "check")
        (tmp_path / "load.py").write_text(LOAD.replace("data.csv", "my.csv"))  # a one-line step, edited
        await step_regress.check(s, "check")

    run(go())
    assert not s.cards and step_regress.reopened(s) == []


def test_unsaved_buffer_wins_and_missing_file_is_no_signal(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s2")
        s.unsaved = ""  # VS Code: deleted, not saved yet (the disk still has it)
        await step_regress.check(s, "check")
        assert step_regress.reopened(s) == ["s2"]
        s.unsaved = None
        (tmp_path / "clean.py").unlink()
        await step_regress.check(s, "check")  # a missing file says nothing

    run(go())
    assert len(s.cards) == 1 and step_regress.reopened(s) == ["s2"]


def test_throttle_holds_a_file_look_but_typing_does_not(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s2")
        (tmp_path / "clean.py").write_text("")
        s.keys_down = True  # a save lands within the typing guard of the last key: it still looks (no later trigger)
        await step_regress.check(s, "file")
        assert len(s.cards) == 1

    run(go())
    s2 = _lesson(tmp_path)

    async def go2():
        await _passed(s2, "s2")
        await step_regress.check(s2, "file")  # looked at t=100: fine
        (tmp_path / "clean.py").write_text("")
        s2.now += 0.2
        await step_regress.check(s2, "file")  # too soon
        assert not s2.cards
        await step_regress.check(s2, "check")  # Check always looks
        assert len(s2.cards) == 1

    run(go2())


def test_notebook_run_setup_app_and_skipped_steps_are_ignored(tmp_path):
    for label, kw in (("notebook", {"notebook_lesson": True}),
                      ("app", {"graph": {"lesson": {"app": {"tool": "Blender", "label": "Blender"}}}}),
                      ("demo-resume", {"awaiting_resume": True})):
        s = _lesson(tmp_path, **kw)
        if label == "app":  # an app lesson's steps carry no code to type
            for st in s.steps:
                st.pop("code")
        run(_passed(s, "s1", "s2"))
        (tmp_path / "clean.py").write_text("")
        run(step_regress.check(s, "check"))
        assert not s.cards, label
    (tmp_path / "clean.py").write_text("")
    s = _lesson(tmp_path)
    (tmp_path / "clean.py").write_text("")
    s.steps[1]["run_command"] = "python3 clean.py"  # a run step (code already in its file): nothing to type
    s.steps[0]["setup"] = True
    s.steps[2]["file"] = "nb.ipynb"
    run(_passed(s, "s1", "s2", "s3"))
    (tmp_path / "load.py").write_text("")
    run(step_regress.check(s, "check"))
    assert not s.cards
    s = _lesson(tmp_path)
    (tmp_path / "clean.py").write_text("")
    s.skipped_steps = ["s2"]
    run(s.emit("step.passed", {"stepId": "s2", "skipped": True}))  # skipped is not passed
    run(step_regress.check(s, "check"))
    assert not s.cards


def test_the_just_passed_step_counts_and_holds_the_ending(tmp_path):
    s = _lesson(tmp_path)
    s.idx, s.phase, s.passed = 2, "done", True  # the last step passed; the completion was held

    async def go():
        (tmp_path / "model.py").write_text("model = fit(df)\nprint(model.score)\n")
        await _passed(s, "s3")
        await step_regress.check(s, "check")
        assert not s.cards
        (tmp_path / "model.py").write_text("")
        await step_regress.check(s, "check")

    run(go())
    s.graph = {"lesson": {}}
    assert s.cards and s.cards[0]["title"] == "Step 3's code is gone"
    assert not lesson_end.finished(s)  # not finished while a step is reopened
    (tmp_path / "model.py").write_text("model = fit(df)\nprint(model.score)\n")
    s.tick()
    run(step_regress.check(s, "check"))
    assert lesson_end.finished(s) and s.ending_spawned == 1  # the ending that waited now goes out


def test_just_passed_then_next_step_started(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s1")
        s.idx = 1  # step 2 started right away
        (tmp_path / "load.py").write_text("")
        await step_regress.check(s, "file")

    run(go())
    assert s.cards and s.cards[0]["title"] == "Step 1's code is gone"
    assert s.cards[0]["body"].startswith("It was in load.py.")


def test_new_lesson_forgets(tmp_path):
    s = _lesson(tmp_path)
    run(_passed(s, "s2"))
    step_regress.reset(s)
    (tmp_path / "clean.py").write_text("")
    run(step_regress.check(s, "check"))
    assert not s.cards


def test_back_to_a_step_then_deleting_it_is_not_a_regression(tmp_path):
    s = _lesson(tmp_path)

    async def go():
        await _passed(s, "s1", "s2")
        s.idx, s.passed = 1, False  # Back to step 2: retyping it
        (tmp_path / "clean.py").write_text("")
        await step_regress.check(s, "check")
        s.tick()
        await step_regress.check(s, "file")

    run(go())
    assert not s.cards and types(s) == [] and step_regress.reopened(s) == []
    assert "s2" not in s._regress["passed"]


def test_a_step_that_never_matched_its_code_is_not_reopened(tmp_path):
    s = _lesson(tmp_path)
    (tmp_path / "clean.py").write_text("def tidy(frame):\n    return frame.dropna()\n")  # passed on checks, own variant

    async def go():
        await _passed(s, "s1", "s2")
        s.idx = 2
        await step_regress.check(s, "check")
        s.tick()
        await step_regress.check(s, "check")

    run(go())
    assert not s.cards and types(s) == []


def test_a_later_step_that_rewrites_the_lines_drops_the_earlier_one(tmp_path):
    s = _lesson(tmp_path)
    s.steps[2] = {"id": "s3", "file": "clean.py", "code": "def clean(df):\n    return df.fillna(0)\n"}

    async def go():
        await _passed(s, "s2")
        (tmp_path / "clean.py").write_text("def clean(df):\n    return df.fillna(0)\n")  # the refactor step
        s.idx = 2
        await _passed(s, "s3")
        await step_regress.check(s, "check")

    run(go())
    assert not s.cards and types(s) == []


def test_restore_keeps_pending_for_a_long_video(tmp_path):
    s = _lesson(tmp_path, graph={"lesson": {"complete": False}})
    s.idx = 2  # the last step so far

    async def go():
        await _passed(s, "s2")
        (tmp_path / "clean.py").write_text("")
        await step_regress.check(s, "check")
        (tmp_path / "clean.py").write_text(CLEAN)
        await step_regress.check(s, "check")

    run(go())
    assert s.events[-1] == ("step.passed", {"stepId": "s2", "already": True, "pending": True})

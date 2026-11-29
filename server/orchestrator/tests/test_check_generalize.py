"""Generated lessons' code checks read the learner's own names and order (MIC-82), on every grading path the app
uses: evaluate_gate, the VS Code companion's buffer (editor_text.check_on_editor), the saved file
(screen_check_on_file), the session's code gate (code_gate.review) and a whole lesson-mode session.

The lesson is the cached calculator text lesson (demo/cache/lessons/text-43e26ca1d86c37ed.json), built by the lesson
builder: its checks are regexes over its own code (``def\\s+add\\(a,\\s*b\\):``, ``elif\\s+op\\s*==``). Before, the session
graded VS Code checks on the raw step check, so even the step's parameter names (``_sigs``) never reached the app.

Offline: no model, no screen capture, no companion process. Run:
  env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest server/orchestrator/tests/test_check_generalize.py -q"""
from __future__ import annotations

import copy
import json
from pathlib import Path

from server import checks
from server.checks import evaluator as ev
from server.orchestrator import code_gate, editor_text
from server.orchestrator.session import LessonSession
from server.orchestrator.tests.test_check_verdicts import _rig
from server.orchestrator.tests.test_session import run

ROOT = Path(__file__).resolve().parents[3]
LESSON = json.loads((ROOT / "demo/cache/lessons/text-43e26ca1d86c37ed.json").read_text(encoding="utf-8"))
STEPS = {s["id"]: s for s in LESSON["steps"]}

# the learner's calculator: their own names (x / y, a / b, symbol) and the sum written y + x
MINE = '''def add(x, y):
    return y + x


print(add(2, 3))

def subtract(x, y):
    return x - y


def multiply(x, y):
    return y * x


def divide(x, y):
    if y == 0:
        raise ValueError("Cannot divide by zero")
    return x / y


def main():
    a = float(input("First number: "))
    symbol = input("Operator (+, -, *, /): ")
    b = float(input("Second number: "))
    if symbol == "+":
        result = add(a, b)
    elif symbol == "-":
        result = subtract(a, b)
    elif symbol == "*":
        result = multiply(a, b)
    elif symbol == "/":
        result = divide(a, b)
    else:
        print("Unknown operator")
        return
    print(f"Result: {result}")


if __name__ == "__main__":
    main()
'''


def step(sid: str) -> dict:
    return checks.with_lesson_code(STEPS[sid], LESSON["steps"])


def gate(tmp_path: Path, sid: str, text: str) -> dict:
    (tmp_path / "calculator.py").write_text(text, encoding="utf-8")
    ctx = ev.RunContext(workdir=str(tmp_path), screen={"Code": ["calculator.py", *text.splitlines()]},
                        editor="Code")
    return ev.evaluate_gate(step(sid), ctx)


class _Buffers:
    """editor_text.EditorBuffers as the companion fills it: VS Code's exact text of the file."""

    def __init__(self, text: str):
        self._text = text

    def text(self, path):
        return self._text

    def dirty(self, path):
        return False


def test_the_gate_passes_every_code_step_in_the_learners_names(tmp_path):
    for sid in ("s1", "s3", "s4", "s5", "s6", "s7"):
        g = gate(tmp_path, sid, MINE)
        assert g["passed"], (sid, [r for r in g["checks"] if r["status"] != "pass"])


def test_the_companions_buffer_reads_them_too(tmp_path):
    """editor_text.check_on_editor is graded on the check the session hands it: with the step's code (code_context),
    ``symbol`` reads as ``op`` and ``y + x`` as ``a + b``."""
    path = tmp_path / "calculator.py"
    path.write_text(MINE, encoding="utf-8")
    for sid, cid in (("s1", "s1c1"), ("s1", "s1c2"), ("s5", "s5c3"), ("s6", "s6c1")):
        raw = next(c for c in STEPS[sid]["checks"] if c["id"] == cid)
        c = checks.code_context(step(sid), raw)
        res, unsaved = editor_text.check_on_editor(c, [path], _Buffers(MINE), ev.search_screen,
                                                   ev.screen_check_on_file, ev.scan_windows)
        assert res["status"] == "pass" and not unsaved, (cid, res)
        assert ev.screen_check_on_file(c, path)["status"] == "pass", cid


def test_the_code_gate_finds_the_steps_statements_in_the_learners_names():
    for sid in ("s1", "s5", "s6"):
        results = [{"checkId": c["id"], "label": c["label"], "status": "pass"} for c in STEPS[sid]["checks"]]
        gated, bad = code_gate.review(step(sid), results, MINE, "calculator.py", syntax=True, whole=True)
        assert not bad and all(r["status"] == "pass" for r in gated), (sid, bad)


def test_wrong_code_in_the_learners_names_stays_wrong(tmp_path):
    swapped = MINE.replace("result = subtract(a, b)", "result = subtract(b, a)")
    g = gate(tmp_path, "s6", swapped)
    assert not g["passed"]
    row = next(r for r in g["checks"] if r["checkId"] == "s6-as-step")
    assert "uses b where the step uses first" in row["detail"]
    guard = MINE.replace("if y == 0:", "if x == 0:")
    g = gate(tmp_path, "s4", guard)
    assert not g["passed"] and any(r["checkId"] == "s4-as-step" for r in g["checks"])
    minus = MINE.replace("return y + x", "return y - x")
    assert not gate(tmp_path, "s1", minus)["passed"]


def test_the_session_hands_its_file_reads_the_steps_code():
    """LessonSession._code_context: the raw step check plus the step's names, code and the lesson's earlier code."""

    class S:
        _checks_fn = LessonSession._checks_fn
        _with_lesson_code = LessonSession._with_lesson_code
        _code_context = LessonSession._code_context
        steps = property(lambda self: LESSON["steps"])

        def __init__(self):
            self.m = type("M", (), {"real": {"checks": checks}})()

    raw = next(c for c in STEPS["s6"]["checks"] if c["id"] == "s6c1")
    c = S()._code_context(STEPS["s6"], raw)
    assert "op = input(" in c["_ref"] and 'if op == "+":' in c["_ref"]
    assert S()._code_context(STEPS["s2"], STEPS["s2"]["checks"][0]) == STEPS["s2"]["checks"][0]  # a terminal row


def test_a_lesson_mode_session_passes_the_learners_own_names(tmp_path, monkeypatch):
    """The whole path: a lesson-mode session at s6 with the companion's exact text of calculator.py (``symbol`` for
    ``op``): the step passes; with subtract(b, a) it doesn't."""
    for text, passes in ((MINE, True), (MINE.replace("result = subtract(a, b)", "result = subtract(b, a)"), False)):
        (tmp_path / ("ok" if passes else "bad")).mkdir()
        rig, screen = _rig(tmp_path / ("ok" if passes else "bad"), monkeypatch)
        graph = {**copy.deepcopy(LESSON), "lesson": {**LESSON["lesson"], "mode": "lesson"}}

        async def build(goal, workdir, on_update=None, **kw):
            return copy.deepcopy(graph)

        rig.s.m.build_text_lesson = build

        async def go():
            await rig.s.learn("a calculator", mode="lesson")
            await rig.settle()
            path = rig.workdir / "calculator.py"
            path.write_text(text, encoding="utf-8")
            rig.s._buffers.text = lambda p, t=text: t  # the companion's exact text
            rig.s._buffers.dirty = lambda p: False
            screen.text["Code"] = ["calculator.py", *text.splitlines()]
            await rig.s.goto_step([s["id"] for s in rig.s.steps].index("s6"))
            await rig.settle()
            await rig.s.on_file_change([str(path)])
            await rig.settle()
            await rig.s.action("check_step")
            await rig.settle()
            rows = {p["checkId"]: p["status"] for p in rig.of("check.updated")}
            return "s6" in [p["stepId"] for p in rig.of("step.passed")], rows

        passed, rows = run(go())
        assert passed is passes, rows
        assert all(rows.get(c["id"]) == "pass" for c in STEPS["s6"]["checks"]), rows  # symbol reads as op
        assert rows.get("s6-as-step", "pass" if passes else None) == ("pass" if passes else "fail"), rows

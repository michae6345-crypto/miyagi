"""Line notes (Eyuel, Dec 7): the parser / validator, the prompt, the cached NN demo lesson. Offline."""
from __future__ import annotations

import json
from pathlib import Path

from server.lesson import linenotes, textlesson
from server.lesson.linenotes import clean_line_notes

CODE = "import numpy as np\n\n# a comment\nW1 = np.random.randn(1, 4)\ndef f(x):\n    return x + 1\n)\n"
DEMO = Path(__file__).resolve().parents[3] / "demo" / "cache" / "lessons" / "text-nn-from-scratch.json"


def test_keeps_notes_whose_line_is_in_the_code_in_code_order():
    raw = [{"line": "return x + 1", "note": "Gives back x plus one."},
           {"line": "W1 = np.random.randn(1,4)", "note": "`W1` starts as random numbers."}]  # spacing differs
    got = clean_line_notes(raw, CODE)
    assert [n["line"] for n in got] == ["W1 = np.random.randn(1, 4)", "return x + 1"]  # the code's own text, code order


def test_drops_a_note_for_a_line_not_in_the_code():
    assert clean_line_notes([{"line": "y = 2", "note": "Sets y."}], CODE) == []


def test_drops_long_empty_and_malformed_notes_and_duplicates():
    long = " ".join(["word"] * 13)
    raw = [{"line": "import numpy as np", "note": long}, {"line": "import numpy as np", "note": "  "},
           {"line": "def f(x):", "note": "Starts `f`."}, {"line": "def f(x):", "note": "Again."},
           {"line": "return x + 1"}, "nope", {"line": 3, "note": "x"}]
    assert clean_line_notes(raw, CODE) == [{"line": "def f(x):", "note": "Starts `f`."}]


def test_twelve_words_is_fine_and_blank_comment_and_bracket_lines_get_no_note():
    twelve = " ".join(["word"] * 12)
    raw = [{"line": "import numpy as np", "note": twelve}, {"line": "# a comment", "note": "x"}, {"line": ")", "note": "x"}]
    assert clean_line_notes(raw, CODE) == [{"line": "import numpy as np", "note": twelve}]


def test_not_a_list_is_nothing():
    assert clean_line_notes(None, CODE) == [] and clean_line_notes({"line": "x"}, CODE) == [] and clean_line_notes([], None) == []


def test_apply_to_step_revalidates_against_the_sanitised_code_and_drops_the_key_when_empty():
    st = {"code": "a = 1\nb = 2", "lineNotes": [{"line": "a = 1", "note": "Sets a."}, {"line": "mkdir x", "note": "Gone."}]}
    assert linenotes.apply_to_step(st)["lineNotes"] == [{"line": "a = 1", "note": "Sets a."}]
    st2 = {"code": "a = 1", "lineNotes": [{"line": "zzz", "note": "n"}]}
    assert "lineNotes" not in linenotes.apply_to_step(st2)


def test_a_run_step_has_no_notes():
    st = {"code": "python3 nn.py", "run_command": "python3 nn.py", "lineNotes": [{"line": "python3 nn.py", "note": "Runs it."}]}
    assert "lineNotes" not in linenotes.apply_to_step(st)
    st = {"kind": "run", "code": "pytest", "lineNotes": [{"line": "pytest", "note": "Runs tests."}]}
    assert "lineNotes" not in linenotes.apply_to_step(st)


def test_the_learner_choice_and_the_default():
    assert linenotes.learner_wants(None, replay=False) is True
    assert linenotes.learner_wants(None, replay=True) is False  # a finished lesson again: off
    assert linenotes.learner_wants(True, replay=True) is True  # unless they chose on
    assert linenotes.learner_wants(False, replay=False) is False


def test_the_step_prompt_and_schema_ask_for_notes():
    head = textlesson.STEP_HEAD.format(goal="g", lesson="l", outline="o", workdir="w", research="", stack_guide="")
    assert "lineNotes" in head and "<= 12 words" in head
    props = textlesson.STEP_SCHEMA["properties"]["lineNotes"]["items"]["properties"]
    assert set(props) == {"line", "note"} and "lineNotes" not in textlesson.STEP_SCHEMA["required"]


def test_assemble_step_keeps_only_valid_notes():
    sp = {"title": "Make W1", "instructions": "Type it.", "file": "nn.py"}
    d = {"code": "W1 = 1\nW2 = 2", "file": "nn.py", "checks": [], "lineNotes": [
        {"line": "W1 = 1", "note": "`W1` starts at one."}, {"line": "W9 = 9", "note": "Not there."}]}
    assert textlesson._assemble_step(1, sp, d)["lineNotes"] == [{"line": "W1 = 1", "note": "`W1` starts at one."}]
    assert "lineNotes" not in textlesson._assemble_step(1, sp, {**d, "lineNotes": None})


def test_the_cached_nn_demo_lesson_carries_valid_notes_on_its_code_steps():
    steps = json.loads(DEMO.read_text(encoding="utf-8"))["steps"]
    typed = [s for s in steps if s.get("code") and s.get("code") != s.get("run_command")]
    assert len(typed) == 4
    for s in typed:
        notes = s["lineNotes"]
        assert notes and clean_line_notes(notes, s["code"]) == notes  # every note is valid for its code
        meaningful = [ln for ln in s["code"].splitlines() if ln.strip() and not ln.strip().startswith("#")]
        assert len(notes) == len(meaningful)  # every meaningful line is explained
    assert all("lineNotes" not in s for s in steps if s.get("run_command") and s.get("code") == s.get("run_command"))


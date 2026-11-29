"""The YC demo lesson, "A neural net from scratch" (demo/cache/lessons/text-nn-from-scratch.json), walked step by step
offline: a learner pastes each step's code into the real starter (demo/nn-start.py), saves, and runs nn.py. Each step's
checks are fed what they read (the saved file, the editor's visible lines, the run's output and terminal) for the
correct answer and for the common wrong ones. A correct answer must pass, a wrong one must not, and the copy the
learner reads while running must point at the right line of the output.

No screen capture, no engine, no model: evaluator.evaluate_step on file contents and recorded output. The run's output
below is the lesson's own seeded run (np.random.seed(0)); test_the_recorded_run_is_the_real_run reruns it when NumPy
is installed."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

from server.checks import evaluator as ev
from server.orchestrator import curated

LESSON = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))
STEPS = {s["id"]: s for s in LESSON["steps"]}
CARDS = curated.config.DEMO_CACHE / "cards"
MARKS = {"nn1": "# The network", "nn2": "# Backprop", "nn3": "# Training", "nn5": "# Test it"}
RUN = "python3 nn.py"

# The lesson's own run of the finished nn.py (seeded: the same every time).
LOSSES = ["epoch     0  loss 0.8187", "epoch  2000  loss 0.0260", "epoch  4000  loss 0.0153",
          "epoch  6000  loss 0.0050", "epoch  8000  loss 0.0030", "epoch 10000  loss 0.0021",
          "epoch 12000  loss 0.0016", "epoch 14000  loss 0.0013", "epoch 16000  loss 0.0011",
          "epoch 18000  loss 0.0009"]
WEIGHTS = ["W1 [[1.413, 0.384, 0.317, 1.825]]", "b1 [[0.0, 0.0, 0.0, 0.0]]",
           "W2 [[1.89, -1.133, 0.831, -1.684], [-0.117, 0.728, 1.1, 3.157], [0.714, 0.274, 0.8, 1.524], "
           "[1.487, 0.288, -0.955, -2.329]]",
           "b2 [[0.0, 0.0, 0.0, 0.0]]", "W3 [[-1.307], [-0.163], [1.17], [-1.613]]", "b3 [[0.0]]"]
ANSWERS = "[-1.0, 0.0, 1.0]"
FULL_RUN = [*LOSSES, *WEIGHTS, ANSWERS]
# W1, W2 and W3 at zero (the Demo's shortcut): every hidden neuron outputs 0, the loss sits at mean(sin(x)^2) = 0.49.
STUCK_RUN = [f"epoch {e:5d}  loss 0.4900" for e in range(0, 20000, 2000)]


def _code(sid: str, swap: tuple[str, str] | None = None) -> str:
    code = STEPS[sid]["code"]
    if swap:
        assert swap[0] in code, swap
        code = code.replace(*swap)
    return code


def nn_py(upto: str, **swaps: tuple[str, str]) -> str:
    """The starter with every code step up to ``upto`` pasted under its section comment (``swaps`` per step id)."""
    src = curated._starter()
    order = ["nn1", "nn2", "nn3", "nn5"]
    for sid in order[: order.index(upto) + 1]:
        src = src.replace(MARKS[sid] + "\n", MARKS[sid] + "\n" + _code(sid, swaps.get(sid)) + "\n", 1)
    return src


def _statuses(step: dict, ctx: ev.RunContext, which: str) -> dict[str, str]:
    return {r["checkId"]: r["status"] for r in ev.evaluate_step(step, ctx, which=which)}


def code_step(tmp_path: Path, sid: str, text: str) -> tuple[dict[str, str], dict[str, str]]:
    """A code step on the saved file and on the editor showing it: (screen checks, file checks)."""
    (tmp_path / "nn.py").write_text(text, encoding="utf-8")
    step = STEPS[sid]
    screen = _statuses(step, ev.RunContext(workdir=str(tmp_path), screen={"Code": text.splitlines()}), "checks")
    files = _statuses(step, ev.RunContext(workdir=str(tmp_path)), "precision")
    return screen, files


def run_step(tmp_path: Path, sid: str, text: str, out: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    """A run step after `python3 nn.py` finished: VS Code's terminal shows the command and its output."""
    (tmp_path / "nn.py").write_text(text, encoding="utf-8")
    step = STEPS[sid]
    shown = {"Terminal": [f"$ {RUN}", *out, "$ "]}
    ctx = ev.RunContext(workdir=str(tmp_path), command=RUN, exit_code=0, output_tail=list(out), screen=shown,
                        editor="Code")
    return _statuses(step, ctx, "checks"), _statuses(step, ctx, "precision")


def _all(d: dict[str, str], status: str) -> bool:
    return bool(d) and set(d.values()) == {status}


# ------------------------------------------------------------------------------------------------- the lesson itself

def test_six_steps_in_order_with_code_and_run_steps_alternating():
    assert LESSON["lesson"]["title"] == "A neural net from scratch"
    assert [s["id"] for s in LESSON["steps"]] == ["nn1", "nn2", "nn3", "nn4", "nn5", "nn6"]
    assert [s["kind"] for s in LESSON["steps"]] == ["code", "code", "code", "run", "code", "run"]
    assert [s["index"] for s in LESSON["steps"]] == [1, 2, 3, 4, 5, 6]
    assert LESSON["lesson"]["build"]["estMinutes"] == sum(s["estMinutes"] for s in LESSON["steps"])
    for sid, mark in MARKS.items():  # each code step points at a section comment the starter really has
        assert STEPS[sid]["targets"][0]["match"] == mark and mark in curated._starter()


def test_every_step_has_its_cards_and_hints_match_them():
    for sid, step in STEPS.items():
        for kind in ("explain", "answer", "hint0", "hint1"):
            assert (CARDS / f"{sid}-{kind}.json").is_file(), (sid, kind)
        for i, hint in enumerate(step["hints"]):
            card = json.loads((CARDS / f"{sid}-hint{i}.json").read_text(encoding="utf-8"))
            assert card["body"] == hint and card["title"] == f"Hint {i + 1} of {len(step['hints'])}"


def test_copy_never_names_another_editor_or_uses_emoji():
    texts = [json.dumps(LESSON, ensure_ascii=False)]
    texts += [p.read_text(encoding="utf-8") for p in CARDS.glob("nn*.json")]
    for t in texts:
        assert "Cursor" not in t
        assert not re.search(r"[\U0001F300-\U0001FAFF☀-➿]", t)


# ------------------------------------------------------------------------------------------------- step 1: network

def test_step1_correct_passes(tmp_path):
    screen, files = code_step(tmp_path, "nn1", nn_py("nn1"))
    assert _all(screen, "pass") and _all(files, "pass")


def test_step1_tanh_on_the_output_fails(tmp_path):
    wrong = nn_py("nn1", nn1=("return h1, h2, h2 @ W3 + b3", "return h1, h2, np.tanh(h2 @ W3 + b3)"))
    screen, files = code_step(tmp_path, "nn1", wrong)
    assert screen["nn1c4"] != "pass" and files["nn1p4"] != "pass"


def test_step1_missing_second_layer_fails(tmp_path):
    wrong = nn_py("nn1", nn1=("    h2 = np.tanh(h1 @ W2 + b2)\n", "    h2 = h1\n"))
    screen, files = code_step(tmp_path, "nn1", wrong)
    assert screen["nn1c4"] != "pass" and files["nn1p3"] != "pass" and files["nn1p4"] != "pass"


def test_step1_the_starter_alone_passes_nothing(tmp_path):
    screen, files = code_step(tmp_path, "nn1", curated._starter())
    assert "pass" not in screen.values() and "pass" not in files.values()


# ------------------------------------------------------------------------------------------------- step 2: backprop

def test_step2_correct_passes(tmp_path):
    screen, files = code_step(tmp_path, "nn2", nn_py("nn2"))
    assert _all(screen, "pass") and _all(files, "pass")


@pytest.mark.parametrize("swap, row", [
    (("d_out @ W3.T", "d_out @ W3"), "2"),                       # W3 instead of W3.T
    (("d_h2 @ W2.T * (1 - h1 ** 2)", "d_h2 @ W2.T"), "4"),       # no tanh slope on the first layer
    (("2 * (out - y) / len(X)", "2 * (y - out) / len(X)"), "3"),  # the error's sign flipped
])
def test_step2_common_mistakes_fail(tmp_path, swap, row):
    screen, files = code_step(tmp_path, "nn2", nn_py("nn2", nn2=swap))
    assert screen[f"nn2c{row}"] != "pass" and files[f"nn2p{row}"] != "pass"


# ------------------------------------------------------------------------------------------------- step 3: the loop

def test_step3_correct_passes(tmp_path):
    screen, files = code_step(tmp_path, "nn3", nn_py("nn3"))
    assert _all(screen, "pass") and _all(files, "pass")


@pytest.mark.parametrize("swap, row", [
    (("    b1 -= lr * db1\n", ""), "2"),                          # a bias never steps
    (("W2 -= lr * dW2", "W2 += lr * dW2"), "2"),                   # uphill
    (("range(20000)", "range(2000)"), "1"),                        # too few epochs
    (("np.mean((out - y) ** 2)", "np.mean(out - y)"), "4"),        # not squared
])
def test_step3_common_mistakes_fail(tmp_path, swap, row):
    screen, files = code_step(tmp_path, "nn3", nn_py("nn3", nn3=swap))
    assert screen[f"nn3c{row}"] != "pass" and files[f"nn3p{row}"] != "pass"


# ------------------------------------------------------------------------------------------------- step 4: train

def test_step4_the_real_run_passes(tmp_path):
    screen, files = run_step(tmp_path, "nn4", nn_py("nn3"), LOSSES)
    assert _all(screen, "pass") and _all(files, "pass")


def test_step4_zero_weights_stay_stuck_and_fail(tmp_path):
    zeros = nn_py("nn3", nn1=("W1 = np.random.randn(1, 4)", "W1 = np.zeros((1, 4))"))
    screen, files = run_step(tmp_path, "nn4", zeros, STUCK_RUN)
    assert screen["nn4c1"] == "fail" and files["nn4p2"] == "fail"
    assert curated.is_stuck(curated.parse_output(STUCK_RUN)["losses"])


def test_step4_a_run_still_going_is_not_a_fail_yet(tmp_path):
    (tmp_path / "nn.py").write_text(nn_py("nn3"), encoding="utf-8")
    ctx = ev.RunContext(workdir=str(tmp_path), command=RUN, running=True, output_tail=STUCK_RUN[:3])
    assert _statuses(STEPS["nn4"], ctx, "checks")["nn4c1"] == "pending"


# ------------------------------------------------------------------------------------------------- step 5: test it

def test_step5_correct_passes(tmp_path):
    screen, files = code_step(tmp_path, "nn5", nn_py("nn5"))
    assert _all(screen, "pass") and _all(files, "pass")


def test_step5_printing_h2_instead_of_out_fails(tmp_path):
    wrong = nn_py("nn5", nn5=("np.round(out, 1)", "np.round(h2, 1)"))
    screen, files = code_step(tmp_path, "nn5", wrong)
    assert screen["nn5c1"] != "pass" and files["nn5p1"] != "pass"


# ------------------------------------------------------------------------------------------------- step 6: answers

def test_step6_the_real_run_passes(tmp_path):
    screen, files = run_step(tmp_path, "nn6", nn_py("nn5"), FULL_RUN)
    assert _all(screen, "pass") and _all(files, "pass")


def test_step6_the_training_run_alone_does_not_pass(tmp_path):
    """Step 4's terminal (losses only) is still on screen when step 6 starts: it must not pass step 6."""
    screen, files = run_step(tmp_path, "nn6", nn_py("nn5"), LOSSES)
    assert screen["nn6c1"] != "pass" and files["nn6p2"] != "pass"


@pytest.mark.parametrize("answers", ["[-0.9, 0.0, 0.9]", "[0.0, 0.0, 0.0]", "[1.0, 0.0, -1.0]"])
def test_step6_wrong_answers_fail(tmp_path, answers):
    screen, files = run_step(tmp_path, "nn6", nn_py("nn5"), [*LOSSES, *WEIGHTS, answers])
    assert screen["nn6c1"] != "pass" and files["nn6p2"] != "pass"


def test_step6_hint_points_at_the_answer_line():
    """nn.py prints the losses, then six weight lines, then the answers: the answers are the last line, not the
    first line after the losses (that is W1). The hint and the common mistake must send the learner to it."""
    assert FULL_RUN[len(LOSSES)].startswith("W1 ") and FULL_RUN[-1] == ANSWERS
    copy = " ".join(STEPS["nn6"]["hints"] + STEPS["nn6"]["common_mistakes"])
    assert "first line after the losses" not in copy and "line under them" not in copy
    assert "last line" in STEPS["nn6"]["hints"][1]


# ------------------------------------------------------------------------------------------------- the real run

try:
    import numpy  # noqa: F401
    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False
needs_numpy = pytest.mark.skipif(not HAS_NUMPY, reason="needs numpy")


@needs_numpy
def test_the_recorded_run_is_the_real_run(tmp_path):
    """The losses and the answers are exact; a weight's third decimal can differ between NumPy builds."""
    (tmp_path / "nn.py").write_text(nn_py("nn5"), encoding="utf-8")
    out = subprocess.run([sys.executable, "nn.py"], cwd=tmp_path, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    lines = out.stdout.splitlines()
    assert lines[:len(LOSSES)] == LOSSES and lines[-1] == ANSWERS
    assert [ln.split()[0] for ln in lines[len(LOSSES):-1]] == ["W1", "b1", "W2", "b2", "W3", "b3"]
    assert curated.parse_output(lines)["final"] is not None  # the panel can draw the learner's own weights


@needs_numpy
def test_the_lesson_file_is_what_the_script_writes():
    """demo/cache is written by scripts/make_nn_demo.py: a hand edit to one and not the other is lost on regenerate."""
    import importlib.util
    path = curated.config.REPO_ROOT / "scripts" / "make_nn_demo.py"
    spec = importlib.util.spec_from_file_location("make_nn_demo", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.LESSON["steps"] == LESSON["steps"] and mod.LESSON["lesson"] == LESSON["lesson"]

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


# ------------------------------------------------------------------------- paste variants (Check my work, 8 reports)
# Correct code a learner really pastes or types must pass every row of its step: the screen checks (VS Code showing
# the file), the file checks (the saved nn.py) and the session's code gate on top (code_gate.review: the file compiles
# and every call of the step's code is in it). Equivalent forms are read through server/checks/py_canon; a rewrite
# there never changes what the program does, so every wrong answer below still fails.

from server.checks import py_canon  # noqa: E402
from server.orchestrator import code_gate, editor_text  # noqa: E402


def verdict(tmp_path: Path, sid: str, text: str, screen: str | None = None) -> tuple[dict[str, str], list[dict]]:
    """Every row of a code step on ``text`` (saved as nn.py; VS Code shows ``screen``, default the same text), then
    the code gate the session runs on the file's exact text -> ({row id: status}, failing gate rows)."""
    (tmp_path / "nn.py").write_text(text, encoding="utf-8", newline="")
    step = STEPS[sid]
    shown = (text if screen is None else screen).splitlines()
    screen_rows = _statuses(step, ev.RunContext(workdir=str(tmp_path), screen={"Code": shown}), "checks")
    file_rows = _statuses(step, ev.RunContext(workdir=str(tmp_path)), "precision")
    results = [{"checkId": k, "label": k, "status": v} for k, v in screen_rows.items()]
    gated, bad = code_gate.review(step, results, text, "nn.py", syntax=True, whole=True)
    return {**file_rows, **{r["checkId"]: r["status"] for r in gated}}, bad


def _sub(*pairs: tuple[str, str]):
    def f(code: str) -> str:
        for a, b in pairs:
            assert a in code, a
            code = code.replace(a, b)
        return code
    return f


def _indent2(code: str) -> str:  # two-space indentation instead of four
    return "\n".join(ln[(len(ln) - len(ln.lstrip(" "))) // 2:] for ln in code.split("\n"))


def _tabs(code: str) -> str:
    return "\n".join("\t" * ((len(ln) - len(ln.lstrip(" "))) // 4) + ln.lstrip(" ") for ln in code.split("\n"))


def _comments(code: str) -> str:  # a trailing comment on every line that ends a statement
    return "\n".join(ln + "  # mine" if ln.strip() and not ln.rstrip().endswith((",", "(")) else ln
                     for ln in code.split("\n"))


def _spaced(code: str) -> str:  # extra spaces inside every bracket and around =
    return code.replace("(", "( ").replace(")", " )").replace(" = ", "  =  ")


def _tight(code: str) -> str:  # no spaces around operators
    return re.sub(r" (\*\*|-=|[-+*/@=]) ", r"\1", code)


GENERIC = {"as pasted": lambda c: c, "two-space indent": _indent2, "tabs": _tabs, "trailing comments": _comments,
           "extra spaces": _spaced, "no spaces": _tight}

VARIANTS: dict[str, dict] = {
    "nn1": {
        **GENERIC,
        "X.dot(W)": _sub(("X @ W1", "X.dot(W1)"), ("h1 @ W2", "h1.dot(W2)"), ("h2 @ W3", "h2.dot(W3)")),
        "np.dot(X, W)": _sub(("X @ W1", "np.dot(X, W1)"), ("h1 @ W2", "np.dot(h1, W2)"),
                             ("h2 @ W3 + b3", "np.dot(h2, W3) + b3")),
        "np.matmul": _sub(("X @ W1", "np.matmul(X, W1)"), ("h1 @ W2", "np.matmul(h1, W2)")),
        "brackets around X @ W1": _sub(("np.tanh(X @ W1 + b1)", "np.tanh((X @ W1) + b1)")),
    },
    "nn2": {
        **GENERIC,
        "X.shape[0]": _sub(("len(X)", "X.shape[0]")),
        ".dot(W.T)": _sub(("d_out @ W3.T", "d_out.dot(W3.T)"), ("d_h2 @ W2.T", "d_h2.dot(W2.T)")),
        "np.dot": _sub(("d_out @ W3.T", "np.dot(d_out, W3.T)"), ("d_h2 @ W2.T", "np.dot(d_h2, W2.T)")),
        "transpose()": _sub(("d_out @ W3.T", "d_out @ W3.transpose()"), ("d_h2 @ W2.T", "d_h2 @ np.transpose(W2)")),
        "np.square(h)": _sub(("h2 ** 2", "np.square(h2)"), ("h1 ** 2", "h1 * h1")),
        "2.0 *": _sub(("2 * (out - y)", "2.0 * (out - y)")),
    },
    "nn3": {
        **GENERIC,
        "range(20_000)": _sub(("range(20000)", "range(20_000)")),
        "range(0, 20000)": _sub(("range(20000)", "range(0, 20000)")),
        "epochs = 20000": _sub(("lr = 0.1\n", "lr = 0.1\nepochs = 20000\n"), ("range(20000)", "range(epochs)")),
        "EPOCHS = 20_000 + range(0, EPOCHS)": _sub(("lr = 0.1\n", "EPOCHS = 20_000\nlr = 0.1\n"),
                                                   ("range(20000)", "range(0, EPOCHS)")),
        "range(int(2e4))": _sub(("range(20000)", "range(int(2e4))")),
        "for i in": _sub(("for epoch in", "for i in"), ("if epoch %", "if i %"), ("{epoch:5d}", "{i:5d}")),
        "W = W - lr * dW": _sub(*[(f"{w} -= lr * d{w}", f"{w} = {w} - lr * d{w}")
                                  for w in ("W1", "b1", "W2", "b2", "W3", "b3")]),
        "dW * lr": _sub(*[(f"{w} -= lr * d{w}", f"{w} -= d{w} * lr") for w in ("W1", "b1", "W2", "b2", "W3", "b3")]),
        "(e ** 2).mean()": _sub(("np.mean((out - y) ** 2)", "((out - y) ** 2).mean()")),
        "np.square": _sub(("np.mean((out - y) ** 2)", "np.mean(np.square(out - y))")),
        "% format": _sub(('print(f"epoch {epoch:5d}  loss {loss:.4f}")',
                          'print("epoch %5d  loss %.4f" % (epoch, loss))')),
    },
    "nn5": {
        **GENERIC,
        "single quotes": _sub(*[(f'"{n}"', f"'{n}'") for n in ("W1", "b1", "W2", "b2", "W3", "b3")]),
        "a list of pairs": _sub(('(("W1", W1)', '[("W1", W1)'), ('("b3", b3)):', '("b3", b3)]:')),
        "np.round(out, decimals=1)": _sub(("np.round(out, 1)", "np.round(out, decimals=1)")),
        "out.round(1)": _sub(("np.round(out, 1)", "out.round(1)")),
        "np.around": _sub(("np.round(out, 1)", "np.around(out, 1)")),
    },
}


def _pasted(sid: str, variant) -> str:
    """The starter with every step before ``sid`` as given and ``sid``'s code in ``variant``'s form."""
    order = ["nn1", "nn2", "nn3", "nn5"]
    src = curated._starter()
    for s in order[: order.index(sid) + 1]:
        code = variant(_code(s)) if s == sid else _code(s)
        src = src.replace(MARKS[s] + "\n", MARKS[s] + "\n" + code + "\n", 1)
    return src


def _all_pass(rows: dict[str, str], bad: list[dict]) -> bool:
    return not bad and bool(rows) and set(rows.values()) == {"pass"}


@pytest.mark.parametrize("sid, name", [(s, n) for s, vs in VARIANTS.items() for n in vs])
def test_paste_variant_passes_every_row(tmp_path, sid, name):
    text = _pasted(sid, VARIANTS[sid][name])
    compile(text, "nn.py", "exec")  # each variant is a program that runs
    rows, bad = verdict(tmp_path, sid, text)
    assert _all_pass(rows, bad), (rows, bad)


def test_every_code_step_has_at_least_eight_correct_variants():
    assert all(len(VARIANTS[s]) >= 8 for s in ("nn1", "nn2", "nn3", "nn5"))


@pytest.mark.parametrize("sid", ["nn1", "nn2", "nn3", "nn5"])
def test_crlf_file_passes(tmp_path, sid):
    """Saved with Windows line ends (a paste from a web page): the same code."""
    text = _pasted(sid, GENERIC["as pasted"]).replace("\n", "\r\n")
    rows, bad = verdict(tmp_path, sid, text)
    assert _all_pass(rows, bad), (rows, bad)


def test_ocr_curly_quotes_on_screen_pass(tmp_path):
    """OCR reads VS Code's straight quotes as curly ones: the f-string print and ("W1", W1) are still there."""
    text = _pasted("nn5", GENERIC["as pasted"])
    shown = (text.replace('f"epoch', "f“epoch").replace('.4f}")', ".4f}”)")
             .replace('("W1", W1)', "(‘W1’, W1)").replace('("W3", W3)', "(“W3”, W3)"))
    rows, bad = verdict(tmp_path, "nn3", text, screen=shown)
    assert rows["nn3c3"] == "pass" and not bad
    rows, bad = verdict(tmp_path, "nn5", text, screen=shown)
    assert rows["nn5c2"] == "pass" and not bad


def test_a_block_pasted_one_level_too_deep_is_seen_but_said_to_not_compile(tmp_path):
    """The rows see the code (it is all there), and the code gate's syntax row says why it can't run yet."""
    text = _pasted("nn1", lambda c: "\n".join("    " + ln if ln else ln for ln in c.split("\n")))
    rows, bad = verdict(tmp_path, "nn1", text)
    assert all(rows[f"nn1c{k}"] == "pass" for k in range(1, 5))
    assert [r["checkId"] for r in bad] == ["nn1-syntax"] and "indent" in bad[0]["detail"]


# ---- wrong answers stay wrong, in every spelling

WRONG = [
    ("nn3", "nn3c1", _sub(("range(20000)", "range(2000)"))),
    ("nn3", "nn3c1", _sub(("range(20000)", "range(2_000)"))),
    ("nn3", "nn3c1", _sub(("lr = 0.1\n", "lr = 0.1\nepochs = 2000\n"), ("range(20000)", "range(epochs)"))),
    ("nn3", "nn3c1", _sub(("lr = 0.1\n", "lr = 0.1\nepochs = 20000\nepochs = 200\n"),
                          ("range(20000)", "range(epochs)"))),                  # rebound: not a constant
    ("nn3", "nn3c1", _sub(("lr = 0.1\n", "lr = 0.1\nepochs = 20000\nepochs //= 100\n"),
                          ("range(20000)", "range(epochs)"))),
    ("nn3", "nn3c1", _sub(("range(20000)", "range(0, 20000, 2)"))),             # half the epochs
    ("nn3", "nn3c1", _sub(("range(20000)", "range(20000 // 10)"))),
    ("nn3", "nn3c2", _sub(("    b1 -= lr * db1\n", ""))),                       # a bias never steps
    ("nn3", "nn3c2", _sub(("W2 -= lr * dW2", "W2 += lr * dW2"))),               # uphill
    ("nn3", "nn3c2", _sub(("W2 -= lr * dW2", "W2 -= dW2 * lr * lr"))),
    ("nn3", "nn3c4", _sub(("np.mean((out - y) ** 2)", "(out - y).mean()"))),   # not squared
    ("nn2", "nn2c2", _sub(("d_out @ W3.T", "d_out.dot(W3)"))),                  # W3 instead of W3.T, via .dot
    ("nn2", "nn2c2", _sub(("d_out @ W3.T", "np.dot(W3.T, d_out)"))),            # the order swapped
    ("nn2", "nn2c4", _sub(("(1 - h1 ** 2)", "(1 - np.square(h2))"))),           # the wrong layer's slope
    ("nn2", "nn2c3", _sub(("len(X)", "y.shape[1]"))),
    ("nn1", "nn1c4", _sub(("return h1, h2, h2 @ W3 + b3", "return h1, h2, np.tanh(np.dot(h2, W3) + b3)"))),
    ("nn5", "nn5c1", _sub(("np.round(out, 1)", "h2.round(1)"))),                # printing h2, not out
]


@pytest.mark.parametrize("sid, row, variant", WRONG, ids=[f"{s}-{r}-{i}" for i, (s, r, _) in enumerate(WRONG)])
def test_a_wrong_answer_fails_its_row_in_any_spelling(tmp_path, sid, row, variant):
    rows, _ = verdict(tmp_path, sid, _pasted(sid, variant))
    assert rows[row] != "pass"
    prow = row.replace("c", "p", 1)
    if prow in rows:
        assert rows[prow] != "pass"


@pytest.mark.parametrize("sid, broken", [
    ("nn3", _sub(("for epoch in range(20000):", "for epoch in range(20000)"))),  # the colon lost
    ("nn1", _sub(("def forward(X):", "def forward(X)"))),
    ("nn2", _sub(("    d_h1 = ", "  d_h1 = "))),                                 # inconsistent indentation
    ("nn5", _sub(("print(name, (np.round(w, 3) + 0.0).tolist())", "print(name, (np.round(w, 3) + 0.0).tolist()"))),
    ("nn3", _sub(('f"epoch {epoch:5d}  loss {loss:.4f}"', "f“epoch {epoch:5d}  loss {loss:.4f}”"))),
])
def test_a_syntax_error_never_passes_the_step(tmp_path, sid, broken):
    """py_canon gives a file that doesn't compile no canonical view, and the code gate fails it on its syntax row."""
    text = _pasted(sid, broken)
    with pytest.raises(SyntaxError):
        compile(text, "nn.py", "exec")
    assert py_canon.canonical(text) is None
    _, bad = verdict(tmp_path, sid, text)
    assert bad and bad[0]["checkId"] == f"{sid}-syntax"


def test_zero_weights_still_fail_the_training_run_in_any_spelling(tmp_path):
    zeros = _pasted("nn3", GENERIC["as pasted"]).replace("W1 = np.random.randn(1, 4)", "W1 = np.zeros((1, 4))")
    zeros = zeros.replace("range(20000)", "range(20_000)")
    screen, files = run_step(tmp_path, "nn4", zeros, STUCK_RUN)
    assert screen["nn4c1"] == "fail" and files["nn4p2"] == "fail" and files["nn4p1"] == "pass"


def test_step4_saved_file_with_a_variant_loop_passes(tmp_path):
    text = _pasted("nn3", VARIANTS["nn3"]["epochs = 20000"])
    screen, files = run_step(tmp_path, "nn4", text, LOSSES)
    assert _all(screen, "pass") and _all(files, "pass")


# ---- the whole buffer, not the visible lines

class _Buffers:
    """editor_text.EditorBuffers as the companion extension fills it: VS Code's exact text of nn.py."""

    def __init__(self, text: str):
        self._text = text

    def text(self, path):
        return self._text

    def dirty(self, path):
        return False


def test_check_reads_the_whole_live_buffer_not_the_visible_lines(tmp_path):
    """The loop is 300 lines down, scrolled off screen: VS Code's buffer (all of it) still has it, in any spelling."""
    text = _pasted("nn3", VARIANTS["nn3"]["epochs = 20000"]).replace("# Training\n", "# Training\n" + "\n" * 300)
    (tmp_path / "nn.py").write_text(text, encoding="utf-8")
    path = tmp_path / "nn.py"
    for c in STEPS["nn3"]["checks"]:
        res, unsaved = editor_text.check_on_editor(c, [path], _Buffers(text), ev.search_screen,
                                                   ev.screen_check_on_file, ev.scan_windows)
        assert res["status"] == "pass" and not unsaved, (c["id"], res)


def test_the_saved_file_alone_reads_every_spelling(tmp_path):
    """screen_check_on_file (the session's grade when the editor window can't be read) reads the variants too."""
    text = _pasted("nn3", VARIANTS["nn3"]["EPOCHS = 20_000 + range(0, EPOCHS)"])
    (tmp_path / "nn.py").write_text(text, encoding="utf-8")
    for c in STEPS["nn3"]["checks"]:
        assert ev.screen_check_on_file(c, tmp_path / "nn.py")["status"] == "pass", c["id"]


@pytest.mark.xfail(strict=True, reason="owned by eyuel-fixes (stale saved copy vs live buffer): with no companion "
                   "buffer, a VS Code check reads only the OCR'd visible lines, so a loop scrolled off screen is "
                   "'not in nn.py yet' though the saved nn.py has it")
def test_ocr_only_screen_with_the_loop_scrolled_off_still_passes(tmp_path):
    text = _pasted("nn3", GENERIC["as pasted"])
    (tmp_path / "nn.py").write_text(text, encoding="utf-8")
    visible = text.split("# Training")[0].splitlines()[-30:]  # the network and backprop on screen, not the loop
    ctx = ev.RunContext(workdir=str(tmp_path), screen={"Code": visible})
    assert _statuses(STEPS["nn3"], ctx, "checks")["nn3c1"] == "pass"

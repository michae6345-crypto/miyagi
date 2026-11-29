"""A real mistake gets a Not yet that says what's wrong and exactly what to do next (Nov 29, mistake-explain).

The curated neural-net lesson's known wrong answers, pasted and saved, then Check my work. Before, the Not yet read the
failing row's label ("Still to do: Hidden layers use tanh, the output doesn't." / "Still to do: The loop runs 20,000
epochs."), the row that knew the line and the change ("needs h2 @ W3 + b3 on line 19, not np.tanh(h2 @ W3 + b3)") was
dropped, W3 for W3.T also listed a false "tanh slope" item, and a Check over an off-track card said its title alone
("All weights start at zero"). Now: line 1 what's wrong (the line or the name), line 2 the exact change; applying the
change passes the step, so the fix is never wrong.

Offline: no model, no screen capture, no companion, no editor. Run:
  env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest server/orchestrator/tests/test_mistake_explain.py -q"""

from __future__ import annotations

import ast
import re
import time

import pytest

from server.orchestrator import code_gate, curated
from server.orchestrator.session import fix_caption, missing_lines
from server.orchestrator.tests.test_check_live import _check_cards, _nn_rig, _to_step
from server.orchestrator.tests.test_nn_demo_lesson import nn_py
from server.orchestrator.tests.test_session import run

STEPS = {s["id"]: s for s in curated.lesson_for("x", force=True)["steps"]}

# (step, the learner's version of one line: (right, wrong), what line 1 must say, the fix line exactly)
MISTAKES = {
    "tanh on the output": (
        "nn1", ("return h1, h2, h2 @ W3 + b3", "return h1, h2, np.tanh(h2 @ W3 + b3)"),
        r"^Line \d+ puts tanh on the output; only hidden layers use it\.$",
        "Change np.tanh(h2 @ W3 + b3) to h2 @ W3 + b3."),
    "no second layer": (
        "nn1", ("    h2 = np.tanh(h1 @ W2 + b2)\n", ""),
        r"^The forward pass has no second hidden layer, h2\.$",
        "Add h2 = np.tanh(h1 @ W2 + b2) below line {h1}."),
    "second layer is h1": (
        "nn1", ("    h2 = np.tanh(h1 @ W2 + b2)\n", "    h2 = h1\n"),
        r"^Line \d+ skips the second layer's weights, W2\.$",
        "Make line {h2} read h2 = np.tanh(h1 @ W2 + b2)."),
    "W3 for W3.T": (
        "nn2", ("d_out @ W3.T", "d_out @ W3"),
        r"^Line \d+ uses W3; the error flows back through W3\.T\.$",
        "Change d_out @ W3 to d_out @ W3.T."),
    "error sign flipped": (
        "nn2", ("2 * (out - y)", "2 * (y - out)"),
        r"^Line \d+ flips the error's sign: it starts as out - y\.$",
        "Change 2 * (y - out) / len(X) to 2 * (out - y) / len(X)."),
    "+= for -=": (
        "nn3", ("W3 -= lr * dW3", "W3 += lr * dW3"),
        r"^Line \d+ adds the gradient, so W3 moves uphill\.$",
        "Change W3 += lr * dW3 to W3 -= lr * dW3."),
    "2000 epochs": (
        "nn3", ("range(20000)", "range(2000)"),
        r"^Line \d+ runs 2,000 epochs, not 20,000\.$",
        "Change range(2000) to range(20000)."),
    "printing h2": (
        "nn5", ("np.round(out, 1)", "np.round(h2, 1)"),
        r"^Line \d+ prints h2, a hidden layer; the answers are in out\.$",
        "Change np.round(h2, 1) to np.round(out, 1)."),
}


def _line(text: str, needle: str) -> int:
    return next(i for i, ln in enumerate(text.splitlines(), 1) if needle in ln)


def _apply(text: str, fix: str) -> str:
    """The Not yet's fix line done to the file, as the learner would."""
    lines = text.splitlines(keepends=True)
    if m := re.fullmatch(r"(?:On line \d+, change|Change) (.+) to (.+)\.", fix):
        assert text.count(m.group(1)) == 1, fix  # names one place in the file
        return text.replace(m.group(1), m.group(2), 1)
    if m := re.fullmatch(r"Make line (\d+) read (.+)\.", fix):
        n = int(m.group(1))
        indent = re.match(r"\s*", lines[n - 1]).group(0)
        return "".join(lines[:n - 1] + [indent + m.group(2) + "\n"] + lines[n:])
    m = re.fullmatch(r"Add (.+) below line (\d+)\.", fix)
    assert m, fix
    n = int(m.group(2))
    indent = re.match(r"\s*", lines[n - 1]).group(0)
    return "".join(lines[:n] + [indent + m.group(1) + "\n"] + lines[n:])


async def _check(rig, screen, text: str) -> list[dict]:
    (rig.workdir / "nn.py").write_text(text, encoding="utf-8")
    screen.text["Code"] = ["nn.py", *text.splitlines()]
    await rig.s.on_file_change([str(rig.workdir / "nn.py")])
    await rig.settle()
    mark = rig.mark()
    await rig.s.action("check_step")
    await rig.settle()
    return _check_cards(rig, mark)


@pytest.mark.parametrize("name", list(MISTAKES))
def test_a_known_mistake_says_whats_wrong_then_the_fix_and_the_fix_passes(tmp_path, monkeypatch, name):
    sid, swap, why, fix = MISTAKES[name]
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    out: dict = {}

    async def go():
        await _to_step(rig, screen, sid)
        wrong = nn_py(sid, **{sid: swap})
        cards = await _check(rig, screen, wrong)
        out["card"] = [c for c in cards if c.get("title") == "Not yet"][-1]
        out["wrong"] = wrong
        out["fixed"] = _apply(wrong, out["card"]["body"].split("\n")[-1])
        await _check(rig, screen, out["fixed"])
        out["passed"] = [p["stepId"] for p in rig.of("step.passed")]

    run(go())
    body = out["card"]["body"].split("\n")
    assert len(body) == 2, body  # what's wrong, then the fix: no list of labels, no essay
    assert re.match(why, body[0]), body
    want = fix.format(h1=_line(out["wrong"], "h1 = np.tanh(X @ W1 + b1)"),
                      h2=_line(out["wrong"], "h2 =") if "h2 =" in out["wrong"] else 0)
    assert body[1] == want, body
    if body[0].startswith("Line "):  # it points at the real line
        n = int(body[0].split()[1])
        assert swap[1].strip() in out["wrong"].splitlines()[n - 1]
    assert "Still to do" not in out["card"]["body"] and "something" not in out["card"]["body"].lower()
    assert len(body[0].split()) <= 12, body[0]
    assert out["fixed"] == nn_py(sid), "the fix line makes the step's own code"
    assert sid in out["passed"], out["passed"]  # applying it passes the step


def test_w3_for_w3t_never_lists_a_false_tanh_slope_item(tmp_path, monkeypatch):
    """The tanh-slope row's pattern holds W3.T too: it failed beside nn2c2 with "not in nn.py yet" (false: the slope
    is there) and the Not yet listed it. Now both rows name the same line and change."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        await _to_step(rig, screen, "nn2")
        await _check(rig, screen, nn_py("nn2", nn2=("d_out @ W3.T", "d_out @ W3")))

    run(go())
    rows = {r["checkId"]: r for r in rig.s.last_results if r.get("status") == "fail"}
    assert set(rows) == {"nn2c2", "nn2c4"}
    assert rows["nn2c2"]["detail"] == rows["nn2c4"]["detail"] and "not in" not in rows["nn2c4"]["detail"]
    assert not [p for p in rig.of("check.updated") if "not in nn.py" in (p.get("detail") or "")]
    card = [c for c in rig.of("card") if c.get("title") == "Not yet"][-1]
    assert "slope" not in card["body"] and card["fixCaption"] == "Fix the third line, then check again"


def test_check_over_the_instant_sign_card_says_it_whole_and_keeps_do_it_for_me(tmp_path, monkeypatch):
    """The planted sign bug: its off-track card goes up at the save (curated.known_offtrack). Check then answered
    with the card's title alone; now the line and the change, and the off-track's Do it for me stays on it."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    wrong = nn_py("nn2", nn2=("(1 - h2 ** 2)", "(1 + h2 ** 2)"))

    async def go():
        await _to_step(rig, screen, "nn2")
        rig.clock.t += 5
        return await _check(rig, screen, wrong)

    cards = run(go())
    off = rig.of("offtrack")
    assert off and off[-1]["title"] == "Wrong sign in the d_h2 tanh slope"
    card = [c for c in cards if c.get("title") == "Not yet"][-1]
    n = _line(wrong, "(1 + h2 ** 2)")
    assert card["body"] == f"Line {n} has the wrong sign in tanh's slope.\nChange 1 + h2 ** 2 to 1 - h2 ** 2."
    assert "apply_fix" in card["actions"]


# A right line in another spelling the real check passes (py_canon, #323), beside a known mistake on another line of
# the same row: (step, the right line: (the lesson's, the learner's), the mistake: (right, wrong), the Not yet's two
# lines, {n} = the mistake's line). The row's parts read the raw text, so each spelling was named ("On line 25,
# change ...") over the real mistake.
_SIGN_H1 = (("(1 - h1 ** 2)", "(1 + h1 ** 2)"),
            ["Line {n} has the wrong sign in tanh's slope.", "Change 1 + h1 ** 2 to 1 - h1 ** 2."])  # nn2c4
_NO_W2T = (("d_h2 @ W2.T", "d_h2 @ W2"),
           ["Line {n} uses W2; the error flows back through W2.T.", "Change d_h2 @ W2 to d_h2 @ W2.T."])  # nn2c2 + nn2c4
_TANH_OUT = (("return h1, h2, h2 @ W3 + b3", "return h1, h2, np.tanh(h2 @ W3 + b3)"),
             ["Line {n} puts tanh on the output; only hidden layers use it.",
              "Change np.tanh(h2 @ W3 + b3) to h2 @ W3 + b3."])  # nn1c4
_B3_UPHILL = (("b3 -= lr * db3", "b3 += lr * db3"),
              ["Line {n} adds the gradient, so b3 moves uphill.", "Change b3 += lr * db3 to b3 -= lr * db3."])  # nn3c2
D_H2_SPELLINGS = ("(d_out @ W3.T)", "np.dot(d_out, W3.T)", "np.matmul(d_out, W3.T)", "d_out @ np.transpose(W3)",
                  "d_out @ (W3.T)", "d_out @ W3.transpose()")
RIGHT_ELSEWHERE = {
    **{f"nn2c4 {s}": ("nn2", ("d_out @ W3.T", s), *_SIGN_H1) for s in D_H2_SPELLINGS},
    **{f"nn2c2 {s}": ("nn2", ("d_out @ W3.T", s), *_NO_W2T) for s in D_H2_SPELLINGS},
    "nn1c4 np.dot": ("nn1", ("h1 = np.tanh(X @ W1 + b1)", "h1 = np.tanh(np.dot(X, W1) + b1)"), *_TANH_OUT),
    "nn1c4 np.matmul": ("nn1", ("h2 = np.tanh(h1 @ W2 + b2)", "h2 = np.tanh(np.matmul(h1, W2) + b2)"), *_TANH_OUT),
    "nn3c2 -= dW3 * lr": ("nn3", ("W3 -= lr * dW3", "W3 -= dW3 * lr"), *_B3_UPHILL),
    "nn3c2 = W3 - dW3 * lr": ("nn3", ("W3 -= lr * dW3", "W3 = W3 - dW3 * lr"), *_B3_UPHILL),
}


@pytest.mark.parametrize("name", list(RIGHT_ELSEWHERE))
def test_a_right_line_in_another_spelling_never_hides_the_real_mistake(tmp_path, monkeypatch, name):
    """The real check passes d_h2 = np.matmul(d_out, W3.T) * ..., W3 -= dW3 * lr, ...: a right line in any of those
    spellings is never named over the real mistake on another line, and the fix alone passes the step."""
    sid, (lesson, mine), (right, bad), said = RIGHT_ELSEWHERE[name]
    text = nn_py(sid)
    assert text.count(lesson) == 1 and text.count(right) == 1
    wrong = text.replace(lesson, mine, 1).replace(right, bad, 1)
    out: dict = {}

    async def go():
        await _to_step(rig, screen, sid)
        out["card"] = [c for c in await _check(rig, screen, wrong) if c.get("title") == "Not yet"][-1]
        await _check(rig, screen, _apply(wrong, out["card"]["body"].split("\n")[-1]))
        out["passed"] = [p["stepId"] for p in rig.of("step.passed")]

    rig, screen = _nn_rig(tmp_path, monkeypatch)
    run(go())
    n = _line(wrong, bad)
    assert n != _line(wrong, mine)
    assert out["card"]["body"].split("\n") == [s.format(n=n) for s in said]
    assert sid in out["passed"], out["passed"]  # the right line stays in its spelling: the real check passes it


@pytest.mark.parametrize("cid", ["nn2c2", "nn2c4"])
@pytest.mark.parametrize("d_h2", D_H2_SPELLINGS)
def test_every_transpose_spelling_reads_right_and_w3_alone_never_does(cid, d_h2):
    """W3.transpose() is W3.T: never "uses W3" (the lookahead let .transpose through) and never a fix that leaves
    W3.T() behind. d_out @ W3 still fails, and a wrong matrix's fix is code that runs."""
    assert curated.math_finding(cid, NN.replace("d_out @ W3.T", d_h2, 1).splitlines()) is None
    assert curated.math_finding(cid, NN.replace("d_out @ W3.T", "d_out @ W3", 1).splitlines())["why"].endswith(
        "uses W3; the error flows back through W3.T.")
    wrong = NN.replace("d_out @ W3.T", "d_out @ W2.transpose()", 1)
    got = curated.math_finding(cid, wrong.splitlines())
    assert got["why"] is None and "T()" not in got["fix"]
    fixed = _apply(wrong, got["fix"])
    ast.parse(fixed)
    assert curated.math_finding(cid, fixed.splitlines()) is None


@pytest.mark.parametrize("cid,old,new", [
    ("nn1c4", "h1 = np.tanh(X @ W1 + b1)", "h1 = np.tanh(np.dot(X, W1) + b1)"),
    ("nn1c4", "h2 = np.tanh(h1 @ W2 + b2)", "h2 = np.tanh(np.matmul(h1, W2) + b2)"),
    ("nn3c2", "W3 -= lr * dW3", "W3 -= dW3 * lr"),
    ("nn3c2", "W3 -= lr * dW3", "W3 = W3 - dW3 * lr"),
    ("nn6c1", "np.round(out, 1)", "np.round(out, decimals=1)"),
    ("nn5c1", "np.round(out, 1)", "np.round(out, decimals=1)"),
])
def test_a_right_line_in_another_spelling_reads_right(cid, old, new):
    """nn6c1 (It answers -1, 0, 1) fails for its output; np.round(out, decimals=1) is never named as the cause."""
    text = nn_py("nn5")
    assert text.count(old) == 1
    assert curated.math_finding(cid, text.replace(old, new, 1).splitlines()) is None


def test_printing_h2_with_decimals_still_names_h2():
    text = nn_py("nn5").replace("np.round(out, 1)", "np.round(h2, decimals=1)", 1)
    got = curated.math_finding("nn6c1", text.splitlines())
    assert got["why"] == f"Line {_line(text, 'np.round(h2')} prints h2, a hidden layer; the answers are in out."
    assert got["fix"] == "Change np.round(h2, decimals=1) to np.round(out, 1)."


def test_hint_after_the_not_yet_names_the_same_line_and_fix(tmp_path, monkeypatch):
    """Hint starts from the Not yet's "Change A to B" (card_copy.focus); a pair CHANGE cuts at a comma inside the
    code ("np.round(out" from "np.round(out, 1)") is never used: the hint gives the whole change."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    wrong = nn_py("nn5", nn5=("np.round(out, 1)", "np.round(h2, 1)"))

    async def go():
        await _to_step(rig, screen, "nn5")
        await _check(rig, screen, wrong)
        mark = rig.mark()
        for _ in range(2):
            await rig.s.action("hint")
            await rig.settle()
        return _check_cards(rig, mark)

    look, fix = run(go())[-2:]
    n = _line(wrong, "np.round(h2, 1)")
    assert look["body"] == f"Look at np.round(h2, 1) on line {n} of nn.py."
    assert fix["body"] == f"On line {n}, change np.round(h2, 1) to np.round(out, 1)."
    assert not code_gate.balanced("np.round(out") and code_gate.balanced("np.round(out, 1)")


# ------------------------------------------------------------------------------------------------- the run steps

def _stuck_out() -> list[str]:
    return [f"epoch {e:5d}  loss {curated.STUCK_LOSS:.4f}" for e in range(0, 20000, 2000)]


async def _run(rig, screen, lines: list[str]) -> None:
    rid = f"vscode-{time.monotonic_ns()}"
    await rig.s.ingest({"kind": "run_started", "run_id": rid, "command": "python3 nn.py", "cwd": str(rig.workdir),
                        "started_at": time.time()})
    await rig.s.ingest({"kind": "output", "run_id": rid, "lines": lines})
    await rig.s.ingest({"kind": "run_ended", "run_id": rid, "exit_code": 0})
    screen.text["Terminal"] = ["% python3 nn.py", *lines, "%"]
    await rig.settle()


def test_zero_weights_at_step_4_name_the_weights_and_the_fix(tmp_path, monkeypatch):
    """The Demo's shortcut: W1, W2 and W3 = zeros at step 1 pass every check; at step 4 the loss sits at 0.49. The
    instant off-track card goes up; Check my work then says which weights and the fix (it said the title alone)."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    zeros = (nn_py("nn3").replace("W1 = np.random.randn(1, 4)", "W1 = np.zeros((1, 4))")
             .replace("W2 = np.random.randn(4, 4)", "W2 = np.zeros((4, 4))")
             .replace("W3 = np.random.randn(4, 1) * 0.1", "W3 = np.zeros((4, 1))"))

    async def go():
        await rig.s.learn("a neural network", mode="lesson")
        await rig.settle()
        (rig.workdir / "nn.py").write_text(zeros, encoding="utf-8")
        screen.text["Code"] = ["nn.py", *zeros.splitlines()]
        await rig.s.goto_step(3)
        await rig.settle()
        await _run(rig, screen, _stuck_out())
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        return _check_cards(rig, mark)

    cards = run(go())
    off = rig.of("offtrack")
    assert off and off[-1]["title"] == "All weights start at zero"
    assert off[-1]["body"] == "Every hidden neuron starts the same, so the loss can't move. Start W1, W2 and W3 random."
    body = [c for c in cards if c.get("title") == "Not yet"][-1]["body"]
    assert body == ("W1, W2 and W3 start at zero, so the loss is stuck.\n"
                    "Start them with np.random.randn, as in step 1. Then run it again.")
    assert all(len(x.split()) <= 12 for x in body.replace(" Then run it again.", "").split("\n"))


def test_printing_h2_at_the_last_run_says_the_line_not_run_it_again(tmp_path, monkeypatch):
    """nn6's answer row said "not printed by the last run: run it again" while nn.py printed h2: a rerun prints the
    same. Now it names the line and the change, then the rerun."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    bad = nn_py("nn5", nn5=("np.round(out, 1)", "np.round(h2, 1)"))
    out = ["epoch     0  loss 0.8187", "epoch 18000  loss 0.0009",
           "[-0.9, -0.8, 0.7, 0.1, 0.0, 0.0, 0.0, 0.0, 0.9, 0.8, -0.7, -0.1]"]

    async def go():
        await rig.s.learn("a neural network", mode="lesson")
        await rig.settle()
        (rig.workdir / "nn.py").write_text(bad, encoding="utf-8")
        screen.text["Code"] = ["nn.py", *bad.splitlines()]
        await rig.s.goto_step(5)
        await rig.settle()
        await _run(rig, screen, out)
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        return _check_cards(rig, mark)

    body = [c for c in run(go()) if c.get("title") == "Not yet"][-1]["body"]
    n = _line(bad, "np.round(h2, 1)")
    assert body == (f"Line {n} prints h2, a hidden layer; the answers are in out.\n"
                    "Change np.round(h2, 1) to np.round(out, 1). Then run it again.")


# ------------------------------------------------------------------------------------------------- the wording

NN = nn_py("nn3")


def _found(cid: str, old: str, new: str) -> dict:
    assert old in NN, old
    got = curated.math_finding(cid, NN.replace(old, new).splitlines())
    assert got is not None
    return got


def test_a_reason_is_said_only_when_its_mistake_is_on_the_line():
    """Any other wrong line still gets the exact change, without a guessed reason."""
    got = _found("nn3c2", "W3 -= lr * dW3", "W3 += -lr * dW3")  # right maths, another spelling: never "uphill"
    assert got["why"] is None and got["fix"].startswith("On line ")
    assert got["fix"].endswith("change W3 += -lr * dW3 to W3 -= lr * dW3.")
    got = _found("nn3c2", "W3 -= lr * dW3", "W3 -= dW3")  # no lr: not uphill either
    assert got["why"] is None and got["fix"].endswith("change W3 -= dW3 to W3 -= lr * dW3.")
    got = _found("nn2c2", "d_out @ W3.T", "d_out @ W2.T")  # the wrong matrix, not a missing .T
    assert got["why"] is None and got["fix"].endswith("change d_out @ W2.T to d_out @ W3.T.")
    got = _found("nn2c3", "2 * (out - y) / len(X)", "(out - y) / len(X)")  # no 2: not a sign flip
    assert got["why"] is None
    got = _found("nn1c4", "return h1, h2, h2 @ W3 + b3", "return h1, h2, h2 @ W3")  # no b3: not tanh
    assert got["why"] is None and got["fix"].endswith("change h2 @ W3 to h2 @ W3 + b3.")


def test_a_dot_spelling_with_a_wrong_sign_names_the_sign_not_the_transpose():
    got = _found("nn2c4", "d_out @ W3.T * (1 - h2 ** 2)", "d_out.dot(W3.T) * (1 + h2 ** 2)")
    assert got["why"].endswith("has the wrong sign in tanh's slope.")
    assert got["fix"] == "Change 1 + h2 ** 2 to 1 - h2 ** 2."
    # .dot without .T: the quoted bit "d_out.dot(W3" is cut in its bracket, so the fix gives the whole line
    text = NN.replace("d_out @ W3.T * (1 - h2 ** 2)", "d_out.dot(W3) * (1 - h2 ** 2)")
    got = curated.math_finding("nn2c2", text.splitlines())
    n = _line(text, "d_out.dot(W3)")
    assert got["why"] == f"Line {n} uses W3; the error flows back through W3.T."
    assert got["fix"] == f"Make line {n} read d_h2 = d_out @ W3.T * (1 - h2 ** 2)."


def test_one_epoch_is_singular():
    got = _found("nn3c1", "range(20000)", "range(1)")
    assert got["why"] == f"Line {_line(NN, 'range(20000)')} runs 1 epoch, not 20,000."
    assert _found("nn3c1", "range(20000)", "range(2_000)")["why"].endswith("runs 2,000 epochs, not 20,000.")


def test_a_missing_slope_and_a_missing_line_say_where():
    got = _found("nn2c4", " * (1 - h1 ** 2)", "")
    n = _line(NN.replace(" * (1 - h1 ** 2)", ""), "d_h1 = d_h2 @ W2.T")
    assert got["why"] == f"Line {n} needs tanh's slope, 1 - h1 ** 2."
    assert got["fix"] == f"Make line {n} read d_h1 = d_h2 @ W2.T * (1 - h1 ** 2)."
    got = _found("nn3c2", "    b3 -= lr * db3\n", "")
    assert got["why"] == "b3 never steps downhill."
    assert got["fix"] == f"Add b3 -= lr * db3 below line {_line(NN, 'W3 -= lr * dW3')}."


def test_the_judges_words_never_replace_a_known_mistake():
    """With the judge on, its free text ("Something is off in forward") lost to nothing but a few row shapes; a row
    that knows the mistake is the body."""
    row = {"checkId": "nn1c4", "status": "fail", "label": "Hidden layers use tanh, the output doesn't",
           "detail": "needs h2 @ W3 + b3 on line 19, not np.tanh(h2 @ W3 + b3)",
           "why": "Line 19 puts tanh on the output; only hidden layers use it.",
           "fix": "Change np.tanh(h2 @ W3 + b3) to h2 @ W3 + b3."}
    body = code_gate.not_yet_body("Something is off in forward", [row], sid="nn1")
    assert body == f"{row['why']}\n{row['fix']}"
    # the engine's own (save / type / run) still leads, and a syntax error still comes first
    saved = code_gate.not_yet_body("Save nn.py with ⌘S so I can check it", [row], sid="nn1", forced=True)
    assert saved.startswith("Save")
    syntax = {"checkId": "nn1-syntax", "status": "fail", "file": "nn.py", "label": "nn.py has no syntax errors",
              "detail": "line 4: invalid syntax"}
    assert "invalid syntax" in code_gate.not_yet_body("", [syntax, row], sid="nn1")


def test_fix_caption_says_fix_for_a_line_written_another_way():
    code = STEPS["nn2"]["code"]
    wrong = nn_py("nn2", nn2=("d_out @ W3.T", "d_out @ W3"))
    rows = missing_lines(code, wrong)
    assert fix_caption(rows, have=wrong) == "Fix the third line, then check again"
    gone = nn_py("nn2", nn2=("    d_h2 = d_out @ W3.T * (1 - h2 ** 2)\n", ""))
    assert fix_caption(missing_lines(code, gone), have=gone) == "Add the third line, then check again"
    assert fix_caption(rows) == "Add the third line, then check again"  # no text to compare: as before


def test_check_over_an_off_track_card_repeats_its_reason_and_its_fix(tmp_path, monkeypatch):
    """A Check whose failing rows an off-track card already covers answered with that card's title alone."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        await _to_step(rig, screen, "nn2")
        rig.s.last_offtrack = {"stepId": "nn2", "title": "Shapes don't line up",
                               "body": "d_out is 50x1 and W3 is 4x1. Use W3.T on line 25."}
        mark = rig.mark()
        await rig.s._notice("check_step")
        return _check_cards(rig, mark)

    card = run(go())[-1]
    assert card["title"] == "Not yet"
    assert card["body"] == "Shapes don't line up.\nd_out is 50x1 and W3 is 4x1. Use W3.T on line 25."


def test_a_generated_lessons_not_yet_is_unchanged(tmp_path, monkeypatch):
    """Fix vs Add and the off-track card's body are the curated lesson's (curated.active): a generated lesson's Not
    yet says "Add the third line" for a line written another way, and a Check over its off-track card says the
    card's title alone, as before."""
    from server.orchestrator.tests.test_check_verdicts import DICE, _rig

    rig, _screen = _rig(tmp_path, monkeypatch)
    near = DICE.replace('print("You rolled:", roll)', 'print("You rolled", roll)')  # the third line, another way
    out: dict = {}

    async def go():
        await rig.s.learn("dice", mode="lesson")
        await rig.settle()
        assert rig.s.step["id"] == "s1" and not curated.active(rig.s)
        (rig.workdir / "main.py").write_text(near, encoding="utf-8")
        out["not_yet"] = await rig.s._v2_shape("card", {"stepId": "s1", "kind": "answer", "title": "Not yet",
                                                        "body": "Still to do: Prints the roll."})
        rig.s.last_offtrack = {"stepId": "s1", "title": "The label has no colon",
                               "body": "Print You rolled: with its colon."}
        mark = rig.mark()
        await rig.s._notice("check_step")
        out["notice"] = _check_cards(rig, mark)[-1]

    run(go())
    rows = out["not_yet"]["missingLines"]
    assert [r["state"] for r in rows] == ["ok", "ok", "missing"]
    assert out["not_yet"]["fixCaption"] == "Add the third line, then check again"
    assert fix_caption(rows, have=near) == "Fix the third line, then check again"  # what the curated lesson says
    assert out["notice"]["title"] == "Not yet" and out["notice"]["body"] == "The label has no colon"


def test_the_lessons_common_mistakes_cover_the_known_wrong_answers():
    """The live coach (Claude) reads common_mistakes: the known wrong answers are named there too."""
    said = " ".join(m for s in STEPS.values() for m in s.get("common_mistakes") or [])
    for words in ("tanh on the output", "W3 instead of W3.T", "+= instead of -=", "range(2000)",
                  "W1, W2 and W3 at zero", "Printing h2 instead of out"):
        assert words in said, words

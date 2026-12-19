"""Dec 19 (screen watching, PR #443): the files-only (precision) route waits for the step's own terminal command, and
never passes code the step's file lacks."""
from __future__ import annotations

from server.checks import RunContext, evaluate_gate
from server.checks import blocks
from server.checks import evaluator as E

RUN_STEP = {
    "id": "s3",
    "targets": [{"app": "Terminal", "match": "python3 calculator.py"}],
    "checks": [{"id": "s3c1", "type": "screen_contains", "app": "Terminal", "pattern": r"Result:\s+4\.0"}],
    "precision_checks": [{"id": "s3p1", "type": "file_contains", "file": "calculator.py", "pattern": r"def\s+divide"}],
}
PRIOR = ["me@mac lab % python3 calculator.py", "5", "me@mac lab % "]


def _ctx(tmp_path, terminal, before=None, **kw):
    (tmp_path / "calculator.py").write_text("def divide(a, b):\n    return a / b\n")
    return RunContext(workdir=str(tmp_path), screen={"Terminal": terminal},
                      terminal_at_start={"Terminal": before} if before else None, **kw)


def test_previous_steps_run_of_the_same_command_does_not_count(tmp_path):
    # s2 ran `python3 calculator.py`; s3 changed the file but hasn't run it yet
    gate = evaluate_gate(RUN_STEP, _ctx(tmp_path, PRIOR, before=PRIOR), precision_mode=True)
    assert not gate["passed"]
    assert gate["checks"][-1]["checkId"] == "s3-command" and gate["checks"][-1]["status"] == "pending"
    # without knowing the terminal at the step's start, the run on screen counts (the old behaviour)
    assert evaluate_gate(RUN_STEP, _ctx(tmp_path, PRIOR), precision_mode=True)["via"] == "precision"
    # this step's own run, after the start, does
    now = PRIOR[:-1] + ["me@mac lab % python3 calculator.py", "Result: 4", "me@mac lab % "]
    assert evaluate_gate(RUN_STEP, _ctx(tmp_path, now, before=PRIOR), precision_mode=True)["via"] == "precision"


def test_a_failed_run_is_not_the_steps_run(tmp_path):
    shown = ["me@mac lab % python3 calculator.py", "zsh: command not found: python3", "me@mac lab % "]
    assert not evaluate_gate(RUN_STEP, _ctx(tmp_path, shown), precision_mode=True)["passed"]


def test_no_terminal_or_no_commands_leaves_precision_alone(tmp_path):
    assert evaluate_gate(RUN_STEP, _ctx(tmp_path, []), precision_mode=True)["via"] == "precision"
    assert evaluate_gate(RUN_STEP, _ctx(tmp_path, ["some output"]), precision_mode=True)["via"] == "precision"


def test_push_of_another_branch_is_not_the_steps_push(tmp_path):
    step = {**RUN_STEP, "targets": [{"app": "Terminal", "match": "git push origin update-name"}]}
    shown = ["me@mac lab % git push origin main", "Everything up-to-date", "me@mac lab % "]
    assert not evaluate_gate(step, _ctx(tmp_path, shown), precision_mode=True)["passed"]


def test_since_step_start_finds_the_start_again():
    def bl(*cmds):
        return blocks.parse([f"me@mac lab % {c}" for c in cmds] + ["me@mac lab % "])
    ctx = RunContext(terminal_at_start={"Terminal": [f"me@mac lab % {c}" for c in ("git init", "git status")]})
    b = bl("git init", "git status", "git status")
    assert E._since_step_start(b, ctx, "Terminal") == 2              # the 2nd `git status` is new
    b = bl("git status", "git add .")                                 # `git init` scrolled off the top
    assert E._since_step_start(b, ctx, "Terminal") == 1
    assert E._since_step_start(bl("ls"), ctx, "Terminal") == 0         # cleared: all new


def test_precision_never_passes_code_the_file_lacks(tmp_path):
    step = {"id": "s1", "targets": [{"app": "Code", "file": "calculator.py", "match": "def add(a, b):"}],
            "checks": [{"id": "s1c1", "type": "screen_contains", "app": "Code", "label": "Adds a and b",
                        "pattern": r"return\s+a\s*\+\s*b"}],
            "precision_checks": [{"id": "s1p1", "type": "file_contains", "file": "calculator.py",
                                  "pattern": r"def\s+add\(a,\s*b\):"}]}
    (tmp_path / "calculator.py").write_text("def add(a, b):\n    return a - b\n")
    ctx = RunContext(workdir=str(tmp_path), screen={"Code": ["def add(a, b):", "return a - b"]})
    gate = evaluate_gate(step, ctx, precision_mode=True)
    assert not gate["passed"] and gate["checks"][-1]["checkId"] == "s1-file-code"
    # OCR misread the line, but the file has it: the files route still passes
    (tmp_path / "calculator.py").write_text("def add(a, b):\n    return a + b\n")
    ctx = RunContext(workdir=str(tmp_path), screen={"Code": ["def add(a, b):", "return a 十 b"]})
    assert evaluate_gate(step, ctx, precision_mode=True)["via"] == "precision"

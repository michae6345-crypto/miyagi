"""Notebook checks on a notebook a REAL Jupyter kernel executed (Dec 6, integrations): ipykernel 7 through nbclient,
with a print, an inline matplotlib figure, a tqdm progress bar, a last-expression value and a NameError. The fixture
is that kernel's own output, saved as is (fixtures/jupyter_executed.ipynb)."""
from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from server.checks.evaluator import RunContext, evaluate_step, is_output_check
from server.checks.notebook import read_notebook

FIX = Path(__file__).parent / "fixtures" / "jupyter_executed.ipynb"


@pytest.fixture
def wd(tmp_path):
    shutil.copy(FIX, tmp_path / "analysis.ipynb")
    return tmp_path


def _grade(wd, code: str, check: dict) -> dict:
    step = {"id": "s1", "index": 1, "title": "t", "file": "analysis.ipynb", "code": code, "kind": "run", "checks": [check]}
    return evaluate_step(step, RunContext(workdir=str(wd), segment_done=True))[0]


def printed(label: str, pattern: str) -> dict:
    return {"id": "c", "type": "screen_contains", "label": label, "app": "Code", "pattern": pattern}


def test_the_kernels_notebook_reads_cell_by_cell():
    nb = read_notebook(FIX)
    assert nb.executed and [c.count for c in nb.cells] == [1, 2, 3, 4, 5]
    assert nb.cells[0].outputs == ["Image shape: (1, 5)\n"]
    assert nb.cells[1].images == ["image/png"]  # the inline figure
    assert "accuracy: 0.93" in nb.cells[2].outputs[-1]  # after the progress bar's redraws
    assert nb.cells[4].errors and nb.cells[4].errors[0].startswith("NameError")


@pytest.mark.parametrize("code,check,want", [
    ("print('Image shape:', x.reshape(1, 5).shape)", printed("Image shape line printed", r"Image shape: \(1, 5\)"), "pass"),
    ("print('Image shape:', x.reshape(1, 5).shape)", printed("Image shape line printed", r"Image shape: \(\d+, \d+\)"), "pass"),
    ("print('Image shape:', x.reshape(1, 5).shape)", printed("Image shape line printed", r"Image shape: \(28, 28\)"), "pending"),  # never a pass; no screen here, so pending
    ("print('accuracy: 0.93')", printed("Accuracy printed", r"accuracy: 0\.9\d"), "pass"),
    ("plt.plot(x, x**2)\nplt.show()", printed("The plot is displayed", r"Figure"), "pass"),
    ("x = np.arange(5)", {"id": "c", "type": "file_contains", "label": "arange", "file": "analysis.ipynb",
                          "pattern": r"np\.arange\(5\)"}, "pass"),
    ("undefined_name + 1  # noqa: F821 (the NameError is the point)", {"id": "c", "type": "screen_absent", "label": "No error", "app": "Code", "pattern": "NameError"}, "fail"),
    ("print('accuracy: 0.93')", {"id": "c", "type": "metric_threshold", "label": "acc", "metric": "accuracy",
                                 "metric_pattern": r"accuracy: (?P<value>[0-9.]+)", "op": ">=", "value": 0.9}, "pass"),
])
def test_checks_grade_the_kernels_output(wd, code, check, want):
    r = _grade(wd, code, check)
    assert r["status"] == want, r


def test_a_printed_tuple_is_output_and_a_call_is_code():
    out = lambda p: is_output_check(printed("Shape printed", p))  # noqa: E731
    assert out(r"Image shape: \(1, 5\)") and out(r"\(\d+, \d+\)") and out(r"shape \(133,\s*13\)")
    assert not out(r"model\.predict\(") and not out(r"load_data\(\)") and not out(r"range\(20000\)") and not out(r"f\(1\)")
    assert not out(r"\(\s*[\"']W1[\"']\s*,\s*W1\s*\)")  # a tuple of names in code (the curated nn lesson)

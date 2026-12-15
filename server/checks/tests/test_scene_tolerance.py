"""Dec 14: "about 2.8" in a scene check (~2.8). A learner who drags the donut to 2.7634 passes; one who stops at 2.2 does not."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from server.checks import evaluator, model_files, scene_refresh
from server.checks.evaluator import RunContext

SCENES = Path(__file__).resolve().parents[2] / "workspace" / "tests" / "fixtures" / "blender_donut_scenes"
PATTERN = r'"dimensions":\s*\[\s*~2.8,\s*~2.8,\s*~0.8\s*\]'


@pytest.fixture(autouse=True)
def _refresh_off():
    scene_refresh.enable(False)
    yield
    scene_refresh.enable(False)


def run(tmp_path: Path, dims: list[float], pattern: str = PATTERN, **extra) -> str:
    doc = json.loads((SCENES / "s2.scene.json").read_text(encoding="utf-8"))
    for o in doc["objects"]:
        if o.get("dimensions") == [2.8, 2.8, 0.8]:
            o["dimensions"] = dims
    (tmp_path / "donut.scene.json").write_text(json.dumps(doc, indent=1) + "\n", encoding="utf-8")
    st = {"id": "s", "title": "t", "checks": [{"id": "c", "type": "file_contains", "label": "Fatter donut",
                                               "file": "donut.scene.json", "pattern": pattern, **extra}]}
    return evaluator.evaluate_gate(st, RunContext(workdir=str(tmp_path)))["checks"][0]["status"]


def test_exact_and_dragged_values_pass(tmp_path):
    assert run(tmp_path, [2.8, 2.8, 0.8]) == "pass"
    assert run(tmp_path, [2.7634, 2.8512, 0.8104]) == "pass"
    assert run(tmp_path, [2.66, 2.94, 0.76]) == "pass"  # the edges of 5 %


def test_far_values_fail(tmp_path):
    assert run(tmp_path, [2.2, 2.8, 0.8]) == "fail"
    assert run(tmp_path, [2.8, 2.8, 0.5]) == "fail"
    assert run(tmp_path, [2.5, 2.5, 0.5]) == "fail"


def test_tol_option_widens_or_narrows(tmp_path):
    assert run(tmp_path, [2.5, 2.8, 0.8], tol=0.15) == "pass"
    assert run(tmp_path, [2.7634, 2.8, 0.8], tol=0.001) == "fail"


def test_near_zero_has_an_absolute_floor():
    assert model_files.close_enough(0.015, 0.0)
    assert not model_files.close_enough(0.2, 0.0)
    assert model_files.close_enough(-4.4, -4.5)


def test_pattern_without_tilde_is_exact(tmp_path):
    exact = PATTERN.replace("~", "")
    assert run(tmp_path, [2.8, 2.8, 0.8], exact) == "pass"
    assert run(tmp_path, [2.7634, 2.8, 0.8], exact) == "fail"


def test_approx_pattern_api():
    rx = model_files.ApproxPattern(r'"x":\s*~10', re.compile)
    assert rx.search('"x": 10.4') and rx.search('"x": 9.6')
    assert not rx.search('"x": 12')
    assert rx.search('"x": 12\n"x": 10.1').group(1) == "10.1"  # a later near value still counts
    assert rx.match('"x": 10.2') and not rx.match('"x": 11')
    assert not model_files.is_approx(r'"x":\s*10') and model_files.is_approx(r'~-0.5')

"""The find-the-button eval (evals/vision_point/run.py) stays wired: its cases load, every true box sits on its
screen, and an oracle model scores every case (no key, no network). The live numbers come from `--live`."""
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from evals.vision_point import run as E
from server.screen.types import Rect


def test_cases_load_with_boxes_on_screen():
    cases = E.load_cases()
    assert len(cases) >= 45
    assert {c.app.split(" ")[0] for c in cases} >= {"Blender", "LibreOffice", "VS"}
    for c in cases:
        if c.truth is None:
            assert c.kind == "absent"
            continue
        assert c.obs.screen.contains_point(c.truth.cx, c.truth.cy), c.id
        assert c.truth.w > 4 and c.truth.h > 4, c.id


def test_judge():
    t = Rect(100, 100, 20, 20)
    assert E.judge(Rect(105, 105, 10, 10), 0.9, t, 0.7) == "hit"
    assert E.judge(Rect(105, 105, 10, 10), 0.5, t, 0.7) == "none"
    assert E.judge(Rect(300, 300, 10, 10), 0.9, t, 0.7) == "wrong"
    assert E.judge(Rect(300, 300, 10, 10), 0.9, None, 0.7) == "wrong"     # a box on an absent case
    assert E.judge(None, 0.0, None, 0.7) == "none"


def test_oracle_scores_every_case(monkeypatch):
    monkeypatch.setenv("MIYAGI_VISION_MAX_CALLS_PER_MIN", "1000")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    cases = E.load_cases()
    rows = asyncio.run(E.run_cases(cases, E._Oracle(), 1, None))
    res = [E.judge(E._rect(r["rect"]) if r["rect"] else None, r["conf"], E._rect(r["truth"]) if r["truth"] else None,
                   0.7) for r in rows]
    assert res.count("wrong") == 0
    assert res.count("hit") == sum(c.truth is not None for c in cases)
    assert "floor 0.7" in E.table(rows)

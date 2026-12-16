"""Prerequisites: the parser drops junk, the offline fallback reads imports / tools, "I know this" is kept per learner
and filtered, the card carries the list. No model, no network."""

from __future__ import annotations

import pytest

from server.preflight import core, prereqs


@pytest.fixture(autouse=True)
def state(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path))


def test_parse_drops_junk_and_clamps():
    raw = [
        {"id": "pandas-basics", "title": "Pandas for cleaning data", "why": "You load and clean tables."},
        "junk", None, 7, {"title": ""}, {"id": "x", "title": "<script>"},
        {"id": "pandas-basics", "title": "Duplicate id", "why": "x"},
        {"id": "Bad Id!", "title": "NumPy arrays and shapes in depth today", "why": "one two three four five six seven eight nine ten eleven twelve thirteen"},
        {"title": "See http://evil.example"},
        {"id": "a1", "title": "A"}, {"id": "a2", "title": "B"}, {"id": "a3", "title": "C"}, {"id": "a4", "title": "D"},
    ]
    out = prereqs.parse(raw)
    assert [i["id"] for i in out] == ["pandas-basics", "numpy-arrays-and-shapes-in", "a1", "a2", "a3"]  # <= 5, slug from a bad id
    assert out[1]["title"] == "NumPy arrays and shapes in" and len(out[1]["why"].split()) == 12
    assert all(i["status"] == "unknown" for i in out)
    assert prereqs.parse("not a list") == [] and prereqs.parse(None) == []


def test_fallback_from_imports_and_tools():
    text = "We start with import pandas as pd and import numpy as np, then pip install tensorflow"
    out = prereqs.fallback(["VS Code"], text)
    assert [i["id"] for i in out] == ["python-basics", "vscode-basics", "pandas-basics", "numpy-basics", "tensorflow-basics"]
    assert prereqs.fallback(["pandas"]) [0]["id"] == "python-basics"  # a Python library brings Python along
    assert prereqs.fallback(["Zapier"], "no code") == []  # nothing detected: no invented list
    assert prereqs.fallback(["git"]) == []  # a single item is not worth a card


def test_pick_prefers_claude_then_falls_back():
    good = [{"id": "a", "title": "A"}, {"id": "b", "title": "B"}]
    assert [i["id"] for i in prereqs.pick(good, ["pandas"])] == ["a", "b"]
    assert prereqs.pick([{"id": "a", "title": "A"}], ["pandas"])[0]["id"] == "python-basics"
    assert prereqs.pick(None, ["numpy", "pandas"])  # Claude late / old cached read


def test_known_items_are_remembered_and_filtered(tmp_path):
    items = prereqs.fallback(["pandas", "numpy"])
    assert prereqs.unknown(items) == items
    assert prereqs.mark_known("numpy-basics") and not prereqs.mark_known("../etc")
    assert prereqs.known_ids() == {"numpy-basics"}
    assert [i["id"] for i in prereqs.unknown(items)] == ["python-basics", "pandas-basics"]
    assert (tmp_path / "prereqs.json").is_file()  # a new process reads the same file


def test_unreadable_state_reads_as_nothing_known(tmp_path):
    (tmp_path / "prereqs.json").write_text("{nope", encoding="utf-8")
    assert prereqs.known_ids() == set()


def test_warmup_goal_is_a_short_typed_goal():
    assert prereqs.warmup_goal({"id": "pandas-basics", "title": "Pandas for cleaning data"}) == \
        "Pandas for cleaning data, basics, 10 minutes"


def _res(**kw):
    return {"url": "u", "title": "Clean data", "buildPlan": {"strategy": "whole", "estSecondsToFirstSteps": 40,
            "firstChapter": None}, "style": "coding", "libraries": ["pandas", "numpy"], "chapters": [], **kw}


def test_card_carries_unticked_prerequisites_only():
    res = _res()
    res["_prereqs"] = None
    core._set_prereqs(res)
    assert [i["id"] for i in core.preflight_card(res)["preflight"]["prerequisites"]] == \
        ["python-basics", "pandas-basics", "numpy-basics"]
    prereqs.mark_known("pandas-basics")  # ticked after the preflight finished (a memoised result)
    assert [i["id"] for i in core.preflight_card(res)["preflight"]["prerequisites"]] == ["python-basics", "numpy-basics"]
    res2 = _res()
    core._set_prereqs(res2)  # a later lesson: never asked again
    assert "pandas-basics" not in [i["id"] for i in res2["prerequisites"]]


def test_conceptual_video_and_nothing_to_ask_have_no_field():
    res = _res(style="conceptual")
    core._set_prereqs(res)
    assert "prerequisites" not in core.preflight_card(res)["preflight"]
    res = _res(libraries=[])
    core._set_prereqs(res)
    assert "prerequisites" not in core.preflight_card(res)["preflight"]

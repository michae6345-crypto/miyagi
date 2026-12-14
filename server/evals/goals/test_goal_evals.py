"""Complex typed goals through the real plan check and text-lesson build, with the model faked (MIC-162)."""

import asyncio
import json
from pathlib import Path

import pytest

from server.lesson import builder, claude, textlesson
from server.lesson.schema import schema_errors

CASES = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))


def _plan(reply: dict) -> dict:
    return {"title": reply["title"], "overview": reply["overview"], "libraries": [{"name": "python", "version": "3.12"}],
            "parts": reply["parts"], "primer": [], "build": {"summary": "", "outcome": ""}, "flow": [], "prerequisites": [],
            "learnFirst": [], "steps": [{"title": t, "instructions": f"Add {t.lower()} to {f}.", "file": f, "what": t, "why": "A piece.",
                                         "concepts": [], "estMinutes": 4, "adds": []} for t, f in reply["steps"]]}


@pytest.fixture
def fake(monkeypatch, tmp_path):
    monkeypatch.setattr(builder, "CACHE_DIR", tmp_path / "cache")
    cur: dict = {}
    calls: list[str] = []

    async def gen(system, prompt, schema, *, role=None, check=None, escalate=True, **kw):
        """Like claude._generate_json: a reply the check refuses is retried on the escalation model, then raises."""
        if schema is textlesson.PLAN_SCHEMA:
            out = _plan(cur["reply"])
            for attempt in range(2 if escalate else 1):
                calls.append("plan")
                if check is None or not (p := check(out)):
                    return json.loads(json.dumps(out))
            raise RuntimeError(f"plan failed: {p}")
        title = prompt.split("Write step ", 1)[1].split('"', 2)[1]
        f = next((t[1] for t in cur["reply"]["steps"] if t[0] == title), "app.py")
        name = "".join(c for c in title.title() if c.isalnum())
        out = {"file": f, "code": f"def {name[:1].lower() + name[1:]}():\n    return 1\n", "hints": ["Go slowly"],
               "checks": [{"type": "screen_contains", "label": "defined", "app": "Code", "pattern": "def "}],
               "targets": [{"file": f, "match": "def ", "caption": "type it here"}]}
        assert check is None or check(out) is None
        return out

    async def research(goal):
        return {"notes": "", "sources": []}

    monkeypatch.setattr(claude, "_generate_json", gen)
    monkeypatch.setattr(textlesson, "research", research)
    cur["calls"] = calls
    return cur


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_goal_builds_a_workable_lesson(fake, tmp_path, case):
    fake["reply"] = case["reply"]
    g = asyncio.run(textlesson.build_text_lesson(case["goal"], str(tmp_path / "work"), cache=False))
    ex, lesson = case["expect"], g["lesson"]
    assert schema_errors(g) == []
    assert lesson["complete"] is True and len(g["steps"]) == ex["steps"]  # a plan over 8 steps is part 1, not a failure
    assert lesson["outline"]["count"] == ex["steps"]
    assert len(lesson.get("goalParts") or []) >= ex["parts_min"]
    scope = ex["scope"]
    assert (lesson["overview"].startswith(scope) if scope else "This lesson is part 1" not in lesson["overview"])
    assert len(lesson["overview"].split()) <= 60
    assert "plan" in fake["calls"] and len(fake["calls"]) == 1  # no escalation retry for a big plan

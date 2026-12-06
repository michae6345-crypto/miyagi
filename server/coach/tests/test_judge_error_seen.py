"""An error Claude sees on screen beats a `screen_absent` check that passed only because its app was hidden
(SQL lessons: "no ERROR in Terminal" while SQLTools shows the error inside VS Code)."""
import asyncio

from server.coach import judge

STEP = {"id": "s10", "title": "Build the project queries", "instructions": "Write the CTE query in query_1.sql.",
        "checks": [{"id": "c1", "type": "screen_contains", "app": "Code", "label": "CTE written", "pattern": "WITH\s+t"},
                   {"id": "c2", "type": "screen_absent", "app": "Terminal", "label": "No SQL errors", "pattern": "ERROR"}]}
STATUS = [{"checkId": "c1", "status": "fail"}, {"checkId": "c2", "status": "pass"}]


def verdicts(c2_verdict="not_done", conf=0.9, evidence='error: syntax error at or near "SELEC"'):
    return {"checks": [{"check_id": "c1", "verdict": "done", "confidence": 0.95, "evidence": "WITH t AS (", "reason": ""},
                       {"check_id": "c2", "verdict": c2_verdict, "confidence": conf, "evidence": evidence,
                        "reason": "SQLTools shows a syntax error"}],
            "summary": "query written, but it errors", "missing": "Fix SELEC to SELECT and run it again", "on_step_id": ""}


def decide(data):
    status = {r["checkId"]: r for r in STATUS}
    return judge.StepJudge()._decide(STEP, STEP["checks"], status, [STEP], data)


def test_error_seen_blocks_done_and_says_not_yet():
    out = decide(verdicts())
    assert out["done"] is False
    assert out["card"]["title"] == "Not yet" and "c2" in out["card"]["checkIds"]


def test_no_error_seen_still_looks_done():
    out = decide(verdicts(c2_verdict="done", evidence="no errors"))
    assert out["done"] is True and out["card"]["title"] == "Looks done?"


def test_a_weak_or_unevidenced_error_does_not_block():
    assert decide(verdicts(conf=0.5))["done"] is True
    assert decide(verdicts(evidence=""))["done"] is True


def test_check_button_path(monkeypatch):
    data = verdicts()

    async def fake_ask(step, check_results, *a, **k):
        status = {r["checkId"]: r for r in (check_results or [])}
        return data, None, step["checks"], status, [step]

    monkeypatch.setattr(judge, "_ask", fake_ask)
    monkeypatch.setattr(judge.llm, "offline_mode", lambda: False)
    monkeypatch.setattr(judge, "_meta", lambda res: {})
    j = asyncio.run(judge.judge_step(STEP, None, {}, check_results=STATUS))
    assert j["done"] is False and "SELEC" in j["missing"]

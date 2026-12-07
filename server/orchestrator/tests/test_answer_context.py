"""Answers lane (Dec 6): an answer sees the code around the learner's cursor, the last command and its output, the
checks not passing and the last questions. Offline: the companion and every model call are fakes."""

from __future__ import annotations

import asyncio
import importlib
import time
from types import SimpleNamespace

import pytest

from server.coach import common
from server.coach.case_convection import LESSON, STEP
from server.orchestrator import answer_context as ac
from server.orchestrator import curated, stage
from server.orchestrator.tests.test_session import Rig

bon = importlib.import_module("server.coach.bon_ask")
explain_mod = importlib.import_module("server.coach.explain")

LONG = "\n".join(f"line_{i} = {i}" for i in range(1, 301))  # a 300-line nn.py


def fake_session(tmp_path, results=None):
    s = SimpleNamespace(workdir=str(tmp_path), last_results=results or [])
    s._coach_excerpt = lambda step, limit=6000: (LONG[:limit], "nn.py")
    return s


def companion(monkeypatch, state, delay=0.0):
    from server.workspace import vscode_ext as vx

    def fake_state(folder=None, file=None):
        if delay:
            time.sleep(delay)
        return state

    monkeypatch.setattr(vx, "state", fake_state)


# ---------------------------------------------------------------------------------------------- the window

def test_a_short_file_is_whole_a_long_one_is_cut_around_the_cursor():
    assert ac.window("a\nb\nc", 2) == ("a\nb\nc", 1)
    text, start = ac.window(LONG, 200)
    assert start == 160 and text.splitlines()[0] == "line_160 = 160" and len(text.splitlines()) == ac.WINDOW_LINES
    assert ac.window(LONG, None)[1] == 1  # no place known: the top
    assert ac.window(LONG, 299)[1] == 201  # near the end: the last WINDOW_LINES lines


def test_history_keeps_the_last_three_and_forgets_with_the_lesson():
    s = SimpleNamespace()
    for i in range(5):
        ac.remember(s, f"q{i}", f"a{i}")
    ac.remember(s, "ignored", "")  # an empty answer is not kept
    assert [h["q"] for h in ac.history(s)] == ["q2", "q3", "q4"]
    ac.remember(s, None, "the step explained")
    assert ac.history(s)[-1]["q"] == "Explain this step."
    ac.forget(s)
    assert ac.history(s) == []


# ---------------------------------------------------------------------------------------------- gather

def test_gather_reads_the_cursor_the_last_run_and_the_failing_checks(tmp_path, monkeypatch):
    companion(monkeypatch, {"file": str(tmp_path / "nn.py"), "cursor": {"line": 200, "column": 4},
                            "lastCommand": {"commandLine": "python nn.py", "exitCode": 1,
                                            "outputTail": [f"out {i}" for i in range(30)] + ["ValueError: bad"]}})
    s = fake_session(tmp_path, [{"checkId": "c1", "label": "loss falls", "status": "fail", "detail": "flat at 0.25"},
                                {"checkId": "c2", "label": "runs", "status": "pass"}])
    ac.remember(s, "what is lr?", "The step size.")
    out = asyncio.run(ac.gather(s, {"id": "s1"}, {"code": LONG[:6000], "file": "nn.py"}))
    assert out["focus_line"] == 200 and out["code_start"] == 160 and "line_200 = 200" in out["code"]
    assert out["run"]["command"] == "python nn.py" and out["run"]["exit"] == 1
    assert out["run"]["tail"][-1] == "ValueError: bad" and len(out["run"]["tail"]) == ac.RUN_LINES
    assert out["failing"] == [{"label": "loss falls", "checkId": "c1", "status": "fail", "detail": "flat at 0.25"}]
    assert out["history"] == [{"q": "what is lr?", "a": "The step size.", "stepId": None}]


def test_a_slow_or_missing_companion_never_holds_the_answer(tmp_path, monkeypatch):
    companion(monkeypatch, {"cursor": {"line": 200}}, delay=2.0)
    s = fake_session(tmp_path)

    async def go():  # timed inside the loop: asyncio.run's own shutdown waits for the stuck thread
        t0 = time.monotonic()
        res = await ac.gather(s, {"id": "s1"}, {"code": "x", "file": "nn.py"})
        return res, time.monotonic() - t0

    out, took = asyncio.run(go())
    assert took < 1.5
    assert "run" not in out and "focus_line" not in out and out["code_start"] == 1  # the top of the file


def test_the_cursor_in_another_file_is_not_the_place(tmp_path, monkeypatch):
    companion(monkeypatch, {"file": str(tmp_path / "other.py"), "cursor": {"line": 200}})
    out = asyncio.run(ac.gather(fake_session(tmp_path), {"id": "s1"}, {"code": "x", "file": "nn.py"}))
    assert "focus_line" not in out


def test_no_step_means_history_only(tmp_path, monkeypatch):
    companion(monkeypatch, {"cursor": {"line": 3}})
    s = fake_session(tmp_path)
    assert asyncio.run(ac.gather(s, None, {})) == {}
    ac.remember(s, "q", "a")
    assert list(asyncio.run(ac.gather(s, None, {}))) == ["history"]


# ---------------------------------------------------------------------------------------------- the prompts

CTX = {"code": "\n".join(f"line_{i} = {i}" for i in range(160, 260)), "code_start": 160, "focus_line": 200,
       "file": "nn.py", "run": {"command": "python nn.py", "exit": 1, "tail": ["ValueError: bad"]},
       "failing": [{"label": "loss falls", "status": "fail", "detail": "flat at 0.25"}],
       "history": [{"q": "what is lr?", "a": "The step size."}]}


def test_the_evidence_reaches_the_bon_prompt():
    p = bon.prompt(STEP, "why does it crash?", None, CTX, None, "plain")
    assert "LEARNER CODE (nn.py; lines 160-259; their cursor is on line 200)" in p
    assert " 200| line_200 = 200" in p and "   1| " not in p  # real line numbers
    assert "LAST COMMAND THEY RAN (exit code 1)" in p and "ValueError: bad" in p
    assert "CHECKS NOT PASSING YET" in p and "flat at 0.25" in p
    assert "EARLIER IN THIS CONVERSATION" in p and "Q: what is lr?" in p
    assert "Never quote line numbers" not in bon.BON_SYSTEM and "THEIR work" in bon.BON_SYSTEM


@pytest.fixture
def seen(monkeypatch):
    from server.coach import llm

    calls: list[dict] = []

    async def call(**kw):
        calls.append(kw)
        return llm.CallResult(data={"title": "t", "body": "b", "explanation_index": -1, "citation_id": "none",
                                    "caption": ""}, model=kw["model"])

    monkeypatch.setattr(llm, "structured_call", call)
    common.set_lesson(LESSON)
    yield calls
    common.set_lesson(None)


def test_a_video_lesson_answer_no_longer_runs_under_the_diagnose_prompt(seen):
    asyncio.run(explain_mod.explain(STEP, "what is this line?", dict(CTX)))
    system = "".join(b["text"] for b in seen[0]["system"])
    user = seen[0]["user_content"][0]["text"]
    assert "the video is paused because" not in system and "THEIR work" in system
    assert "their cursor is on line 200" in user and " 200| line_200 = 200" in user
    assert "LAST COMMAND THEY RAN" in user and "EARLIER IN THIS CONVERSATION" in user


# ---------------------------------------------------------------------------------------------- a follow-up

@pytest.fixture
def rig(tmp_path, monkeypatch):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.delenv("DEMO", raising=False)
    monkeypatch.delenv("MIYAGI_STAGE", raising=False)
    for name in ("GRADE_S", "ROW_S", "RUN_S", "STUCK_S"):
        monkeypatch.setattr(stage, name, 0.0)
    return Rig(tmp_path)


def test_a_follow_up_question_sees_the_last_answer(rig):
    async def go():
        await rig.s.learn("build a neural network", mode="lesson")
        for _ in range(4):
            await rig.settle()
        assert curated.active(rig.s)
        ctxs: list[dict] = []

        async def explain(step, question, ctx):
            ctxs.append(ctx)
            return {"kind": "answer", "title": "About tanh", "body": f"Answer to {question}"}

        rig.s.m.explain = explain
        await rig.s.action("ask", "what is tanh?")
        await rig.s.action("ask", "why there?")
        assert "history" not in ctxs[0]
        assert ctxs[1]["history"][-1]["q"] == "what is tanh?" and ctxs[1]["history"][-1]["a"] == "Answer to what is tanh?"
        await rig.s.end_lesson()
        assert ac.history(rig.s) == []
    asyncio.run(go())

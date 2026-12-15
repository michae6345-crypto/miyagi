"""Answers lane (Dec 6): which model answers, thinking off on every answer path, the keyword glossary, and an Explain
that never waits seconds for its box. Offline: every model call is a fake."""

from __future__ import annotations

import asyncio
import importlib
from types import SimpleNamespace

import pytest

from server.coach import common, glossary, llm, route
from server.coach.case_convection import LESSON, STEP

# server.coach exports functions named like these modules (coach.explain is the function): load the modules themselves
bon_ask = importlib.import_module("server.coach.bon_ask")
explain_mod = importlib.import_module("server.coach.explain")
selection = importlib.import_module("server.coach.selection")


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def _lesson():
    common.set_lesson(LESSON)
    yield
    common.set_lesson(None)


@pytest.fixture
def calls(monkeypatch):
    """Every structured call's kwargs; answers with a body for any schema."""
    seen: list[dict] = []

    async def call(**kw):
        seen.append(kw)
        return llm.CallResult(data={"title": "Divides by 255", "body": "It scales pixels to 0..1.",
                                    "explanation_index": -1, "citation_id": "none", "caption": ""},
                              model=kw["model"], usage={}, latency_s=0.1)

    monkeypatch.setattr(llm, "structured_call", call)
    return seen


# ---------------------------------------------------------------------------------------------- the rule

@pytest.mark.parametrize("q, deep", [
    ("what is this?", False), ("what does append do", False), ("", False), (None, False),
    ("why?", True), ("how do I fix this error", True), ("my code doesn't work", True),
    ("Traceback says KeyError", True), ("what is the difference between a list and a tuple", True),
    ("what does this line with the two brackets and the colon actually mean here", True),  # long: a real question
])
def test_hard_questions_go_deep(q, deep):
    assert route.hard(q) is deep
    assert route.ask(q) == ("ask_deep" if deep else "ask")


def test_styles_override_the_question():
    assert route.ask("what is this", "more", base="bon_ask") == "bon_ask_deep"
    assert route.ask("why does it crash", "simpler", base="bon_ask") == "bon_ask"


def test_a_short_highlight_is_haiku_a_long_one_sonnet():
    assert route.selection("x / 255") == "explain_selection_short"
    assert route.selection("\n".join(f"y{i} = x{i}" for i in range(5))) == "explain_selection"
    assert route.selection("x" * 200) == "explain_selection"
    assert route.selection("\n".join(f"y{i} = x{i}" for i in range(5)), "simpler") == "explain_selection_short"
    assert route.selection("x / 255", "more") == "explain_selection"


def test_new_purposes_are_in_the_table_and_never_opus(monkeypatch):
    for k in ("COACH_MODEL_EXPLAIN_DEEP", "COACH_MODEL_BON_ASK_DEEP", "COACH_MODEL_EXPLAIN_SELECTION_SHORT",
              "MIYAGI_ALLOW_OPUS"):
        monkeypatch.delenv(k, raising=False)
    assert llm.model_for("explain_deep") == llm.SONNET
    assert llm.model_for("bon_ask_deep") == llm.SONNET
    assert llm.model_for("explain_selection_short") == llm.HAIKU
    monkeypatch.setenv("COACH_MODEL_EXPLAIN_DEEP", "claude-opus-5-5")
    assert "opus" not in llm.model_for("explain_deep")


# ---------------------------------------------------------------------------------------------- thinking off

def test_thinking_off_is_sonnet_safe():
    assert llm.thinking_off(llm.SONNET) == {"type": "between_tools"}  # Sonnet 5.5's "disabled" is a 400
    assert llm.thinking_off(llm.HAIKU) == {"type": "disabled"}


def test_a_disabled_request_on_sonnet_goes_out_as_between_tools():
    client = SimpleNamespace(messages="plain", beta=SimpleNamespace(messages="beta"))
    sys = [{"type": "text", "text": "s"}]
    _, kw = llm._request(client, llm.SONNET, sys, "q", {"type": "object"}, "low", 100, {"type": "disabled"})
    assert kw["thinking"] == {"type": "between_tools"}
    _, kw = llm._request(client, llm.HAIKU, sys, "q", {"type": "object"}, "low", 100, {"type": "disabled"})
    assert kw["thinking"] == {"type": "disabled"}
    _, kw = llm._request(client, llm.HAIKU, sys, "q", {"type": "object"}, "low", 100, None)
    assert kw["thinking"] == {"type": "adaptive"}  # a call that asks for nothing keeps the default


def test_bon_answers_with_thinking_off(calls):
    run(bon_ask.ask_bon(STEP, "what is a tensor"))
    run(bon_ask.ask_bon(STEP, "why does my loss stay flat"))
    assert [(c["purpose"], c["model"], c["thinking"]) for c in calls] == [
        ("bon_ask", llm.HAIKU, {"type": "disabled"}),
        ("bon_ask_deep", llm.SONNET, {"type": "between_tools"}),
    ]


def test_highlight_answers_route_and_turn_thinking_off(calls):
    run(selection.explain_selection(STEP, {"text": "x / 255", "title": "About `x / 255`", "source": "vscode"}))
    long = "\n".join(f"y{i} = x{i} * 2" for i in range(6))
    run(selection.explain_selection(STEP, {"text": long, "title": "About `y0`", "source": "vscode"}))
    assert [(c["purpose"], c["model"], c["thinking"]) for c in calls] == [
        ("explain_selection_short", llm.HAIKU, {"type": "disabled"}),
        ("explain_selection", llm.SONNET, {"type": "between_tools"}),
    ]


def test_a_hard_typed_question_goes_to_sonnet(calls):
    run(explain_mod.explain(STEP, "why does the loss stay flat?", {}))
    run(explain_mod.explain(STEP, None, {}))  # the Explain button: Haiku
    assert [(c["purpose"], c["model"]) for c in calls] == [("explain_deep", llm.SONNET), ("explain", llm.HAIKU)]
    assert calls[0]["thinking"] == {"type": "disabled"}  # _request turns it into between_tools for Sonnet


# ---------------------------------------------------------------------------------------------- glossary

def test_one_keyword_is_answered_without_a_model(calls):
    card = run(selection.explain_selection(STEP, {"text": "def", "title": "About `def`", "source": "vscode",
                                                   "languageId": "python"}))
    assert calls == [] and card["_meta"]["source"] == "glossary"
    assert card["body"].startswith("def starts a function definition") and card["title"] == "About `def`"


def test_glossary_knows_the_language_and_only_one_word():
    assert glossary.lookup("self", "python").startswith("self is the object")
    assert glossary.lookup("this", "typescript").startswith("this is the object")
    assert glossary.lookup("this", "python") is None
    assert glossary.lookup("self", "javascript") is None
    assert glossary.lookup("return x", "python") is None
    assert glossary.lookup("numpy", "python") is None
    assert glossary.lookup("def", "rust") is None  # a language with no table: the model explains it
    assert glossary.lookup("  return  ", None)  # no languageId (the drawer): Python


def test_simpler_on_a_keyword_still_asks_the_model(calls):
    run(selection.explain_selection(STEP, {"text": "def", "title": "About `def`", "source": "vscode", "style": "simpler"}))
    assert len(calls) == 1


# ---------------------------------------------------------------------------------------------- no wait on the box

def test_explain_does_not_wait_for_a_slow_box(calls, monkeypatch):
    shown: list = []

    async def slow_point(step, screen, about=None, last=None, label=None):
        await asyncio.sleep(1.5)
        return {"targets": [{"x": 1, "y": 2, "w": 3, "h": 4}], "where": "", "via": "haiku"}

    monkeypatch.setattr(explain_mod, "point", slow_point)

    async def go():
        t0 = asyncio.get_running_loop().time()
        card = await explain_mod.explain(STEP, None, {"screen": object(), "on_targets": shown.append})
        took = asyncio.get_running_loop().time() - t0
        await asyncio.sleep(1.7)  # the box still shows when it is found
        return card, took

    card, took = run(go())
    assert took < 1.0 and "targets" not in card and card["_meta"]["point_via"] == "late"
    assert shown == [[{"x": 1, "y": 2, "w": 3, "h": 4}]]


def test_explain_keeps_a_quick_box_on_the_card(calls, monkeypatch):
    async def quick_point(step, screen, about=None, last=None, label=None):
        return {"targets": [{"x": 1, "y": 2, "w": 3, "h": 4}], "where": "", "via": "exact"}

    monkeypatch.setattr(explain_mod, "point", quick_point)
    card = run(explain_mod.explain(STEP, None, {"screen": object()}))
    assert card["targets"] == [{"x": 1, "y": 2, "w": 3, "h": 4}] and card["_meta"]["point_via"] == "exact"

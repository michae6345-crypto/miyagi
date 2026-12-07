"""Talk to bon (bon_ask.py): offline, no model call (the coach is a fake)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from server.coach import bon_ask as coach_bon
from server.coach import llm
from server.orchestrator import bon_ask as ba
from server.orchestrator import selection_watch as sw
from shared.contracts import events

STEP = {"id": "s2", "title": "Normalize the pixels", "instructions": "Divide x_train by 255.", "why": "Small inputs train faster."}


class Modules:
    def __init__(self, body="It scales every pixel to 0..1. Small inputs train faster. That is all.", fail=False, delay=0.0):
        self.body, self.fail, self.delay = body, fail, delay
        self.calls: list[dict] = []

    async def ask_bon(self, step, question, selection, context, style="plain"):
        self.calls.append({"step": step, "question": question, "selection": selection, "context": context, "style": style})
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise RuntimeError("Claude unreachable")
        return {"title": "Scaling the pixels", "body": self.body}


def session(step=None, code="x_train = x_train / 255\n", **m):
    recorded: list[tuple[str, dict]] = []
    s = SimpleNamespace(step=step, graph={"lesson": {"title": "MNIST"}}, m=Modules(**m), recorded=recorded)
    s._record = lambda kind, payload, st=None: recorded.append((kind, payload))
    s._coach_excerpt = lambda st: (code, "train.py")
    s._memory_kw = lambda st, purpose, files=None: {}
    return s


def replies():
    out: list[tuple[str, dict]] = []

    async def reply(t, p):
        out.append((t, p))

    return out, reply


def run(coro):
    return asyncio.run(coro)


def test_a_question_in_a_lesson_is_pending_then_answered_with_the_step_and_its_code():
    s = session(STEP)
    b = ba.BonAsk(s)
    out, reply = replies()
    run(b.ask("ws", "bon-1", "  bon, what does this part mean?\n", None, "plain", "voice", reply))
    assert [t for t, _ in out] == ["bon.answer", "bon.answer"]
    pending, done = out[0][1], out[1][1]
    assert pending == {"askId": "bon-1", "pending": True, "question": "bon, what does this part mean?", "style": "plain",
                       "stepId": "s2", "stepTitle": "Normalize the pixels"}
    assert done["title"] == "Scaling the pixels"
    assert done["lines"] == ["It scales every pixel to 0..1.", "Small inputs train faster.", "That is all."]
    assert done["stepId"] == "s2" and "error" not in done and "pending" not in done
    call = s.m.calls[0]
    assert call["step"] is STEP and call["selection"] is None and call["style"] == "plain"
    assert call["context"]["code"].startswith("x_train") and call["context"]["file"] == "train.py"
    assert s.recorded == [("question", {"kind": "ask", "via": "bon", "source": "voice", "style": "plain", "selection": False,
                                        "text": "bon, what does this part mean?"})]
    for _, p in out:  # every reply fits the contract
        events.ENGINE_EVENTS["bon.answer"].model_validate(p)


def test_no_lesson_still_answers_without_step_or_code():
    s = session(None)
    b = ba.BonAsk(s)
    out, reply = replies()
    run(b.ask("ws", "bon-2", "what is a tensor", None, "plain", None, reply))
    assert "stepId" not in out[0][1] and out[-1][1]["lines"]
    assert s.m.calls[0]["step"] is None and "code" not in s.m.calls[0]["context"]
    assert s.recorded[0][1]["source"] == "voice"  # spoken unless the app says typed


def test_empty_words_answer_empty_with_no_model_call():
    s = session(STEP)
    out, reply = replies()
    run(ba.BonAsk(s).ask("ws", "bon-3", " \n\t ", None, "plain", "voice", reply))
    assert out == [("bon.answer", {"askId": "bon-3", "error": "empty"})]
    assert s.m.calls == [] and s.recorded == []


def test_a_long_question_is_cut_at_the_contract_limit():
    q = ("why " * 300).strip()
    assert len(ba.clean_question(q)) <= events.BON_ASK_MAX_CHARS
    assert ba.clean_question("a\u0000b\nc") == "a b c"
    assert ba.MAX_CHARS == events.BON_ASK_MAX_CHARS and ba.PER_HOUR == events.BON_ASKS_PER_HOUR


def test_a_held_selection_is_used_only_for_the_connection_that_watches():
    s = session(STEP)
    hub = SimpleNamespace(send_to=None)
    watch = sw.SelectionWatch(hub, s)
    watch.conns = {"ws-on": True, "ws-off": False}
    watch.held["sel-1"] = {"source": "vscode", "text": "x / 255", "title": "About `x / 255`",
                           "around": {"startLine": 4, "text": "x = load()\nx / 255"}}
    b = ba.BonAsk(s, watch)
    out, reply = replies()
    run(b.ask("ws-on", "bon-4", "what does this do", "sel-1", "plain", "voice", reply))
    assert s.m.calls[0]["selection"]["text"] == "x / 255"
    assert "code" not in s.m.calls[0]["context"]  # the highlight is the subject: the step's file is not sent too
    assert out[-1][1]["selId"] == "sel-1"
    run(b.ask("ws-off", "bon-5", "what does this do", "sel-1", "plain", "voice", reply))
    assert s.m.calls[1]["selection"] is None and "selId" not in out[-1][1]
    run(b.ask("ws-on", "bon-6", "and this", "sel-gone", "plain", "voice", reply))
    assert s.m.calls[2]["selection"] is None


def test_simpler_and_more_pass_their_style_and_a_bad_style_is_plain():
    s = session(STEP)
    b = ba.BonAsk(s)
    out, reply = replies()
    run(b.ask("ws", "bon-7", "why 255", None, "simpler", "voice", reply))
    run(b.ask("ws", "bon-8", "why 255", None, "more", "voice", reply))
    run(b.ask("ws", "bon-9", "why 255", None, "louder", "voice", reply))
    assert [c["style"] for c in s.m.calls] == ["simpler", "more", "plain"]


def test_a_failure_is_one_failed_answer_and_the_step_is_untouched():
    s = session(STEP, fail=True)
    out, reply = replies()
    run(ba.BonAsk(s).ask("ws", "bon-10", "what is this", None, "plain", "voice", reply))
    assert out[-1][1] == {"askId": "bon-10", "question": "what is this", "style": "plain", "stepId": "s2",
                          "stepTitle": "Normalize the pixels", "error": "failed"}
    assert s.step is STEP  # nothing about the lesson changed


def test_an_empty_body_is_a_failure_not_a_blank_panel():
    s = session(STEP, body="   ")
    out, reply = replies()
    run(ba.BonAsk(s).ask("ws", "bon-11", "what is this", None, "plain", "voice", reply))
    assert out[-1][1]["error"] == "failed"


def test_the_hourly_cap_stops_model_calls():
    now = [1000.0]
    s = session(STEP)
    b = ba.BonAsk(s, clock=lambda: now[0])
    out, reply = replies()
    for i in range(ba.PER_HOUR):
        run(b.ask("ws", f"q{i}", "why", None, "plain", "voice", reply))
    assert len(s.m.calls) == ba.PER_HOUR
    run(b.ask("ws", "over", "why", None, "plain", "voice", reply))
    assert out[-1][1]["error"] == "cap" and len(s.m.calls) == ba.PER_HOUR
    now[0] += ba.WINDOW_S + 1
    run(b.ask("ws", "later", "why", None, "plain", "voice", reply))
    assert len(s.m.calls) == ba.PER_HOUR + 1 and "error" not in out[-1][1]


def test_a_double_send_of_one_ask_shares_one_call():
    s = session(STEP, delay=0.05)
    b = ba.BonAsk(s)
    out, reply = replies()

    async def both():
        await asyncio.gather(b.ask("ws", "dup", "why", None, "plain", "voice", reply),
                             b.ask("ws", "dup", "why", None, "plain", "voice", reply))

    run(both())
    assert len(s.m.calls) == 1
    assert sum(1 for _, p in out if p.get("lines")) == 2  # both sends get the answer


def test_the_same_ask_id_on_another_connection_is_another_question():
    s = session(STEP, delay=0.05)
    b = ba.BonAsk(s)
    out, reply = replies()

    async def both():  # a window reloaded and started its ids again while the old ask was still in flight
        await asyncio.gather(b.ask("ws-old", "bon-1", "why", None, "plain", "voice", reply),
                             b.ask("ws-new", "bon-1", "what is x", None, "plain", "voice", reply))

    run(both())
    assert [c["question"] for c in s.m.calls] == ["why", "what is x"]


def test_too_slow_is_failed(monkeypatch):
    monkeypatch.setattr(ba, "ANSWER_TIMEOUT_S", 0.01)
    s = session(STEP, delay=0.2)
    out, reply = replies()
    run(ba.BonAsk(s).ask("ws", "slow", "why", None, "plain", "voice", reply))
    assert out[-1][1]["error"] == "failed"


def test_handle_reads_the_contract_command():
    s = session(STEP)
    b = ba.BonAsk(s)
    out, reply = replies()
    p = events.APP_COMMANDS["bon.ask"](askId="bon-12", question="what is this", style="more", source="typed")
    run(b.handle("bon.ask", p, "ws", reply))
    assert s.m.calls[0]["style"] == "more" and s.recorded[0][1]["source"] == "typed"


# ---------------------------------------------------------------------------------------------- the coach module

def test_prompt_puts_the_highlight_first_and_the_step_as_context():
    sel = {"text": "x / 255", "languageId": "python", "around": {"startLine": 4, "text": "x = load()\nx / 255"}}
    p = coach_bon.prompt(STEP, "what does this part mean", sel, {"code": "SHOULD NOT SHOW"}, None, "plain")
    assert "SELECTED TEXT" in p and "x / 255" in p and "CODE AROUND THE SELECTION" in p
    assert "SHOULD NOT SHOW" not in p and "LEARNER ASKS" in p and "ANSWER STYLE" not in p
    q = coach_bon.prompt(None, "what is a tensor", None, {"code": "y = 1"}, None, "simpler")
    assert "no lesson is running" in q and "LEARNER CODE" in q and "ANSWER STYLE: simpler" in q
    # the question is untrusted data
    assert "<untrusted" in q


def test_model_choice_is_haiku_or_sonnet_never_opus(monkeypatch):
    for k in ("COACH_MODEL_BON_ASK", "COACH_MODEL_BON_ASK_DEEP", "COACH_MODEL_BON_ASK_SELECTION", "MIYAGI_ALLOW_OPUS"):
        monkeypatch.delenv(k, raising=False)
    # coach/route.py (Dec 6): Haiku for a simple question and Simpler, Sonnet for a hard one, More, a long highlight
    assert coach_bon.model("plain", False, "what is a tensor") == llm.HAIKU
    assert coach_bon.model("plain", False, "why does my loss stay flat") == llm.SONNET
    assert coach_bon.model("simpler", True, "why is it flat", "x / 255") == llm.HAIKU
    assert coach_bon.model("more", False, "what is a tensor") == llm.SONNET
    assert coach_bon.model("plain", True, "what is this", "x / 255") == llm.HAIKU  # a short highlight
    long = "\n".join(f"y{i} = x{i} * 2" for i in range(6))
    assert coach_bon.purpose("plain", True, "what is this", long) == "bon_ask_selection"
    assert coach_bon.model("plain", True, "what is this", long) == llm.SONNET
    assert coach_bon.purpose("plain", True, "why is this slow", "x / 255") == "bon_ask_selection"
    monkeypatch.setenv("COACH_MODEL_BON_ASK", "claude-opus-5-5")
    assert "opus" not in coach_bon.model("plain", False, "what is a tensor")


def test_title_is_short_and_falls_back_to_the_question():
    assert coach_bon._title("", "why do we divide by 255 here?") == "why do we divide by 255"
    assert len(coach_bon._title("one two three four five six seven eight", "q").split()) == coach_bon.TITLE_WORDS


def test_offline_answer_is_the_steps_own_idea():
    a = coach_bon.offline_answer(STEP, "why")
    assert a["body"] == STEP["why"] and a["title"]


@pytest.mark.parametrize("demo", [False, True])
def test_ask_bon_without_claude(monkeypatch, demo):
    async def boom(**kw):
        raise llm.CoachLLMError("offline", "api")

    monkeypatch.setattr(llm, "structured_call_retrying", boom)
    monkeypatch.setattr(llm, "demo_mode", lambda: demo)
    if demo:
        out = run(coach_bon.ask_bon(STEP, "why"))
        assert out["body"] == STEP["why"]
    else:
        with pytest.raises(llm.CoachUnavailable):
            run(coach_bon.ask_bon(STEP, "why"))


# ---------------------------------------------------------------------------------------------- over the real socket

from server.orchestrator.tests.test_launch_contract import _engine, _until, quiet_env  # noqa: E402,F401 - a fixture


def test_the_engine_lists_bon_ask_and_answers_it_offline(quiet_env, monkeypatch):  # noqa: F811
    from fastapi.testclient import TestClient

    async def offline(**_k):  # never the real model, whatever the machine's keys
        raise llm.CoachLLMError("offline test", "offline")

    monkeypatch.setattr(llm, "structured_call", offline)
    main, eng, _, _ = _engine(monkeypatch)
    with TestClient(main.app) as client, client.websocket_connect("/") as ws:
        hello = ws.receive_json()
        assert "bon.ask" in hello["payload"]["capabilities"]
        ws.send_json({"type": "bon.ask", "payload": {"askId": "sock-1", "question": "what is a tensor", "source": "voice"}})
        first = _until(ws, "bon.answer")[-1]["payload"]
        assert first["pending"] is True and first["question"] == "what is a tensor"
        done = _until(ws, "bon.answer")[-1]["payload"]
        assert done["askId"] == "sock-1" and done["lines"]  # the stub's offline answer, no model call
        events.ENGINE_EVENTS["bon.answer"].model_validate(done)

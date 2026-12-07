"""bon explains code line by line, the coach half (coach/walk.py): notes come out of the streamed JSON as each one is
complete, in order, only for lines in the block; one Sonnet call with thinking off. Offline: the model is a fake."""

from __future__ import annotations

import asyncio
import importlib
import json

import pytest

from server.coach import llm

walk = importlib.import_module("server.coach.walk")

CODE = "def pde_residual(model, x, t):\n    u = model(x, t)\n\n    return u"
FINAL = {"title": "The PDE residual", "lines": [
    {"line": 17, "end": 17, "text": "Defines how far the network is from the equation."},
    {"line": 18, "end": 18, "text": "Runs the `network` on x and t."},
    {"line": 20, "end": 20, "text": "Returns the residual."},
]}


@pytest.fixture
def fake(monkeypatch):
    seen: dict = {}

    async def call(**kw):
        seen.update(kw)
        text = json.dumps(FINAL)
        if kw.get("on_text"):  # stream it in small chunks, like the real thing
            for i in range(0, len(text), 7):
                await kw["on_text"](text[i:i + 7], text[:i + 7])
        return llm.CallResult(data=FINAL, model=kw["model"])

    monkeypatch.setattr(llm, "structured_call", call)
    return seen


def test_notes_stream_in_order_as_each_is_complete(fake):
    got: list[dict] = []
    res = asyncio.run(walk.explain_lines(None, CODE, 17, {}, "nn.py", on_note=got.append))
    assert [n["line"] for n in got] == [17, 18, 20]  # once each: the final pass adds nothing
    assert got[1]["text"] == "Runs the network on x and t."  # no backticks in a bubble
    assert res["title"] == "The PDE residual" and res["notes"] == got
    assert fake["purpose"] == "explain_lines" and fake["model"] == llm.SONNET
    assert fake["thinking"] == {"type": "between_tools"}
    assert "  17| def pde_residual" in fake["user_text"] and "  20|     return u" in fake["user_text"]


def test_a_note_for_a_line_outside_the_block_is_dropped(fake, monkeypatch):
    bad = {"title": "t", "lines": [{"line": 3, "end": 3, "text": "Not in the block."},
                                   {"line": 18, "end": 40, "text": "Ends past the block."}]}

    async def call(**kw):
        return llm.CallResult(data=bad, model=kw["model"])

    monkeypatch.setattr(llm, "structured_call", call)
    got: list[dict] = []
    asyncio.run(walk.explain_lines(None, CODE, 17, {}, "nn.py", on_note=got.append))
    assert got == [{"line": 18, "end": 20, "text": "Ends past the block."}]  # its end cut to the block


def test_nothing_usable_is_unavailable_not_made_up(monkeypatch):
    async def call(**kw):
        return llm.CallResult(data={"title": "t", "lines": []}, model=kw["model"])

    monkeypatch.setattr(llm, "structured_call", call)
    with pytest.raises(llm.CoachUnavailable):
        asyncio.run(walk.explain_lines(None, CODE, 17, {}))


def test_a_long_block_is_cut_to_max_lines(fake):
    code = "\n".join(f"x{i} = {i}" for i in range(40))
    asyncio.run(walk.explain_lines(None, code, 17, {}))
    assert f"{17 + walk.MAX_LINES - 1:>4}| x{walk.MAX_LINES - 1} =" in fake["user_text"]
    assert f"x{walk.MAX_LINES} =" not in fake["user_text"]

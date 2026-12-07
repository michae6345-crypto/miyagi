"""bon explains code line by line, the engine half (bon_walk.py + bon_ask.py): the trigger words, which lines, each
line located with no model call, bon.walk per line, bon.answer as soon as line 1 is out. Offline: fakes only."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from server.orchestrator import bon_ask as ba
from server.orchestrator import bon_walk as bw
from server.orchestrator import run_pointing
from shared.contracts import events

STEP = {"id": "s3", "title": "The residual"}
FILE = "\n".join([
    "import torch",
    "",
    "def pde_residual(model, x, t):",
    "    u = model(x, t)",
    "    u_t = grad(u, t)",
    "    return u_t",
    "",
    "model = MLP()",
])


class Modules:
    def __init__(self, fail=False, gap=0.0):
        self.fail, self.gap = fail, gap
        self.calls: list[dict] = []

    async def explain_lines(self, step, code, first, ctx, file, on_note):
        self.calls.append({"code": code, "first": first, "file": file})
        if self.fail:
            raise RuntimeError("Claude unreachable")
        notes = [{"line": first + i, "end": first + i, "text": f"Note {first + i}."} for i, ln in enumerate(code.splitlines())]
        for n in notes:
            await on_note(n)
            await asyncio.sleep(self.gap)
        return {"title": "The residual", "notes": notes}

    async def ask_bon(self, *a, **k):  # a question that is not a walk
        return {"title": "t", "body": "An answer."}


def session(**m):
    s = SimpleNamespace(step=STEP, graph={"lesson": {}}, m=Modules(**m), workdir=None, screen=None)
    s._record = lambda *a, **k: None
    s._coach_excerpt = lambda st, limit=6000: (FILE, "nn.py")
    s._memory_kw = lambda *a, **k: {}
    return s


def replies():
    out: list[tuple[str, dict]] = []

    async def reply(t, p):
        out.append((t, p))

    return out, reply


@pytest.fixture(autouse=True)
def screen(monkeypatch):
    """Every line is on screen, 18 points per row, at x 100."""
    async def rows(s, path, first, last):
        return {"x": 100, "y": 100 + 18 * first, "w": 300, "h": 18}, {"x": 100, "y": 100 + 18 * last, "w": 300, "h": 18}

    monkeypatch.setattr(run_pointing, "_rows", rows)
    monkeypatch.setattr(bw, "_path", lambda s, f: __import__("pathlib").Path("/lesson/nn.py") if f else None)


@pytest.mark.parametrize("q, yes", [("explain this line by line", True), ("bon, go line-by-line please", True),
                                    ("what does each line do?", True), ("walk me through it", True),
                                    ("what is a tensor", False), ("explain this", False)])
def test_the_words_that_ask_for_a_walk(q, yes):
    assert bw.wants(q) is yes


def test_the_block_around_the_cursor():
    lines = FILE.splitlines()
    assert bw._block(lines, 4, 15) == (2, 5)  # the function around u_t: from its def to its return
    assert bw._block(lines, 2, 15) == (2, 5)  # on the def line itself
    assert bw._block(lines, 7, 15) == (7, 7)  # a lone statement
    assert bw._block(lines, 4, 2) == (3, 4)  # never more than `size` lines


def test_the_highlight_comes_first():
    sel = {"text": "u = model(x, t)\nu_t = grad(u, t)", "startLine": 4, "file": "/lesson/nn.py"}
    assert bw.pick(sel, {"code": FILE, "code_start": 1, "focus_line": 8}, 15) == (sel["text"], 4, "/lesson/nn.py")
    assert bw.pick(None, {"code": FILE, "code_start": 1, "focus_line": 5, "file": "nn.py"}, 15)[1:] == (3, "nn.py")
    assert bw.pick(None, {}, 15) is None


def test_a_walk_through_bon_ask_answers_at_line_one_then_sends_every_line(monkeypatch):
    async def gather(session, step, ctx=None):  # VS Code's cursor is on line 5, in pde_residual
        return {"code": FILE, "code_start": 1, "focus_line": 5, "file": "nn.py"}

    monkeypatch.setattr(ba.answer_context, "gather", gather)
    s = session(gap=0.05)
    b = ba.BonAsk(s)
    out, reply = replies()

    async def go():
        await b.ask("ws", "bon-9", "explain this line by line", None, "plain", "voice", reply)
        answered_at = len(out)
        await asyncio.gather(*b._walks)
        return answered_at

    answered_at = asyncio.run(go())
    types = [t for t, _ in out]
    # pending, line 1, the answer (as soon as line 1 is out), then the other lines, then done
    assert types[:3] == ["bon.answer", "bon.walk", "bon.answer"] and answered_at == 3
    assert out[2][1]["lines"] == ["Walking through lines 3 to 6 of nn.py."]
    walks = [p for t, p in out if t == "bon.walk"]
    assert [w["step"]["line"] for w in walks if "step" in w] == [3, 4, 5, 6]
    assert [w["index"] for w in walks if "step" in w] == [0, 1, 2, 3]
    assert walks[0]["step"]["rect"] == {"x": 100, "y": 154, "w": 300, "h": 18}
    assert walks[-1] == {"askId": "bon-9", "done": True, "total": 4, "title": "The residual"}
    for t, p in out:  # every reply fits the contract
        events.ENGINE_EVENTS[t].model_validate(p)


def test_a_failed_walk_says_failed_like_any_ask():
    s = session(fail=True)
    out, reply = replies()
    asyncio.run(ba.BonAsk(s).ask("ws", "bon-10", "line by line please", None, "plain", "voice", reply))
    assert out[-1][0] == "bon.answer" and out[-1][1]["error"] == "failed"
    assert not [t for t, _ in out if t == "bon.walk"]


def test_a_plain_question_is_not_a_walk():
    s = session()
    out, reply = replies()
    asyncio.run(ba.BonAsk(s).ask("ws", "bon-11", "what is a tensor", None, "plain", "voice", reply))
    assert [t for t, _ in out] == ["bon.answer", "bon.answer"] and s.m.calls == []


def test_lines_off_screen_scroll_once_then_walk_even_if_scrolling_fails(monkeypatch):
    async def off(s, path, first, last):  # nothing on screen
        return None, None

    async def broken_reveal(s, path, line):
        raise RuntimeError("no companion")

    monkeypatch.setattr(run_pointing, "_rows", off)
    monkeypatch.setattr(run_pointing, "reveal", broken_reveal)
    out, reply = replies()
    sel = {"text": "u = model(x, t)\nreturn u", "startLine": 4, "file": "/lesson/nn.py"}
    res = asyncio.run(bw.walk(session(), "w1", STEP, sel, {}, reply))
    steps = [p["step"] for t, p in out if t == "bon.walk" and "step" in p]
    assert [st["line"] for st in steps] == [4, 5] and all("rect" not in st for st in steps)  # words only
    assert res["lines"] == ["Walking through lines 4 to 5 of nn.py."]

"""Explain what I highlight (selection_watch.py): offline, no model call (the coach is a stub)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from server.coach import selection as coach_sel
from server.orchestrator import selection_watch as sw


class Hub:
    def __init__(self) -> None:
        self.sent: list[tuple[object, str, dict]] = []

    async def send_to(self, ws, type_, payload):
        self.sent.append((ws, type_, payload))


class Modules:
    def __init__(self, body="It adds two numbers. Then it returns the sum. That is all.", fail=False, delay=0.0):
        self.body, self.fail, self.delay = body, fail, delay
        self.calls: list[tuple[object, dict]] = []

    async def explain_selection(self, step, selection, context):
        self.calls.append((step, selection))
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise RuntimeError("Claude unreachable")
        return {"kind": "explain", "title": selection["title"], "body": self.body}


def session(step=None, **m):
    recorded = []
    s = SimpleNamespace(step=step, graph=None, m=Modules(**m), recorded=recorded)
    s._record = lambda kind, payload, st=None: recorded.append((kind, payload))
    return s


BODY = {"type": "selection", "file": "/w/calc.py", "relPath": "calc.py", "languageId": "python",
        "text": "def add(a, b):\n    return a + b", "startLine": 3, "endLine": 4,
        "around": {"startLine": 1, "text": "x = 1\n\ndef add(a, b):\n    return a + b"}}


def run(coro):
    return asyncio.run(coro)


def replies():
    out: list[tuple[str, dict]] = []

    async def reply(t, p):
        out.append((t, p))

    return out, reply


def test_off_by_default_drops_selections():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: None)
    run(w.on_vscode(BODY))
    assert hub.sent == [] and not w.held


def test_selection_seen_only_to_watching_apps_with_rect():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: {"x": 100, "y": 200, "w": 600, "h": 36})
    w.set("a", True)
    w.set("b", False)
    run(w.on_vscode(BODY))
    assert [(ws, t) for ws, t, _ in hub.sent] == [("a", "selection.seen")]
    p = hub.sent[0][2]
    assert p["selId"].startswith("sel-") and p["source"] == "vscode"
    assert p["title"] == "About `def add(a, b):…`"
    assert p["startLine"] == 3 and p["endLine"] == 4 and p["rect"] == {"x": 100, "y": 200, "w": 600, "h": 36}
    assert p["chars"] == len(BODY["text"])


def test_no_rect_still_offers_the_chip():
    hub = Hub()

    def boom(sel):
        raise OSError("no accessibility")

    w = sw.SelectionWatch(hub, session(), rect_fn=boom)
    w.set("a", True)
    run(w.on_vscode(BODY))
    assert "rect" not in hub.sent[0][2]


def test_cleared_and_tiny_selections_clear_the_chip():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: None)
    w.set("a", True)
    run(w.on_vscode({"type": "selection", "cleared": True}))
    run(w.on_vscode({**BODY, "text": " x "}))
    assert [p for _, _, p in hub.sent] == [{"cleared": True}, {"cleared": True}]


def test_secrets_are_masked_before_they_are_held_or_sent():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: None)
    w.set("a", True)
    key = "sk-ant-api03-" + "A" * 40
    run(w.on_vscode({**BODY, "text": f'API_KEY = "{key}"'}))
    p = hub.sent[0][2]
    assert key not in p["text"] and key not in str(w.held)


def test_explain_after_step_passed_answers_without_touching_the_lesson():
    step = {"id": "s2", "title": "Train it"}
    s = session(step=step)
    s.passed = True
    hub = Hub()
    w = sw.SelectionWatch(hub, s, rect_fn=lambda sel: None)
    w.set("a", True)
    run(w.on_vscode(BODY))
    sel_id = hub.sent[0][2]["selId"]
    out, reply = replies()
    run(w.explain("a", sel_id, "ask-1", "plain", reply))
    assert out[0] == ("selection.explanation", {"askId": "ask-1", "selId": sel_id, "style": "plain", "pending": True})
    t, p = out[1]
    assert t == "selection.explanation" and p["askId"] == "ask-1" and p["title"].startswith("About `def add")
    assert p["lines"] == ["It adds two numbers.", "Then it returns the sum.", "That is all."]
    assert s.passed is True  # the passed step stays passed: no status, no card
    called_step, called_sel = s.m.calls[0]
    assert called_step is step and called_sel["style"] == "plain" and called_sel["text"] == BODY["text"]
    assert s.recorded[0][1]["source"] == "highlight"


def test_explain_outside_a_lesson_and_styles():
    s = session(step=None)
    hub = Hub()
    w = sw.SelectionWatch(hub, s, rect_fn=lambda sel: None)
    w.set("a", True)
    run(w.on_vscode(BODY))
    sel_id = hub.sent[0][2]["selId"]
    for style in ("simpler", "more", "weird"):
        out, reply = replies()
        run(w.explain("a", sel_id, f"ask-{style}", style, reply))
        assert out[-1][1]["lines"]
    assert [c[1]["style"] for c in s.m.calls] == ["simpler", "more", "plain"]
    assert all(c[0] is None for c in s.m.calls)


def test_explain_errors_off_gone_failed():
    s = session(fail=True)
    hub = Hub()
    w = sw.SelectionWatch(hub, s, rect_fn=lambda sel: None)
    out, reply = replies()
    run(w.explain("a", "sel-1", "x", "plain", reply))
    assert out[-1][1]["error"] == "off"
    w.set("a", True)
    run(w.explain("a", "sel-99", "x", "plain", reply))
    assert out[-1][1]["error"] == "gone"
    run(w.on_vscode(BODY))
    sel_id = hub.sent[-1][2]["selId"]
    run(w.explain("a", sel_id, "x", "plain", reply))
    assert out[-1][1]["error"] == "failed"


def test_double_press_shares_one_call():
    s = session(delay=0.05)
    hub = Hub()
    w = sw.SelectionWatch(hub, s, rect_fn=lambda sel: None)
    w.set("a", True)

    async def go():
        await w.on_vscode(BODY)
        sel_id = hub.sent[-1][2]["selId"]
        out, reply = replies()
        await asyncio.gather(w.explain("a", sel_id, "x1", "plain", reply), w.explain("a", sel_id, "x2", "plain", reply))
        return out

    out = run(go())
    assert len(s.m.calls) == 1
    assert {p["askId"] for _, p in out if p.get("lines")} == {"x1", "x2"}


def test_off_everywhere_forgets_held_selections_and_drop():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: None)
    w.set("a", True)
    run(w.on_vscode(BODY))
    assert w.held
    w.drop("a")
    assert not w.held and not w.on()


def test_held_is_bounded():
    hub = Hub()
    w = sw.SelectionWatch(hub, session(), rect_fn=lambda sel: None)
    w.set("a", True)
    for i in range(sw.HELD + 3):
        run(w.on_vscode({**BODY, "text": f"value_{i} = {i}"}))
    assert len(w.held) == sw.HELD


@pytest.mark.parametrize("body,want", [
    ("", []),
    ("One.", ["One."]),
    ("A b. C d? E f! G h. I j.", ["A b.", "C d?", "E f!", "G h. I j."]),
    ("x = 1.5 is a float. Then y.", ["x = 1.5 is a float.", "Then y."]),
])
def test_to_lines(body, want):
    assert sw.to_lines(body) == want


def test_union_of_line_rects():
    assert sw._union({"x": 10, "y": 100, "w": 500, "h": 18}, {"x": 10, "y": 136, "w": 500, "h": 18}) == \
        {"x": 10, "y": 100, "w": 500, "h": 54}
    assert sw._union(None, None) is None


def test_coach_prompt_styles():
    sel = {"source": "vscode", "text": "x = 1", "title": "About `x = 1`", "relPath": "a.py", "startLine": 1, "endLine": 1}
    assert coach_sel.ASKS["plain"] in coach_sel.prompt(None, sel)
    assert "more simply" in coach_sel.prompt(None, {**sel, "style": "simpler"})
    assert "one level deeper" in coach_sel.prompt(None, {**sel, "style": "more"})
    assert coach_sel.STYLE_WORDS["simpler"] < coach_sel.BODY_WORDS < coach_sel.STYLE_WORDS["more"]


def test_engine_lists_the_commands_and_routes_the_companion_event():
    from shared.contracts import events

    assert set(sw.COMMANDS) == set(events.SELECTION_CAPABILITIES)
    from server.workspace import vscode_ext

    assert "selection" in vscode_ext._NOT_KEPT  # the learner's selected text is never kept in the event history


def test_offer_does_nothing_while_off_and_uses_its_own_tasks():
    s = session()
    s._tasks = set()
    hub = Hub()
    w = sw.SelectionWatch(hub, s, rect_fn=lambda sel: None)

    async def go():
        w.offer(BODY)  # off: no task at all
        assert not w._tasks
        w.set("a", True)
        w.offer(BODY)
        assert len(w._tasks) == 1 and not s._tasks  # never the lesson's tasks (the thinking pill waits on those)
        await asyncio.gather(*w._tasks)

    run(go())
    assert hub.sent and hub.sent[0][2]["selId"]


@pytest.mark.parametrize("file", ["vscode-notebook-cell:/w/nb.ipynb#W1sZmlsZQ", "untitled:Untitled-1", None])
def test_no_rect_for_notebook_cells_or_untitled(file, monkeypatch):
    from server.orchestrator import workspace

    calls = []
    monkeypatch.setattr(workspace, "line_rect", lambda path, line: calls.append(path) or {"x": 1, "y": 2, "w": 3, "h": 4})
    assert sw._rect_now({"file": file, "startLine": 2, "endLine": 3}) is None
    assert calls == []
    assert sw._rect_now({"file": "/w/a.py", "startLine": 2, "endLine": 2}) == {"x": 1, "y": 2, "w": 3, "h": 4}

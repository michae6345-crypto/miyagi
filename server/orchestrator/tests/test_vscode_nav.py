"""Where is it in VS Code (vscode_nav.py): bon points, says the shortcut, never clicks, never calls the model."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from server.orchestrator import bon_ask as ba
from server.orchestrator import vscode_nav as nav
from server.orchestrator.inputs import FakeInputs
from server.orchestrator.screen_bridge import FakeScreen


def run(coro):
    return asyncio.run(coro)


@pytest.mark.parametrize("q,want", [
    ("where are extensions", "extensions"),
    ("Where are my extensions?", "extensions"),
    ("how do I see my extensions", "extensions"),
    ("how do I see what extensions I have installed", "extensions"),
    ("bon, how do I open the terminal?", "terminal"),
    ("where's the terminal", "terminal"),
    ("open settings", "settings"),
    ("how do I see my settings", "settings"),
    ("where's the run button", "run"),
    ("how do I run my file", "run"),
    ("command palette", "palette"),
    ("how do I open the command palette", "palette"),
    ("where is the file explorer", "explorer"),
    ("show me the file explorer", "explorer"),
    ("where's the search", "search"),
    ("how do I search across all my files", "search"),
    ("where is source control", "scm"),
    ("where is run and debug", "debug"),
])
def test_navigation_questions_match(q, want):
    assert nav.match(q).id == want


@pytest.mark.parametrize("q", [
    "what is a terminal?",
    "how do I install pandas in the terminal",
    "how do I open a file in the terminal",
    "why does my loop never stop",
    "how do I search a list in python",
    "what does the extensions field in package.json do",
    "where do I type the command",
    "explain this function to me please and also tell me how it uses the terminal to print stuff to the screen today",
    "can you check the terminal for the error",
    "look at my terminal output and tell me why it failed",
    "view the terminal and explain the error",
    "show me the terminal output meaning",
    "check my files for errors",
    "see my files and tell me what is wrong",
    "open settings.json",
    "find the extensions i need for python",
    "",
])
def test_other_questions_do_not_match(q):
    assert nav.match(q) is None


def rig(regions=None, front="Code", cursor=(300.0, 400.0)):
    scr = FakeScreen()
    scr.regions = regions or {}
    emitted: list[tuple[str, dict]] = []

    async def emit(t, p):
        emitted.append((t, p))

    inputs = FakeInputs(lambda: 0.0) if cursor else None
    if inputs is not None:
        inputs.move(*cursor)
    s = SimpleNamespace(screen=scr, inputs=inputs, emit=emit, step=None, graph={}, _live_front=lambda: front)
    return s, emitted


def test_the_activity_bar_icon_is_circled_with_the_line_and_its_keycaps():
    s, emitted = rig({"ui:activity:extensions": {"x": 10.0, "y": 300.0, "w": 48.0, "h": 48.0}})
    out = run(nav.answer(s, "a1", nav.match("where are extensions")))
    assert out["found"] and out["line"] == "Click here to open Extensions, or press ⇧⌘X."
    (m,) = out["marks"]
    assert (m["x"], m["y"], m["w"], m["h"]) == (10.0, 300.0, 48.0, 48.0)
    assert m["why"] == "point" and m["keys"] == ["⇧⌘X"] and "text" not in m


def test_a_tiny_target_is_padded_to_a_square():
    s, _ = rig({"run_button": {"x": 100.0, "y": 50.0, "w": 16.0, "h": 16.0}})
    out = run(nav.answer(s, "a1", nav.match("where's the run button")))
    m = out["marks"][0]
    assert (m["w"], m["h"]) == (28.0, 28.0) and m["x"] + 14 == 108.0 and m["y"] + 14 == 58.0
    assert out["line"] == "Click here to run your file."


def test_terminal_tries_the_panel_tab_then_the_toggle():
    s, _ = rig({"ui:toggle_panel": {"x": 900.0, "y": 5.0, "w": 24.0, "h": 24.0}})
    out = run(nav.answer(s, "a1", nav.match("how do I open the terminal")))
    assert out["found"] and out["marks"][0]["x"] < 900.0 and "⌃`" in out["line"]
    assert "panel" in out["line"] and "Terminal" in out["line"] and "text" not in out["marks"][0]


def test_the_terminal_tab_itself_says_open_the_terminal():
    s, _ = rig({"ui:terminal_tab": {"x": 400.0, "y": 600.0, "w": 60.0, "h": 24.0}})
    out = run(nav.answer(s, "a1", nav.match("where's the terminal")))
    assert out["line"] == "Click here to open the terminal, or press ⌃`."


def test_no_nav_mark_carries_text_so_it_is_timed_and_shows_with_no_lesson():
    s, _ = rig({})
    out = run(nav.answer(s, "a1", nav.match("where are extensions")))
    assert all("text" not in m for m in out["marks"])


def test_palette_points_at_the_view_menu():
    s, _ = rig({"menu:View": {"x": 200.0, "y": 0.0, "w": 40.0, "h": 24.0}})
    out = run(nav.answer(s, "a1", nav.match("command palette")))
    assert out["found"] and "View menu" in out["line"] and "⇧⌘P" in out["line"]


def test_not_on_screen_says_the_shortcut_and_marks_the_cursor():
    s, _ = rig({})
    out = run(nav.answer(s, "a1", nav.match("where are extensions")))
    assert not out["found"] and out["line"] == "Press ⇧⌘X to open Extensions."
    m = out["marks"][0]
    assert (m["x"] + m["w"] / 2, m["y"] + m["h"] / 2) == (300.0, 400.0) and m["keys"] == ["⇧⌘X"]


def test_no_cursor_means_no_mark_only_the_words():
    s, _ = rig({}, cursor=None)
    out = run(nav.answer(s, "a1", nav.match("where are extensions")))
    assert out["marks"] == [] and out["line"] == "Press ⇧⌘X to open Extensions."


def test_vscode_not_in_front_says_so_and_does_not_look():
    s, _ = rig({"ui:activity:extensions": {"x": 10.0, "y": 300.0, "w": 48.0, "h": 48.0}}, front="Safari")
    out = run(nav.answer(s, "a1", nav.match("where are extensions")))
    assert not out["found"] and out["line"] == "Switch to VS Code, then press ⇧⌘X to open Extensions."


def test_run_button_missing_has_no_invented_shortcut():
    s, _ = rig({}, cursor=None)
    out = run(nav.answer(s, "a1", nav.match("where's the run button")))
    assert "⌘" not in out["line"] and out["marks"] == []


# ---------------------------------------------------------------- through bon.ask

class Modules:
    def __init__(self):
        self.calls = 0

    async def ask_bon(self, *a, **k):
        self.calls += 1
        return {"title": "t", "body": "Because. Yes."}


def ask(q, regions=None):
    s, emitted = rig(regions)
    s.m = Modules()
    s.recorded = []
    s._record = lambda kind, payload, st=None: s.recorded.append((kind, payload))
    out: list[tuple[str, dict]] = []

    async def reply(t, p):
        out.append((t, p))

    b = ba.BonAsk(s)
    run(b.ask("ws", "bon-1", q, None, "plain", "voice", reply))
    return s, b, emitted, out


def test_a_navigation_ask_points_and_never_calls_the_model():
    s, b, emitted, out = ask("where are extensions", {"ui:activity:extensions": {"x": 10.0, "y": 300.0, "w": 48.0, "h": 48.0}})
    assert s.m.calls == 0 and not b._asked
    assert [t for t, _ in out] == ["bon.answer", "bon.answer"]
    assert out[0][1]["pending"] is True
    assert out[1][1]["lines"] == ["Click here to open Extensions, or press ⇧⌘X."] and out[1][1]["title"] == "bon"
    assert [t for t, _ in emitted] == ["annotate"] and emitted[0][1]["marks"][0]["askId"] == "bon-1"
    assert s.recorded[0][1]["nav"] == "extensions"


def test_a_navigation_ask_with_nothing_found_still_answers_in_words():
    s, _, emitted, out = ask("how do I open the terminal")
    assert s.m.calls == 0 and out[-1][1]["lines"] == ["Press ⌃` to open the terminal."]


def test_a_normal_question_still_goes_to_the_model():
    s, b, emitted, out = ask("why does my loop never stop?")
    assert s.m.calls == 1 and emitted == [] and len(b._asked) == 1
    assert out[-1][1]["lines"] == ["Because.", "Yes."]


@pytest.mark.parametrize("key,label,hit", [
    ("activity:extensions", "Extensions (⇧⌘X)", True),
    ("activity:extensions", "Extensions (⇧⌘X) - 2 require restart", True),
    ("activity:explorer", "Explorer (⇧⌘E)", True),
    ("activity:scm", "Source Control (⌃⇧G) - 3 pending changes", True),
    ("activity:debug", "Run and Debug (⇧⌘D)", True),
    ("activity:manage", "Manage", True),
    ("activity:search", "Search (⇧⌘F)", True),
    ("activity:search", "Search results", False),
    ("activity:extensions", "Extensions: Install", False),
])
def test_ax_activity_labels(key, label, hit):
    ax = pytest.importorskip("server.screen.ax")
    spec = ax._ui_spec(key)
    assert spec is not None
    roles, test, _skip, _child = spec
    assert "AXRadioButton" in roles and bool(test(None, [label])) is hit

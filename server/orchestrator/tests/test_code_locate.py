"""Architecture map (Nov 29): code.locate -> code.located and step.started's diagramParts. Offline: no AX, no companion."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from server.orchestrator import code_locate as cl
from server.orchestrator.tests.test_launch_contract import quiet_env  # noqa: F401 - fixture
from server.orchestrator.tests.test_session import rig  # noqa: F401 - fixture

ROOT = Path(__file__).resolve().parents[3]
NN = """# A neural net from scratch
import numpy as np

# The network
X = np.linspace(-np.pi, np.pi, 50).reshape(-1, 1)
y = np.sin(X)

np.random.seed(0)
W1 = np.random.randn(1, 4)
b1 = np.zeros((1, 4))
W2 = np.random.randn(4, 4)
b2 = np.zeros((1, 4))
W3 = np.random.randn(4, 1) * 0.1
b3 = np.zeros((1, 1))

def forward(X):
    h1 = np.tanh(X @ W1 + b1)
    h2 = np.tanh(h1 @ W2 + b2)
    return h1, h2, h2 @ W3 + b3
"""


def run(coro):
    return asyncio.run(coro)


def rows(top: float = 100.0, pitch: float = 20.0, visible: tuple[int, int] = (1, 40), x2: dict | None = None):
    """A fake line_location: line n at y = top + (n - 1) * pitch while visible, else off screen up / down."""
    calls: list[tuple[str, int]] = []

    def locate(path: str, line: int) -> dict:
        calls.append((path, line))
        if line < visible[0]:
            return {"rect": None, "reason": "not_visible", "direction": "up", "line": line}
        if line > visible[1]:
            return {"rect": None, "reason": "not_visible", "direction": "down", "line": line}
        out = {"rect": {"x": 60.0, "y": top + (line - visible[0]) * pitch, "w": 900.0, "h": pitch}, "line": line}
        if x2 and line in x2:
            out["text_x2"] = x2[line]
        return out

    locate.calls = calls  # type: ignore[attr-defined]
    return locate


def session(tmp_path: Path, text: str = NN, graph: object | None = object(), unsaved: str | None = None, **kw):
    (tmp_path / "nn.py").write_text(text)
    s = SimpleNamespace(**{"workdir": str(tmp_path), "graph": graph, "editor_open": False, "workspace": None, **kw})
    s._unsaved_texts = lambda paths: [unsaved for _ in paths]
    return s


def ask(*parts, reveal=None, req="r1"):
    return SimpleNamespace(reqId=req, reveal=reveal, parts=[SimpleNamespace(id=i, code=c) for i, c in parts])


def answer(loc: cl.CodeLocate, p) -> dict:
    got: list[tuple[str, dict]] = []

    async def reply(t, payload):
        got.append((t, payload))

    run(loc.handle("code.locate", p, reply))
    assert len(got) == 1 and got[0][0] == "code.located"
    return got[0][1]


# ------------------------------------------------------------------ span
def test_span_finds_text_then_regex_never_a_line_number():
    lines = NN.splitlines()
    assert cl.span(lines, {"match": "X = np.linspace"}) == (5, 5)
    assert cl.span(lines, {"match": r"^W1\s*=\s*np\.random"}) == (9, 9)  # a regex when the text isn't there
    assert cl.span(lines, {"match": "W1 = np.random.randn", "until": "b3 = np.zeros"}) == (9, 14)
    assert cl.span(lines, {"match": "def forward", "lines": 4}) == (16, 19)
    assert cl.span(lines, {"match": "def backward"}) is None  # not in the file yet
    assert cl.span(lines, {"match": "   "}) is None


def test_span_is_capped_and_until_missing_keeps_the_first_line():
    lines = ["a"] + ["x"] * 60
    assert cl.span(lines, {"match": "a", "lines": 99}) == (1, cl.SPAN_MAX)
    assert cl.span(NN.splitlines(), {"match": "X = np.linspace", "until": "nothing like this"}) == (5, 5)
    assert cl.span(["a", "b"], {"match": "a", "lines": 5}) == (1, 2)  # never past the file's end


# ------------------------------------------------------------------ measure
def test_measure_unions_both_ends_and_fits_the_text():
    lines = NN.splitlines()
    m = cl.measure("/x/nn.py", 9, 14, lines, rows(x2={9: 60.0 + 26 * 8.0}))
    r = m["rect"]
    assert r["y"] == 100 + 8 * 20 and r["h"] == 6 * 20  # rows 9..14, line 1 at y 100
    widest = max(len(ln) for ln in lines[8:14])
    assert r["w"] == round(widest * 8.0 + cl.PAD, 1)  # glyph width from the measured row, not the 900 pt row


def test_measure_one_end_visible_boxes_that_line_alone():
    m = cl.measure("/x/nn.py", 9, 14, NN.splitlines(), rows(visible=(1, 11)))
    assert m["rect"]["y"] == 100 + 8 * 20 and m["rect"]["h"] == 20


def test_measure_off_screen_says_which_way_and_other_reasons():
    assert cl.measure("/x/nn.py", 16, 19, NN.splitlines(), rows(visible=(1, 10))) == {"reason": "off_screen", "direction": "down"}
    assert cl.measure("/x/nn.py", 5, 5, NN.splitlines(), lambda p, n: {"rect": None, "reason": "file_not_active"}) == {"reason": "file_not_active"}
    assert cl.measure("/x/nn.py", 5, 5, NN.splitlines(), lambda p, n: {}) == {"reason": "unavailable"}


# ------------------------------------------------------------------ code.locate
def test_locate_answers_every_part_in_order(tmp_path):
    loc = cl.CodeLocate(session(tmp_path), locate=rows())
    out = answer(loc, ask(("input", {"file": "nn.py", "match": "X = np.linspace"}),
                          ("weights", {"file": "nn.py", "match": "W1 = np.random.randn", "until": "b3 = np.zeros"}),
                          ("backprop", {"file": "nn.py", "match": "def backward"})))
    assert out["reqId"] == "r1"
    assert [p["id"] for p in out["parts"]] == ["input", "weights", "backprop"]
    a, w, b = out["parts"]
    assert a["line"] == 5 and a["rect"]["y"] == 180
    assert (w["line"], w["endLine"]) == (9, 14) and w["rect"]["h"] == 120
    assert b == {"id": "backprop", "reason": "not_in_file"}


def test_unsaved_buffer_wins_over_the_file_on_disk(tmp_path):
    shifted = "\n\n\n" + NN  # the learner typed three blank lines and hasn't saved
    loc = cl.CodeLocate(session(tmp_path, unsaved=shifted), locate=rows())
    out = answer(loc, ask(("input", {"file": "nn.py", "match": "X = np.linspace"})))
    assert out["parts"][0]["line"] == 8


def test_no_lesson_and_files_outside_the_lesson(tmp_path):
    out = answer(cl.CodeLocate(session(tmp_path, graph=None), locate=rows()), ask(("input", {"file": "nn.py", "match": "X ="})))
    assert out["parts"] == [{"id": "input", "reason": "no_lesson"}]
    (tmp_path.parent / "secret.py").write_text("X = 1\n")
    loc = cl.CodeLocate(session(tmp_path), locate=rows())
    for bad in ("../secret.py", "/etc/hosts", "~/x.py", "missing.py"):
        out = answer(loc, ask(("p", {"file": bad, "match": "X"})))
        assert out["parts"] == [{"id": "p", "reason": "not_in_file"}], bad


def test_reveal_scrolls_once_then_measures_every_part_again(tmp_path):
    jumps: list[tuple[str, int]] = []
    state = {"visible": (1, 10)}

    def locate(path, line):
        return rows(visible=state["visible"])(path, line)

    def goto(path, line):
        jumps.append((Path(path).name, line))
        state["visible"] = (8, 30)  # the companion's reveal landed

    async def nosleep(_):
        return None

    s = session(tmp_path, editor_open=True)
    s.workspace = SimpleNamespace(goto=goto)
    loc = cl.CodeLocate(s, locate=locate, sleep=nosleep)
    out = answer(loc, ask(("input", {"file": "nn.py", "match": "X = np.linspace"}),
                          ("hidden1", {"file": "nn.py", "match": "h1 = np.tanh"}), reveal="hidden1"))
    assert jumps == [("nn.py", 17)]
    inp, h1 = out["parts"]
    assert inp == {"id": "input", "line": 5, "endLine": 5, "reason": "off_screen", "direction": "up"}
    assert h1["rect"]["y"] == 100 + (17 - 8) * 20


def test_reveal_never_without_the_lesson_editor_and_never_for_a_visible_part(tmp_path):
    jumps: list = []
    s = session(tmp_path, editor_open=False)
    s.workspace = SimpleNamespace(goto=lambda p, n: jumps.append(n))
    out = answer(cl.CodeLocate(s, locate=rows(visible=(1, 10))), ask(("h1", {"file": "nn.py", "match": "h1 = np.tanh"}), reveal="h1"))
    assert jumps == [] and out["parts"][0]["reason"] == "off_screen"
    s.editor_open = True
    answer(cl.CodeLocate(s, locate=rows()), ask(("x", {"file": "nn.py", "match": "X = np.linspace"}), reveal="x"))
    assert jumps == []


def test_a_failing_read_is_unavailable_not_a_broken_socket(tmp_path):
    def boom(path, line):
        raise RuntimeError("AX went away")

    out = answer(cl.CodeLocate(session(tmp_path), locate=boom), ask(("input", {"file": "nn.py", "match": "X = np.linspace"})))
    assert out["parts"] == [{"id": "input", "line": 5, "endLine": 5, "reason": "unavailable"}]


# ------------------------------------------------------------------ step.started
def test_step_fields_keeps_well_formed_parts_and_known_focus():
    step = {"diagram_parts": [
        {"id": "input", "label": "Input", "note": "x: 50 points", "element": "layer:0", "code": {"file": "nn.py", "match": "X ="}},
        {"id": "bad"},  # no label: dropped
        {"id": "w", "label": "Weights", "code": {"match": "W1"}},  # code without a file: the part stays, its code goes
    ], "diagram_focus": ["w", "nope", 3]}
    out = cl.step_fields(step)
    assert [p["id"] for p in out["diagramParts"]] == ["input", "w"]
    assert "code" not in out["diagramParts"][1] and out["diagramParts"][1]["note"] == ""
    assert out["diagramFocus"] == ["w"]
    assert cl.step_fields({}) == {} and cl.step_fields({"diagram_parts": [{"id": 1}]}) == {}


def test_contract_and_engine_agree():
    from shared.contracts import events

    assert set(cl.COMMANDS) == set(events.ARCH_MAP_CAPABILITIES)
    assert cl.SPAN_MAX == events.CODE_SPAN_MAX and cl.PARTS_MAX == events.CODE_LOCATE_MAX
    msg = events.engine_message("code.located", {"reqId": "r", "parts": [{"id": "a", "line": 1, "endLine": 2, "rect": {"x": 1, "y": 2, "w": 3, "h": 4}}]})
    assert msg["payload"]["parts"][0]["rect"]["w"] == 3


def test_the_nn_lesson_parts_validate_and_their_anchors_are_in_the_steps_code():
    """Every hand-written part of the NN lesson validates against the contract, and each code anchor finds its lines in
    the code the lesson itself has the learner paste (so the tour never points at code the lesson doesn't write)."""
    from shared.contracts import events

    graph = json.loads((ROOT / "demo/cache/lessons/text-nn-from-scratch.json").read_text())
    written = "\n".join(s.get("code") or "" for s in graph["steps"] if s.get("kind") == "code")
    file_lines = (Path(ROOT / "demo/nn-start.py").read_text() + "\n" + written).splitlines()
    with_parts = 0
    for step in graph["steps"]:
        fields = cl.step_fields(step)
        if not fields:
            continue
        with_parts += 1
        payload = {"stepId": step["id"], "index": step["index"], "title": step["title"], "instructions": "x", **fields}
        events.engine_message("step.started", payload)  # validates (labels, notes, anchors)
        for part in fields["diagramParts"]:
            assert len(part["note"].split()) <= 12, part
            assert len(part["label"].split()) <= 3, part
            if part.get("code"):
                assert cl.span(file_lines, part["code"]) is not None, part
    assert with_parts >= 3


def test_engine_lists_and_answers_code_locate_beside_the_queue(quiet_env, monkeypatch, tmp_path):
    """main.py: code.locate is in engine.hello.capabilities, answered at once to the asking app only (no lesson build)."""
    from server.orchestrator.tests.test_launch_contract import _engine
    from shared.contracts.events import validate_engine_payload

    _main, eng, _ws, calls = _engine(monkeypatch)
    assert "code.locate" in set(eng.capabilities())
    assert set(cl.COMMANDS) <= set(_main.CODE_INSTANT)
    (tmp_path / "nn.py").write_text(NN)
    eng.codeloc = cl.CodeLocate(SimpleNamespace(workdir=str(tmp_path), graph=object(), editor_open=False, workspace=None,
                                                _unsaved_texts=lambda ps: [None for _ in ps]), locate=rows())

    class WS:
        def __init__(self):
            self.sent = []

        async def send_json(self, msg):
            validate_engine_payload(msg["type"], msg["payload"])
            self.sent.append(msg)

    ws, other = WS(), WS()
    eng.hub.join(ws)
    eng.hub.join(other)
    run(eng.dispatch({"type": "code.locate", "payload": {"reqId": "q1", "parts": [
        {"id": "input", "code": {"file": "nn.py", "match": "X = np.linspace", "until": "y = np.sin(X)"}}]}}, ws=ws))
    got = [m["payload"] for m in ws.sent if m["type"] == "code.located"]
    assert got and got[0]["reqId"] == "q1" and got[0]["parts"][0]["rect"]["h"] == 40
    assert not [m for m in other.sent if m["type"] == "code.located"]  # never broadcast
    assert calls == []


def test_code_locate_never_waits_behind_the_lesson_queue():
    """The websocket loop answers code.locate as a side task (like selection.*), never queued behind a check or a build:
    a tour stop asks while the engine may be busy checking the step."""
    import inspect

    from server.orchestrator import main

    src = inspect.getsource(main)
    beside = src[src.index("elif (raw.get(\"type\") in V2_INSTANT"):src.index("# a read never waits behind a build")]
    assert "CODE_INSTANT" in beside


def test_reveal_brings_a_partly_visible_span_in_and_never_scrolls_for_an_unreadable_editor(tmp_path):
    """Only one end of W1..b3 on screen: the engine reveals it (the app asks for exactly this case) and boxes all six
    rows. An editor that can't be read at all (unavailable) is never scrolled: a scroll can't help there."""
    jumps: list[int] = []
    state = {"visible": (1, 11)}

    def locate(path, line):
        return rows(visible=state["visible"])(path, line)

    def goto(path, line):
        jumps.append(line)
        state["visible"] = (1, 40)

    async def nosleep(_):
        return None

    s = session(tmp_path, editor_open=True)
    s.workspace = SimpleNamespace(goto=goto)
    out = answer(cl.CodeLocate(s, locate=locate, sleep=nosleep),
                 ask(("weights", {"file": "nn.py", "match": "W1 = np.random.randn", "until": "b3 = np.zeros"}), reveal="weights"))
    w = out["parts"][0]
    assert jumps == [9] and w["rect"]["h"] == 6 * 20 and "_partial" not in w
    # without reveal a partial span answers its visible line, and the internal flag never leaves the engine
    state["visible"] = (1, 11)
    out = answer(cl.CodeLocate(s, locate=locate, sleep=nosleep),
                 ask(("weights", {"file": "nn.py", "match": "W1 = np.random.randn", "until": "b3 = np.zeros"})))
    assert out["parts"][0]["rect"]["h"] == 20 and "_partial" not in out["parts"][0]
    jumps.clear()
    blind = cl.CodeLocate(s, locate=lambda p, n: {"rect": None, "reason": "unavailable"}, sleep=nosleep)
    out = answer(blind, ask(("input", {"file": "nn.py", "match": "X = np.linspace"}), reveal="input"))
    assert jumps == [] and out["parts"][0]["reason"] == "unavailable"


def test_step_fields_drops_what_the_contract_would_refuse():
    """The app echoes each anchor back in code.locate: a part the contract refuses never reaches step.started."""
    step = {"diagram_parts": [
        {"id": "x" * 50, "label": "Too long an id", "note": ""},
        {"id": "a", "label": "Anchor", "note": "n", "code": {"file": "nn.py", "match": "", "lines": 30}},
        {"id": "r", "label": "Region", "note": "n", "region": {"x": "left"}},
        {"id": "ok", "label": "Fine", "note": "n", "element": "layer:0", "code": {"file": "nn.py", "match": "X ="}},
    ]}
    parts = cl.step_fields(step)["diagramParts"]
    assert [p["id"] for p in parts] == ["a", "r", "ok"]
    assert "code" not in parts[0] and "region" not in parts[1] and parts[2]["code"]["match"] == "X ="


def test_step_started_carries_the_nn_lessons_parts_and_focus(rig):  # noqa: F811
    """session._step_started_payload puts the step's parts and focus on step.started (deleting that one line would
    remove the whole map with every other test green)."""
    graph = json.loads((ROOT / "demo/cache/lessons/text-nn-from-scratch.json").read_text())
    nn3 = next(s for s in graph["steps"] if s["id"] == "nn3")
    p = rig.s._step_started_payload(nn3)
    assert [x["id"] for x in p["diagramParts"]] == ["input", "hidden1", "weights", "hidden2", "output", "update", "loss"]
    assert p["diagramFocus"] == ["weights", "update", "loss"]
    plain = rig.s._step_started_payload({"id": "s1", "title": "t", "instructions": "Type it."})
    assert "diagramParts" not in plain and "diagramFocus" not in plain


def test_the_stage_scenario_validates_against_the_contract():
    """app/mock/scenarios/architecture-map.json (the browser stage's NN lesson with code.located answers): every message is
    a valid engine event, every trigger names a segment, and its parts are the lesson's own (labels, notes, anchors)."""
    from shared.contracts import events

    s = json.loads((ROOT / "app/mock/scenarios/architecture-map.json").read_text())
    for key, seg in s["on"].items():
        assert seg in s["segments"], key
    graph = json.loads((ROOT / "demo/cache/lessons/text-nn-from-scratch.json").read_text())
    own = {st["id"]: cl.step_fields(st) for st in graph["steps"]}
    for seg, items in s["segments"].items():
        for it in items:
            if "goto" in it:
                assert it["goto"] in s["segments"], seg
            if "type" not in it:
                continue
            events.engine_message(it["type"], it.get("payload"))
            if it["type"] == "step.started" and it["payload"].get("diagramParts"):
                p = it["payload"]
                assert p["diagramParts"] == own[p["stepId"]]["diagramParts"], seg
                assert p.get("diagramFocus") == own[p["stepId"]].get("diagramFocus"), seg

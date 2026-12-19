"""Open in Blender (Nov 24): a Blender lesson's setup card opens donut.blend in the learner's Blender, the miyagi
bridge loaded. Offline and launch-free: a strict contract-validating hub, a fake Workspace runner (nothing opens),
a fake headless runner for the new scene, fake bridge answers, and subprocess.Popen patched to raise."""
from __future__ import annotations

import asyncio
import subprocess
import types
from pathlib import Path

import pytest

from server.orchestrator import open_in_app as O
from server.orchestrator import setup_apps
from server.orchestrator import workspace as wsmod
from server.orchestrator.tests.test_session import Rig, run
from server.orchestrator.workspace import Workspace
from server.workspace import blender
from server.workspace import blender_ext as bx

EXE = "/Applications/Blender.app/Contents/MacOS/Blender"
BLEND_BYTES = b"BLENDER-v405" + b"\0" * 64


def blender_row(ok: bool = True) -> dict:
    return {"tool": "blender", "label": "Blender", "kind": "app", "needed": True, "why": "Used to model the donut.",
            "min_version": "", "installed": ok, "ok": ok, "version": "5.3.0" if ok else "", "binary": "",
            "where": "/Applications/Blender.app" if ok else "",
            "install": {"method": "brew_cask", "command": "brew install --cask blender", "url": ""}}


def autocad_row() -> dict:
    return {"tool": "autocad", "label": "AutoCAD", "kind": "app", "needed": True, "why": "Used to draw the car.",
            "min_version": "", "installed": True, "ok": True, "version": "25.0", "binary": "",
            "where": "/Applications/Autodesk/AutoCAD 2025/AutoCAD 2025.app",
            "install": {"method": "download", "command": "", "url": "https://www.autodesk.com/products/autocad/free-trial"}}


def graph(*, tool: str = "blender", mode: str | None = None, steps: list[dict] | None = None) -> dict:
    label = {"blender": "Blender", "autocad": "AutoCAD"}.get(tool, tool)
    lesson = {"id": f"lesson-{tool}-donut", "title": f"{label} donut for beginners", "goal": "make a donut",
              "libraries": {}, "app": {"tool": tool, "label": label}}
    if mode:
        lesson["mode"] = mode
    if steps is None:
        steps = [
            {"id": "s1", "index": 1, "title": "Look around", "instructions": "Orbit the view with the middle mouse.",
             "checks": [], "targets": [], "explanations": [], "hints": [], "common_mistakes": []},
            {"id": "s2", "index": 2, "title": "Save the scene", "file": "donut.blend",
             "instructions": "Save the file as donut.blend in the lesson folder.",
             "checks": [{"id": "c1", "type": "file_contains", "label": "saved", "file": "donut.scene.json",
                         "pattern": "Cube"}],
             "targets": [], "explanations": [], "hints": [], "common_mistakes": []},
        ]
    return {"lesson": lesson, "sources": [], "steps": steps}


class Fakes:
    """What the act() tests control: bridge answers, the 'Blender without the bridge' seam, the create runner and
    the workspace launcher."""

    def __init__(self) -> None:
        self.instances: list[dict] = []
        self.unbridged = False
        self.create_calls: list[list[str]] = []
        self.create_code = 0
        self.create_data: bytes | None = BLEND_BYTES
        self.launched: list[list[str]] = []
        self.launch_ok = True

    def create(self, argv: list[str], timeout: float) -> int:
        self.create_calls.append(list(argv))
        if self.create_data is not None:
            Path(argv[-1]).write_bytes(self.create_data)
        return self.create_code

    def run(self, argv: list[str]) -> bool:
        self.launched.append(list(argv))
        return self.launch_ok


@pytest.fixture(autouse=True)
def no_launch(monkeypatch):
    """Nothing in this file may start a process: Popen raises, and the headless runner is always a fake."""
    def popen(*a, **k):
        raise AssertionError("subprocess.Popen called in an open_in_app test")

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(blender, "run_blender", lambda argv, timeout: (_ for _ in ()).throw(
        AssertionError("the real headless runner was called")))


@pytest.fixture
def fakes(monkeypatch):
    f = Fakes()
    monkeypatch.setattr(blender, "run_blender", f.create)
    monkeypatch.setattr(blender, "find_blender", lambda: EXE)
    monkeypatch.setattr(bx, "instances", lambda timeout=bx.TIMEOUT_S: list(f.instances))
    monkeypatch.setattr(O, "running_without_bridge", lambda found: f.unbridged)
    monkeypatch.setattr(O, "WATCH_POLL_S", 0.01)
    return f


@pytest.fixture
def rig(tmp_path, monkeypatch, fakes):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.setattr("server.workspace.editor.editor_id", lambda: "vscode")
    rows = {"items": [blender_row()]}
    monkeypatch.setattr(wsmod, "requirements", lambda g, folder: [dict(r) for r in rows["items"]])
    monkeypatch.setattr(wsmod, "find_resources", lambda g: [])
    r = Rig(tmp_path)
    r.rows = rows
    r.fakes = fakes
    r.s.workspace = Workspace(enabled=True, runner=fakes.run)
    return r


async def _load(rig, g: dict) -> list[dict]:
    await rig.s.load_graph(g)
    for _ in range(3):
        await rig.settle()
        await asyncio.sleep(0.02)
    return [c for c in rig.of("card") if c.get("kind") == "setup"]


def _words(text: str) -> int:
    return len((text or "").split())


def _blend(rig) -> Path:
    return Path(rig.s.workdir).resolve() / "donut.blend"


# ------------------------------------------------------------------ the offer (acceptance 2)
@pytest.mark.parametrize("mode", [None, "lesson"], ids=["video", "lesson-mode"])
def test_blender_lesson_offers_open_in_blender(rig, mode):
    cards = run(_load(rig, graph(mode=mode)))
    offers = [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert len(offers) == 1, cards
    card = offers[0]
    assert card["actions"] == ["open_in_app"]
    assert card["setup"]["actionLabels"] == {"open_in_app": "Open in Blender"}
    assert card["setup"]["holdVideo"] is False
    assert card["title"] == "Blender is ready" and card["body"] == "Open donut.blend in Blender?"
    assert _words(card["title"]) <= 12 and _words(card["body"]) <= 12
    assert [it["tool"] for it in card["setup"]["items"]] == ["blender"]
    assert card["setup"]["editorNeeded"] is False
    # an offer only: Blender never opens by itself (lesson mode opens VS Code, through the same fake runner)
    assert not [a for a in rig.fakes.launched if a[:1] == [EXE]] and rig.fakes.create_calls == []


def test_offer_from_a_scene_check_when_no_step_names_a_blend(rig):
    g = graph(steps=[{"id": "s1", "index": 1, "title": "Add a torus", "instructions": "Add a torus.",
                      "checks": [{"id": "c1", "type": "file_contains", "label": "torus", "file": "ring.scene.json",
                                  "pattern": "Torus"}],
                      "targets": [], "explanations": [], "hints": [], "common_mistakes": []}])
    card = run(_load(rig, g))[-1]
    assert card["actions"] == ["open_in_app"] and card["body"] == "Open ring.blend in Blender?"


@pytest.mark.parametrize("mode", [None, "lesson"], ids=["video", "lesson-mode"])
def test_autocad_lesson_keeps_the_old_note(rig, mode):
    rig.rows["items"] = [autocad_row()]
    cards = run(_load(rig, graph(tool="autocad", mode=mode)))
    assert not [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    if mode is None:
        assert cards[-1]["title"] == "AutoCAD is ready" and cards[-1]["actions"] == []


def test_blender_lesson_without_a_known_stem_keeps_the_old_note(rig):
    g = graph(steps=[{"id": "s1", "index": 1, "title": "Look around", "instructions": "Orbit the view.",
                      "checks": [], "targets": [], "explanations": [], "hints": [], "common_mistakes": []}])
    cards = run(_load(rig, g))
    assert not [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert cards[-1]["title"] == "Blender is ready" and cards[-1]["actions"] == []
    assert "dismissAfterMs" in cards[-1]


def test_code_lesson_gets_no_open_in_app():
    class S:
        graph = types.MappingProxyType({"lesson": {"title": "numpy"}, "steps": [{"id": "s1", "file": "nn.py"}]})
        workdir = "/tmp"
        workspace = Workspace(enabled=True, runner=lambda argv: True)

    assert O.blend_path(S()) is None and O.open_card(S(), [blender_row()]) is None


def test_no_blender_found_means_no_offer(rig, monkeypatch):
    rig.rows["items"] = [{**blender_row(ok=False), "haveIt": True}]  # not missing, but not found on this Mac
    monkeypatch.setattr(blender, "find_blender", lambda: None)
    cards = run(_load(rig, graph()))
    assert not [c for c in cards if "open_in_app" in (c.get("actions") or [])]


def test_workspace_off_means_no_offer(rig):
    rig.s.workspace = Workspace(enabled=False, runner=rig.fakes.run)
    run(rig.s.load_graph(graph()))
    assert O.open_card(rig.s, [blender_row()]) is None


def test_flag_off_returns_the_old_note(rig, monkeypatch):
    monkeypatch.setattr(O, "APP_RENDERS_OPEN_IN_APP", False)
    cards = run(_load(rig, graph()))
    assert cards[-1]["title"] == "Blender is ready" and cards[-1]["actions"] == []
    assert O.offer_card(rig.s, [blender_row()]) == setup_apps.note_card("Blender is ready")
    assert O.open_card(rig.s, [blender_row()]) is None


def test_long_names_keep_the_body_short(rig):
    g = graph()
    g["steps"][1]["file"] = "a b c d e f g h i j k l m.blend"
    run(rig.s.load_graph(g))
    card = O.open_card(rig.s, [blender_row()])
    assert card["body"] == "Open the lesson's scene in Blender?" and _words(card["body"]) <= 12


def test_refresh_after_blender_found_offers_open(rig):
    """setup_apps.refresh with nothing left waiting (Blender just found / installed): the offer, not the note."""
    async def go():
        await rig.s.load_graph(graph())
        await rig.settle()
        rig.s.reqs = [blender_row()]
        rig.s._setup_card = {"kind": "setup", "title": "Set up first", "body": "", "actions": ["install"],
                             "setup": {"items": [{"tool": "blender"}]}}
        await setup_apps.refresh(rig.s, "Blender found")

    run(go())
    card = rig.of("card")[-1]
    assert card["actions"] == ["open_in_app"] and rig.s._setup_card is None


def test_refresh_for_autocad_keeps_the_note(rig):
    async def go():
        await rig.s.load_graph(graph(tool="autocad"))
        await rig.settle()
        rig.s.reqs = [autocad_row()]
        rig.s._setup_card = {"kind": "setup", "title": "x", "body": "", "actions": ["have_it"],
                             "setup": {"items": [{"tool": "autocad"}]}}
        await setup_apps.refresh(rig.s, "AutoCAD found")

    run(go())
    card = rig.of("card")[-1]
    assert card["title"] == "AutoCAD found" and card["actions"] == [] and card["dismissAfterMs"] == setup_apps.NOTE_MS


def test_install_settled_offers_open(rig, monkeypatch):
    """Blender installed from the setup card, nothing left: Open in Blender instead of "Blender installed"."""
    rig.rows["items"] = [blender_row(ok=False)]
    monkeypatch.setattr(wsmod, "install", lambda item, wd, on_line: {"ok": True, "version": "5.3.0"})

    async def go():
        await _load(rig, graph())
        rig.rows["items"] = [blender_row()]
        await rig.s.action("install", "blender")
        for _ in range(3):
            await rig.settle()
            await asyncio.sleep(0.02)

    run(go())
    card = [c for c in rig.of("card") if c.get("kind") == "setup"][-1]
    assert card["actions"] == ["open_in_app"]


# ------------------------------------------------------------------ path safety (acceptance 6)
@pytest.mark.parametrize("raw", ["../x.blend", "/abs/x.blend", "a/b.blend", "a\\b.blend", "~/x.blend", ".blend",
                                 ".hidden.blend", "x$.blend", "..blend", "x.blend\n/etc"])
def test_unsafe_step_files_never_resolve(rig, raw):
    g = graph()
    g["steps"][1]["file"] = raw
    g["steps"][1]["checks"] = []
    run(rig.s.load_graph(g))
    assert O.safe_name(raw, ".blend") is None
    assert O.blend_path(rig.s) is None


@pytest.mark.parametrize("raw", ["../ring.scene.json", "/abs/ring.scene.json", "a/ring.scene.json"])
def test_unsafe_scene_checks_never_resolve(rig, raw):
    g = graph()
    g["steps"][1].pop("file")
    g["steps"][1]["checks"][0]["file"] = raw
    run(rig.s.load_graph(g))
    assert O.blend_path(rig.s) is None


def test_unsafe_file_is_skipped_for_a_safe_one_inside_the_folder(rig):
    g = graph()
    g["steps"][0]["file"] = "../../outside.blend"
    run(rig.s.load_graph(g))
    p = O.blend_path(rig.s)
    assert p == _blend(rig) and p.is_relative_to(Path(rig.s.workdir).resolve())


def test_symlink_out_of_the_lesson_folder_is_refused(rig, tmp_path_factory):
    run(rig.s.load_graph(graph()))
    outside = tmp_path_factory.mktemp("outside") / "elsewhere.blend"
    outside.write_bytes(BLEND_BYTES)
    Path(rig.s.workdir).mkdir(parents=True, exist_ok=True)
    (Path(rig.s.workdir) / "donut.blend").symlink_to(outside)
    assert O.blend_path(rig.s) is None


def test_safe_names():
    assert O.safe_name("donut.blend", ".blend") == "donut.blend"
    assert O.safe_name(" My Donut_v2.blend ", ".blend") == "My Donut_v2.blend"
    assert O.safe_name("donut.scene.json", ".scene.json") == "donut.scene.json"
    assert O.safe_name("donut.obj", ".blend") is None and O.safe_name(None, ".blend") is None


# ------------------------------------------------------------------ the button (acceptance 3, 4, 5, 7)
async def _press(rig, *texts):
    for t in texts:
        await rig.s.action("open_in_app", t)
    await rig.settle()


def _loaded(rig, g=None):
    run(_load(rig, g or graph()))
    return _blend(rig)


def test_press_creates_the_scene_then_launches_with_the_bridge(rig):
    path = _loaded(rig)
    assert not path.exists()
    run(_press(rig, None))
    f = rig.fakes
    assert len(f.create_calls) == 1
    argv = f.create_calls[0]
    for flag in ("--background", "--factory-startup", "--disable-autoexec"):
        assert flag in argv
    tmp = Path(argv[-1])
    assert tmp.parent == path.parent and tmp != path and not tmp.exists()  # the temp was os.replaced, none left
    assert path.read_bytes() == BLEND_BYTES
    assert f.launched == [[EXE, str(path), "--python", str(bx.BRIDGE_START)]]
    assert bx.BRIDGE_START == Path(__file__).resolve().parents[3] / "blender-addon" / "start_bridge.py"
    note = rig.of("card")[-1]
    assert note["title"] == "Opening donut.blend in Blender" and note["actions"] == [] and _words(note["title"]) <= 12


def test_zero_byte_scene_is_created_the_same_way(rig):
    path = _loaded(rig)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch()
    run(_press(rig, None))
    assert len(rig.fakes.create_calls) == 1 and path.read_bytes() == BLEND_BYTES
    assert len(rig.fakes.launched) == 1


def test_saved_scene_is_never_rewritten(rig):
    path = _loaded(rig)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"BLENDER learner's own")
    run(_press(rig, "blender"))
    assert rig.fakes.create_calls == [] and path.read_bytes() == b"BLENDER learner's own"
    assert rig.fakes.launched == [[EXE, str(path), "--python", str(bx.BRIDGE_START)]]


def test_already_open_in_blender_means_no_create_no_launch(rig):
    path = _loaded(rig)
    rig.fakes.instances = [{"app": "blender", "port": 8801, "pid": 4242, "file": str(path)}]
    run(_press(rig, None))
    assert rig.fakes.create_calls == [] and rig.fakes.launched == [] and not path.exists()
    note = rig.of("card")[-1]
    assert note["title"] == "Already open in Blender" and note["dismissAfterMs"] and _words(note["title"]) <= 12


def test_blender_without_the_bridge_says_quit_first(rig):
    _loaded(rig)
    rig.fakes.unbridged = True
    run(_press(rig, None))
    assert rig.fakes.launched == [] and rig.fakes.create_calls == []
    assert rig.of("card")[-1]["title"] == "Quit Blender, then press Open in Blender again."


def test_running_without_bridge_seam(monkeypatch):
    real = O.running_without_bridge
    monkeypatch.setattr(O, "_running_pids", list)
    assert real([]) is False
    monkeypatch.setattr(O, "_running_pids", lambda: [10])
    assert real([]) is True
    assert real([{"pid": 10}]) is False  # that Blender has the bridge
    assert real([{"pid": 11}]) is True
    assert real([{"port": 8801}]) is False  # an older bridge without a pid: counted, not guessed


def test_two_presses_within_the_grace_launch_once(rig):
    _loaded(rig)
    run(_press(rig, None, None))
    assert len(rig.fakes.launched) == 1
    assert rig.of("card")[-1]["title"] == "Blender is opening. Give it a moment."
    rig.clock.t += O.LAUNCH_GRACE_S + 1  # after the grace (Blender never answered): a press launches again
    run(_press(rig, None))
    assert len(rig.fakes.launched) == 2


def test_concurrent_presses_launch_once(rig):
    _loaded(rig)

    async def go():
        await asyncio.gather(O.act(rig.s, None), O.act(rig.s, None), O.act(rig.s, "blender"))
        await rig.settle()

    run(go())
    assert len(rig.fakes.launched) == 1 and len(rig.fakes.create_calls) == 1


@pytest.mark.parametrize("case", ["rc1", "no-output"])
def test_create_failure_means_no_launch_and_one_short_card(rig, case):
    path = _loaded(rig)
    if case == "rc1":
        rig.fakes.create_code = 1
    else:
        rig.fakes.create_data = None
    mark = rig.mark()
    run(_press(rig, None))
    assert len(rig.fakes.create_calls) == 1 and rig.fakes.launched == [] and not path.exists()
    cards = [e["payload"] for e in rig.since(mark) if e["type"] == "card"]
    assert len(cards) == 1 and cards[0]["title"] == "Couldn't make the scene file. Try again."
    assert _words(cards[0]["title"]) <= 12
    assert not [p for p in path.parent.glob(".donut.*")]


def test_launch_failure_is_one_short_card(rig):
    _loaded(rig)
    rig.fakes.launch_ok = False
    mark = rig.mark()
    run(_press(rig, None))
    cards = [e["payload"] for e in rig.since(mark) if e["type"] == "card"]
    assert [c["title"] for c in cards] == ["Couldn't start Blender. Try again."]
    assert O._state(rig.s)["launched"] == {}  # a failed launch holds no grace: the next press tries again


def test_no_blender_found_on_press(rig, monkeypatch):
    _loaded(rig)
    monkeypatch.setattr(blender, "find_blender", lambda: None)
    run(_press(rig, None))
    assert rig.fakes.launched == [] and rig.of("card")[-1]["title"] == "Blender isn't on this Mac yet."


def test_too_old_blender_is_never_launched(rig, monkeypatch):
    # Nov 28: the bridge and the dumper need Blender 4.2+; an older one gets one plain line, no launch, no scene made
    _loaded(rig)
    monkeypatch.setattr(blender, "version", lambda exe=None: (3, 6))
    run(_press(rig, None))
    title = rig.of("card")[-1]["title"]
    assert title == "Update Blender to 4.2 or newer, then try again." and _words(title) <= O.MAX_WORDS
    assert rig.fakes.launched == [] and rig.fakes.create_calls == []
    monkeypatch.setattr(blender, "version", lambda exe=None: None)  # unknown version (no bundle): allowed
    run(_press(rig, None))
    assert len(rig.fakes.launched) == 1


def test_already_open_wins_over_an_old_install(rig, monkeypatch):
    # an old 3.6 install is what find_blender picks, but the lesson is already open in a newer Blender with the bridge
    _loaded(rig)
    monkeypatch.setattr(blender, "version", lambda exe=None: (3, 6))
    rig.fakes.instances = [{"app": "blender", "port": 8801, "file": str(O.blend_path(rig.s))}]
    run(_press(rig, None))
    assert rig.of("card")[-1]["title"] == "Already open in Blender" and rig.fakes.launched == []


def test_other_app_or_no_scene_never_launches(rig):
    _loaded(rig)
    run(_press(rig, "autocad"))
    assert rig.of("card")[-1]["title"] == "Only this lesson's app opens from here."
    run(rig.s.load_graph(graph(tool="autocad")))
    run(_press(rig, None))
    assert rig.of("card")[-1]["title"] == "This lesson has no Blender scene to open."
    assert rig.fakes.launched == [] and rig.fakes.create_calls == []


def test_missing_bridge_start_launches_without_the_python_pair(rig, monkeypatch, tmp_path, caplog):
    path = _loaded(rig)
    monkeypatch.setattr(bx, "BRIDGE_START", tmp_path / "gone" / "start_bridge.py")
    with caplog.at_level("WARNING", logger="orchestrator.open_in_app"):
        run(_press(rig, None))
    assert rig.fakes.launched == [[EXE, str(path)]]
    assert any("start_bridge.py" in r.getMessage() and "missing" in r.getMessage() for r in caplog.records)


def test_a_launch_without_the_bridge_never_says_it_didnt_connect(rig, monkeypatch, tmp_path):
    """No start_bridge.py (blender-addon not bundled): no bridge can ever answer, so no "didn't connect" (whose Try
    again only says Quit first) and no "closed right away" when the learner quits it. The opening note stands."""
    path = _loaded(rig)
    monkeypatch.setattr(bx, "BRIDGE_START", tmp_path / "gone" / "start_bridge.py")
    monkeypatch.setattr(O, "WATCH_S", 0.03)
    monkeypatch.setattr(O, "WATCH_LATE_S", 0.05)
    proc = FakeProc(code=None)
    _starter(rig, proc)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        await asyncio.sleep(0.05)
        proc.code = 0  # the learner quits Blender
        await asyncio.sleep(0.1)
        await rig.settle()

    run(go())
    assert rig.fakes.launched == [[EXE, str(path)]]
    titles = [c.get("title") for c in rig.of("card")]
    assert O.NO_BRIDGE not in titles and O.CLOSED not in titles, titles
    assert titles[-1] == "Opening donut.blend in Blender", titles
    assert not any(_is_retry(c) for c in rig.of("card"))


def test_act_never_raises(rig, monkeypatch):
    _loaded(rig)

    def boom(*a, **k):
        raise RuntimeError("bridge exploded")

    monkeypatch.setattr(bx, "instances", boom)
    monkeypatch.setattr(O, "running_without_bridge", boom)
    run(_press(rig, None))
    assert rig.fakes.launched == [] and rig.of("card")[-1]["title"] == "Couldn't start Blender. Try again."


# ------------------------------------------------------------------ after the launch (acceptance 8)
def _coach_calls(monkeypatch):
    calls = []

    async def on_step(s, gen, step):
        calls.append((gen, step["id"]))

    from server.orchestrator import onscreen_coach

    monkeypatch.setattr(onscreen_coach, "on_step", on_step)
    monkeypatch.setattr(onscreen_coach, "is_app_lesson", lambda s: True)
    return calls


def test_bridge_answer_spawns_the_coach_once_for_the_current_step(rig, monkeypatch):
    path = _loaded(rig)
    calls = _coach_calls(monkeypatch)  # after the load: the step start's own on_step is not ours

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        gen, step = rig.s.step_gen, rig.s.step
        await asyncio.sleep(0.05)  # no bridge yet: nothing
        assert calls == []
        rig.fakes.instances = [{"app": "blender", "port": 8801, "pid": 1, "file": str(path)}]
        assert await O._state(rig.s)["watch"] is True
        await rig.settle()
        return gen, step["id"]

    expected = run(go())
    assert calls == [expected]


def test_no_coach_when_the_step_changed(rig, monkeypatch):
    path = _loaded(rig)
    calls = _coach_calls(monkeypatch)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        rig.s.step_gen += 1  # the learner moved on before Blender answered
        rig.fakes.instances = [{"app": "blender", "port": 8801, "pid": 1, "file": str(path)}]
        assert await O._state(rig.s)["watch"] is False
        await rig.settle()

    run(go())
    assert calls == []


def test_no_coach_for_another_file(rig, monkeypatch):
    _loaded(rig)
    calls = _coach_calls(monkeypatch)
    monkeypatch.setattr(O, "WATCH_S", 0.05)
    monkeypatch.setattr(O, "WATCH_LATE_S", 0.05)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()  # the press is a task beside the command queue
        rig.fakes.instances = [{"app": "blender", "port": 8801, "pid": 1, "file": "/elsewhere/other.blend"}]
        assert await O._state(rig.s)["watch"] is False

    run(go())
    assert calls == []


# ------------------------------------------------------------------ Open in Excel (Dec 6, integrations)

def excel_row(**kw) -> dict:
    return {"tool": "excel", "label": "Microsoft Excel", "kind": "app", "needed": True, "why": "The budget is made in it.",
            "min_version": "", "installed": True, "ok": True, "version": "16.90", "binary": "", "setupKind": "licensed_app",
            "where": "/Applications/Microsoft Excel.app",
            "install": {"method": "download", "command": "", "url": "https://www.microsoft.com/microsoft-365/excel"}, **kw}


def excel_graph(file: str = "budget.xlsx") -> dict:
    return graph(tool="excel", steps=[
        {"id": "s1", "index": 1, "title": "Type the headers", "file": file, "instructions": "Type them. Save the workbook.",
         "checks": [{"id": "c1", "type": "file_contains", "label": "headers", "file": file, "pattern": r"^A1:\s*Item$"}],
         "targets": [], "explanations": [], "hints": [], "common_mistakes": []}])


def test_excel_lesson_offers_open_in_excel(rig):
    rig.rows["items"] = [excel_row()]
    cards = run(_load(rig, excel_graph()))
    offers = [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert len(offers) == 1, cards
    card = offers[0]
    assert card["title"] == "Excel is ready" and card["body"] == "Open budget.xlsx in Excel?"
    assert card["setup"]["actionLabels"] == {"open_in_app": "Open in Excel"} and card["setup"]["holdVideo"] is False
    assert not (Path(rig.s.workdir) / "budget.xlsx").exists()  # an offer only


def test_no_offer_when_excel_is_missing_or_another_app_was_chosen(rig):
    run(rig.s.load_graph(excel_graph()))
    assert O.open_card(rig.s, [excel_row(installed=False, ok=False)]) is None
    assert O.open_card(rig.s, [excel_row(using="Google Sheets")]) is None
    assert O.open_card(rig.s, []) is None
    assert O.open_card(rig.s, [excel_row(installed=False, ok=False, haveIt=True)]) is not None


def test_open_in_excel_makes_the_workbook_and_opens_it_once(rig, monkeypatch):
    import sys

    from server.checks import sheets

    monkeypatch.setattr(sys, "platform", "darwin")
    rig.rows["items"] = [excel_row()]
    run(_load(rig, excel_graph()))
    rig.fakes.launched.clear()
    run(_press(rig, "excel", "excel"))  # a second press inside the grace: no second Excel
    path = Path(rig.s.workdir).resolve() / "budget.xlsx"
    assert sheets.read_book(path) is not None
    assert rig.fakes.launched == [["open", "-a", "Microsoft Excel", str(path)]]
    notes = [c.get("title") for c in rig.of("card")][-2:]
    assert notes == ["Opening budget.xlsx in Excel", "Excel is opening. Give it a moment."]
    assert all(_words(n) <= 12 for n in notes)


def test_sheet_names_stay_inside_the_lesson_folder(rig):
    run(rig.s.load_graph(excel_graph(file="../escape.xlsx")))
    assert O.sheet_path(rig.s) is None
    assert O.sheet_open_argv("libreoffice", Path("/x/b.ods"), platform="darwin") == ["open", "-a", "LibreOffice", "/x/b.ods"]
    assert O.sheet_open_argv("excel", Path("C:/b.xlsx"), platform="win32")[:3] == ["cmd", "/c", "start"]


# ------------------------------------------------------------------ Open in Godot (Dec 6, integrations)

def godot_row(**kw) -> dict:
    return {"tool": "godot", "label": "Godot", "kind": "app", "needed": True, "why": "The game is made in it.",
            "min_version": "", "installed": True, "ok": True, "version": "4.3", "binary": "", "setupKind": "free_app",
            "where": "/Applications/Godot.app",
            "install": {"method": "brew_cask", "command": "brew install --cask godot", "url": ""}, **kw}


def godot_graph() -> dict:
    g = graph(tool="godot", steps=[
        {"id": "s1", "index": 1, "title": "Add the player", "file": "player.gd",
         "instructions": "Add a CharacterBody2D named Player to main.tscn. Save the scene.",
         "checks": [{"id": "c1", "type": "file_contains", "label": "player", "file": "main.tscn",
                     "pattern": r"node Main/Player: CharacterBody2D"}],
         "targets": [], "explanations": [], "hints": [], "common_mistakes": []}])
    g["lesson"].pop("app")  # a Godot lesson writes .gd code: no lesson.app, its title names Godot
    g["lesson"]["title"] = "Your first Godot game"
    return g


def test_godot_lesson_offers_open_in_godot(rig):
    rig.rows["items"] = [godot_row()]
    cards = run(_load(rig, godot_graph()))
    offers = [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert len(offers) == 1, cards
    assert offers[0]["title"] == "Godot is ready" and offers[0]["setup"]["actionLabels"] == {"open_in_app": "Open in Godot"}
    assert O.open_card(rig.s, [godot_row(installed=False, ok=False)]) is None


def test_open_in_godot_makes_the_project_and_opens_it_once(rig, monkeypatch):
    import sys

    monkeypatch.setattr(sys, "platform", "darwin")
    rig.rows["items"] = [godot_row()]
    run(_load(rig, godot_graph()))
    rig.fakes.launched.clear()
    run(_press(rig, "godot", "godot"))
    folder = Path(rig.s.workdir).expanduser()
    assert 'config/name="Your first Godot game"' in (folder / "project.godot").read_text()
    assert rig.fakes.launched == [["open", "-n", "-a", "Godot", "--args", "--path", str(folder), "-e"]]
    notes = [c.get("body") or c.get("title") for c in rig.of("card")][-2:]
    assert notes == ["Opening the lesson's project in Godot", "Godot is opening. Give it a moment."]


def test_godot_argv_elsewhere():
    assert O.godot_open_argv(Path("/l"), platform="linux", which=lambda n: "/usr/bin/godot4" if n == "godot4" else None) \
        == ["/usr/bin/godot4", "--path", "/l", "-e"]
    assert O.godot_open_argv(Path("/l"), platform="linux", which=lambda n: None) is None


# ------------------------------------------------------------------ RStudio, Arduino IDE, Unity (Dec 6, integrations)

def app_row(tool: str, **kw) -> dict:
    return {"tool": tool, "label": tool, "kind": "app", "needed": True, "why": "The lesson is done in it.",
            "min_version": "", "installed": True, "ok": True, "version": "1", "binary": "", "setupKind": "free_app",
            "where": "/Applications/x.app", "install": {"method": "download", "command": "", "url": ""}, **kw}


def file_graph(file: str, title: str) -> dict:
    g = graph(tool="x", steps=[
        {"id": "s1", "index": 1, "title": "Write it", "file": file, "instructions": "Type it. Save.",
         "checks": [{"id": "c1", "type": "file_contains", "label": "typed", "file": file, "pattern": "x"}],
         "targets": [], "explanations": [], "hints": [], "common_mistakes": []}])
    g["lesson"].pop("app")
    g["lesson"]["title"] = title
    return g


@pytest.mark.parametrize("tool,file,title,made,argv_tail", [
    ("rstudio", "hello.R", "Run your first R script", "hello.R", ["open", "-a", "RStudio"]),
    ("arduino-ide", "Blink.ino", "Blink an LED", "Blink/Blink.ino", ["open", "-a", "Arduino IDE"]),
])
def test_open_in_rstudio_and_arduino(rig, monkeypatch, tool, file, title, made, argv_tail):
    import sys

    monkeypatch.setattr(sys, "platform", "darwin")
    rig.rows["items"] = [app_row(tool)]
    cards = run(_load(rig, file_graph(file, title)))
    offers = [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert len(offers) == 1, cards
    label = O.FILE_APPS[tool]["label"]
    assert offers[0]["title"] == f"{label} is ready" and offers[0]["setup"]["actionLabels"] == {"open_in_app": f"Open in {label}"}
    rig.fakes.launched.clear()
    run(_press(rig, tool))
    path = Path(rig.s.workdir).resolve() / made
    assert path.is_file()
    assert rig.fakes.launched == [[*argv_tail, str(path)]]
    if tool == "arduino-ide":
        assert "void setup()" in path.read_text() and "void loop()" in path.read_text()


def test_unity_creates_or_opens_the_project():
    folder = Path("/l")
    argv = O.file_app_argv("unity", folder / "Assets/Scenes/Main.unity", folder, platform="darwin", editor="/U/Unity")
    assert argv == ["/U/Unity", "-createProject", "/l"]  # no Assets/ + ProjectSettings/ yet
    assert O.file_app_argv("unity", folder, folder, platform="linux", editor=None) is None  # no editor: no button


def test_bare_sketch_and_unity_names_are_found(tmp_path):
    from server.checks import evaluate_step
    from server.checks.evaluator import RunContext

    (tmp_path / "Blink").mkdir()
    (tmp_path / "Blink" / "Blink.ino").write_text("void setup() { pinMode(13, OUTPUT); }\n")
    (tmp_path / "Assets" / "Scenes").mkdir(parents=True)
    (tmp_path / "Assets" / "Scenes" / "Main.unity").write_text("%YAML 1.1\n--- !u!1 &1\nGameObject:\n  m_Name: Player\n")
    step = {"id": "s", "checks": [
        {"id": "a", "type": "file_contains", "file": "Blink.ino", "pattern": r"pinMode\(13"},
        {"id": "b", "type": "file_exists", "file": "Main.unity"},
        {"id": "c", "type": "file_contains", "file": "Main.unity", "pattern": "m_Name: Player"},
        {"id": "d", "type": "file_exists", "file": "Other.unity"}]}
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(tmp_path)))}
    assert got == {"a": "pass", "b": "pass", "c": "pass", "d": "fail"}


# ------------------------------------------------------------------ Open in Chrome (Dec 6, integrations)

def test_web_lesson_opens_miyagis_chrome(rig, monkeypatch, tmp_path):
    from server.workspace import browser_state

    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    monkeypatch.setattr(browser_state, "chrome_paths", lambda: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"])
    rig.rows["items"] = []
    g = file_graph("index.html", "Build your first web page")
    g["lesson"]["mode"] = "lesson"  # a "Just teach me" lesson: nothing missing, the open card is offered
    cards = run(_load(rig, g))
    offers = [c for c in cards if "open_in_app" in (c.get("actions") or [])]
    assert len(offers) == 1 and offers[0]["setup"]["actionLabels"] == {"open_in_app": "Open in Chrome"}, cards
    rig.fakes.launched.clear()
    run(_press(rig, "chrome"))
    page = Path(rig.s.workdir).resolve() / "index.html"
    argv = rig.fakes.launched[-1]
    assert page.is_file() and argv[-1] == page.as_uri()
    assert any(a.startswith("--user-data-dir=") and a.endswith("chrome-profile") for a in argv)  # never the usual profile


def test_dev_server_url_and_no_chrome():
    s = types.SimpleNamespace(graph={"steps": [{"id": "s", "file": "src/App.jsx", "run_command": "npm run dev"}]}, workdir="/l")
    assert O.web_lesson(s) == "http://localhost:5173/"
    s.graph["steps"][0]["file"] = "app.py"
    assert O.web_lesson(s) is None


# ------------------------------------------------------------------ every press ends in a clear state (Dec 19)
class FakeProc:
    """What Workspace.start hands back: poll() None while it runs, the exit code once it stopped."""

    def __init__(self, code: int | None = None) -> None:
        self.code = code

    def poll(self) -> int | None:
        return self.code

    def wait(self, timeout: float | None = None) -> int:
        if self.code is None:
            raise subprocess.TimeoutExpired("open", timeout or 0)
        return self.code


def _starter(rig, proc: FakeProc):
    """Workspace.start for a test: records the argv like the runner does, hands back proc."""
    def start(argv):
        rig.fakes.launched.append(list(argv))
        return proc

    rig.s.workspace.start = start


def _is_retry(card: dict) -> bool:
    return card.get("actions") == ["open_in_app"] and (card.get("setup") or {}).get("actionLabels") == \
        {"open_in_app": "Try again"} and not card.get("dismissAfterMs")


def test_no_bridge_in_time_says_so_with_try_again(rig, monkeypatch):
    _loaded(rig)
    monkeypatch.setattr(O, "WATCH_S", 0.05)
    monkeypatch.setattr(O, "WATCH_LATE_S", 0.1)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        assert await O._state(rig.s)["watch"] is False

    run(go())
    card = rig.of("card")[-1]
    assert card["title"] == "Blender didn't connect" and _is_retry(card), card
    assert all(_words(card[k]) <= O.MAX_WORDS for k in ("title", "body"))
    run(_press(rig, None))  # Try again launches again: the grace ended with the watch
    assert len(rig.fakes.launched) == 2


def test_a_late_bridge_after_the_card_still_connects(rig, monkeypatch):
    path = _loaded(rig)
    calls = _coach_calls(monkeypatch)
    monkeypatch.setattr(O, "WATCH_S", 0.03)
    monkeypatch.setattr(O, "WATCH_LATE_S", 5.0)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        await asyncio.sleep(0.1)
        assert rig.of("card")[-1]["title"] == "Blender didn't connect"
        rig.fakes.instances = [{"app": "blender", "port": 8801, "pid": 1, "file": str(path)}]
        assert await O._state(rig.s)["watch"] is True
        await rig.settle()

    run(go())
    assert rig.of("card")[-1]["title"] == "Blender is connected" and len(calls) == 1


def test_blender_that_closes_right_away_says_so(rig, monkeypatch):
    _loaded(rig)
    proc = FakeProc(code=None)
    _starter(rig, proc)

    async def go():
        await rig.s.action("open_in_app")
        await rig.settle()
        proc.code = 9  # Gatekeeper killed it, or the app is damaged
        assert await O._state(rig.s)["watch"] is False

    run(go())
    card = rig.of("card")[-1]
    assert card["title"] == "Blender closed right away" and _is_retry(card), card
    assert "Applications" in card["body"] and _words(card["body"]) <= O.MAX_WORDS
    assert O._state(rig.s)["launched"] == {}  # Try again launches again


def test_launch_and_create_failures_offer_try_again(rig):
    path = _loaded(rig)
    rig.fakes.launch_ok = False
    run(_press(rig, None))
    assert _is_retry(rig.of("card")[-1])
    path.unlink()
    rig.fakes.launch_ok, rig.fakes.create_code = True, 1
    run(_press(rig, None))
    assert rig.of("card")[-1]["title"] == O.CREATE_FAILED and _is_retry(rig.of("card")[-1])


def test_a_slow_scene_create_never_blocks_other_commands(rig, monkeypatch):
    import threading

    _loaded(rig)
    go_on = threading.Event()

    def slow_create(argv, timeout):
        go_on.wait(5)
        Path(argv[-1]).write_bytes(BLEND_BYTES)
        return 0

    monkeypatch.setattr(blender, "run_blender", slow_create)

    async def go():
        await asyncio.wait_for(rig.s.action("open_in_app"), 1.0)  # returns at once: the open is a task
        await asyncio.wait_for(rig.s.action("open_in_app"), 1.0)  # a double press joins the same lock
        launched_meanwhile = list(rig.fakes.launched)
        go_on.set()
        await rig.settle()
        return launched_meanwhile

    assert run(go()) == []
    assert len(rig.fakes.launched) == 1
    assert rig.of("card")[-1]["title"] == "Blender is opening. Give it a moment."


def test_excel_that_cannot_open_says_so_with_try_again(rig, monkeypatch):
    import sys

    monkeypatch.setattr(sys, "platform", "darwin")
    rig.rows["items"] = [excel_row()]
    run(_load(rig, excel_graph()))
    _starter(rig, FakeProc(code=1))  # `open -a "Microsoft Excel"`: Unable to find application
    run(_press(rig, "excel"))
    card = rig.of("card")[-1]
    assert card["title"] == "Couldn't open Excel" and _is_retry(card), card
    assert _words(card["body"]) <= O.MAX_WORDS
    assert O._state(rig.s)["launched"] == {}
    _starter(rig, FakeProc(code=0))
    run(_press(rig, "excel"))
    note = rig.of("card")[-1]
    assert note["title"] == "Opening budget.xlsx in Excel" and "⌘S" in note["body"]


# ------------------------------------------------------------------ every other app ends in a clear state too (Dec 19)
# Godot, RStudio, Arduino, Unity and Chrome: a launcher that hands off (`open`, xdg-open) is read for its exit code;
# an app started directly (Unity, Chrome) is watched for an early exit; Chrome's DevTools port is its connection signal.

def _mac(monkeypatch):
    import sys

    monkeypatch.setattr(sys, "platform", "darwin")


@pytest.mark.parametrize("tool,file,title,word", [
    ("rstudio", "hello.R", "Run your first R script", "RStudio"),
    ("arduino-ide", "Blink.ino", "Blink an LED", "Arduino IDE"),
])
def test_file_app_that_cannot_open_says_so_with_try_again(rig, monkeypatch, tool, file, title, word):
    _mac(monkeypatch)
    rig.rows["items"] = [app_row(tool)]
    run(_load(rig, file_graph(file, title)))
    _starter(rig, FakeProc(code=1))  # `open -a RStudio`: Unable to find application
    run(_press(rig, tool))
    card = rig.of("card")[-1]
    assert card["title"] == f"Couldn't open {word}" and _is_retry(card), card
    assert all(_words(card[k]) <= O.MAX_WORDS for k in ("title", "body"))
    assert O._state(rig.s)["launched"] == {}  # Try again opens again, no "give it a moment"
    _starter(rig, FakeProc(code=0))
    run(_press(rig, tool))
    assert rig.of("card")[-1]["title"].startswith("Opening ")


def test_godot_that_cannot_open_says_so_with_try_again(rig, monkeypatch):
    _mac(monkeypatch)
    rig.rows["items"] = [godot_row()]
    run(_load(rig, godot_graph()))
    _starter(rig, FakeProc(code=1))
    run(_press(rig, "godot"))
    card = rig.of("card")[-1]
    assert card["title"] == "Couldn't open Godot" and _is_retry(card), card
    assert O._state(rig.s)["launched"] == {}
    _starter(rig, FakeProc(code=0))
    run(_press(rig, "godot"))
    assert rig.of("card")[-1]["title"] == "Opening the lesson's project in Godot"


def test_godot_and_file_app_make_and_launch_failures_offer_try_again(rig, monkeypatch):
    from server.checks import godot

    _mac(monkeypatch)
    rig.rows["items"] = [godot_row()]
    run(_load(rig, godot_graph()))
    monkeypatch.setattr(godot, "new_project", lambda folder, title: None)
    run(_press(rig, "godot"))
    assert rig.of("card")[-1]["title"] == "Couldn't make the Godot project" and _is_retry(rig.of("card")[-1])
    monkeypatch.undo()
    _mac(monkeypatch)
    rig.fakes.launch_ok = False
    run(_press(rig, "godot"))
    assert rig.of("card")[-1]["title"] == "Couldn't start Godot" and _is_retry(rig.of("card")[-1])


def test_file_app_that_cannot_make_its_file_offers_try_again(rig, monkeypatch):
    _mac(monkeypatch)
    rig.rows["items"] = [app_row("rstudio")]
    run(_load(rig, file_graph("hello.R", "Run your first R script")))
    monkeypatch.setattr(Path, "write_text", lambda *a, **k: (_ for _ in ()).throw(OSError("read-only")))
    run(_press(rig, "rstudio"))
    card = rig.of("card")[-1]
    assert card["title"] == "Couldn't make hello.R" and _is_retry(card), card
    assert rig.fakes.launched == []


def _unity(rig, monkeypatch):
    _mac(monkeypatch)
    monkeypatch.setattr(O, "unity_editor", lambda *a, **k: "/U/Unity")
    rig.rows["items"] = [app_row("unity")]
    run(_load(rig, file_graph("Main.unity", "Your first Unity scene")))


def test_unity_that_closes_right_away_says_so(rig, monkeypatch):
    _unity(rig, monkeypatch)
    monkeypatch.setattr(O, "WATCH_S", 5.0)
    proc = FakeProc(code=None)
    _starter(rig, proc)

    async def go():
        await rig.s.action("open_in_app", "unity")
        await rig.settle()
        # the editor keeps running: the note comes at once, never after a wait on its exit
        assert rig.of("card")[-1]["title"] == "Opening the project in Unity"
        proc.code = 3  # no licence, a bad editor install
        assert await O._state(rig.s)["watch"] is False

    run(go())
    card = rig.of("card")[-1]
    assert card["title"] == "Unity closed right away" and _is_retry(card), card
    assert "Unity Hub" in card["body"] and _words(card["body"]) <= O.MAX_WORDS
    assert O._state(rig.s)["launched"] == {}


def test_unity_that_keeps_running_needs_no_card(rig, monkeypatch):
    _unity(rig, monkeypatch)
    monkeypatch.setattr(O, "WATCH_S", 0.05)
    _starter(rig, FakeProc(code=None))

    async def go():
        await rig.s.action("open_in_app", "unity")
        await rig.settle()
        assert await O._state(rig.s)["watch"] is True  # no connection signal: running is as good as it gets

    run(go())
    assert rig.of("card")[-1]["title"] == "Opening the project in Unity"


def _web(rig, monkeypatch, tmp_path, port):
    from server.workspace import browser_state

    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    monkeypatch.setattr(browser_state, "chrome_paths", lambda: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"])
    monkeypatch.setattr(browser_state, "debug_port", lambda: port["value"])
    rig.rows["items"] = []
    g = file_graph("index.html", "Build your first web page")
    g["lesson"]["mode"] = "lesson"
    run(_load(rig, g))


def test_chrome_that_never_answers_says_so_then_connects_late(rig, monkeypatch, tmp_path):
    port = {"value": None}
    _web(rig, monkeypatch, tmp_path, port)
    monkeypatch.setattr(O, "WATCH_S", 0.03)
    monkeypatch.setattr(O, "WATCH_LATE_S", 5.0)
    _starter(rig, FakeProc(code=None))

    async def go():
        await rig.s.action("open_in_app", "chrome")
        await rig.settle()
        await asyncio.sleep(0.1)
        card = rig.of("card")[-1]
        assert card["title"] == "Chrome didn't connect" and _is_retry(card), card
        assert _words(card["body"]) <= O.MAX_WORDS
        port["value"] = 9333
        assert await O._state(rig.s)["watch"] is True

    run(go())
    assert rig.of("card")[-1]["title"] == "Chrome is connected"


def test_chrome_that_hands_off_to_a_running_one_is_fine(rig, monkeypatch, tmp_path):
    port = {"value": None}
    _web(rig, monkeypatch, tmp_path, port)
    monkeypatch.setattr(O, "WATCH_S", 5.0)
    proc = FakeProc(code=None)
    _starter(rig, proc)

    async def go():
        await rig.s.action("open_in_app", "chrome")
        await rig.settle()
        proc.code, port["value"] = 0, 9333  # a second launch on the profile opens a tab in the running one, exits 0
        assert await O._state(rig.s)["watch"] is True

    run(go())
    assert rig.of("card")[-1]["title"] == "Opening your page in miyagi's Chrome"


def test_chrome_that_closes_right_away_says_so(rig, monkeypatch, tmp_path):
    _web(rig, monkeypatch, tmp_path, {"value": None})
    monkeypatch.setattr(O, "WATCH_S", 5.0)
    _starter(rig, FakeProc(code=21))

    async def go():
        await rig.s.action("open_in_app", "chrome")
        await rig.settle()
        assert await O._state(rig.s)["watch"] is False

    run(go())
    card = rig.of("card")[-1]
    assert card["title"] == "Chrome closed right away" and _is_retry(card), card


def test_chrome_launch_failure_offers_try_again(rig, monkeypatch, tmp_path):
    _web(rig, monkeypatch, tmp_path, {"value": None})
    rig.fakes.launch_ok = False
    run(_press(rig, "chrome"))
    card = rig.of("card")[-1]
    assert card["title"] == "Couldn't start Chrome" and _is_retry(card), card


def test_a_crash_in_another_apps_button_names_that_app(rig, monkeypatch):
    _mac(monkeypatch)
    rig.rows["items"] = [godot_row()]
    run(_load(rig, godot_graph()))
    monkeypatch.setattr(O, "godot_open_argv", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    run(_press(rig, "godot"))
    card = rig.of("card")[-1]
    assert card["title"] == "Couldn't start Godot. Try again." and _is_retry(card), card

"""The first lesson, end to end (the start path a new learner takes once onboarding and permissions are done): Home /
Library -> library.start -> lesson.ready -> the app's setup card (VS Code / Blender / Excel) -> the app opens -> step 1
runs -> the learner's work passes it.

Everything above the machine is real: the FastAPI WebSocket (`@app.websocket("/")`), the command queue, the Engine
and LessonSession, the library loader, server.workspace.setup.requirements (its offline fallback, local_requirements),
the setup cards, open_in_app and the real checks. Only the Mac's edges are faked, all by one `Machine`:

    which apps are installed      apps.APP_ROOTS, setup.find_app, editor._app_path, shutil.which
    what Python / pip answer      the setup check's Runner (`python3 --version`, the package probe), best_python
    launching                     the Workspace runner (`code <folder>`, Blender's launch, `xdg-open book.xlsx`)
    Claude                        setup._ask_claude: a canned answer (CLAUDE) or offline (the lesson's own list)
    the Blender bridge            blender_ext.instances: answers once Machine "launched" Blender (unless told not to)
    the lesson .venv build        workspace.ensure_lesson_venv: a sleep, then a .venv/bin/python on disk
    VS Code's companion           POST /vscode/event {type: save} after the test writes the file

Each scenario asserts what the learner sees, in order (`seen`: lesson.ready, step.started, step.passed and the card
titles), and a time budget. Runs on Linux CI in a few seconds: no Mac, no apps, no keys, no network.
How to run it and what each scenario covers: docs/WORKFLOW.md, "The first-lesson harness"."""

from __future__ import annotations

import contextlib
import json
import queue
import shutil
import threading
import time
from pathlib import Path

import pytest

from server.lesson import builder
from server.orchestrator import onscreen_coach
from server.orchestrator import open_in_app as O
from server.orchestrator import session as session_mod
from server.orchestrator import workspace as wsmod
from server.orchestrator.modules import Modules
from server.orchestrator.tests.test_excel_lesson import (
    HEADERS,
    excel_save,
    excel_text_lesson,
)
from server.orchestrator.tests.test_launch_contract import quiet_env  # noqa: F401 (fixture)
from server.orchestrator.tests.test_open_in_app import BLEND_BYTES
from server.orchestrator.tests.test_open_in_app import graph as blender_graph
from server.orchestrator.workspace import Workspace
from server.workspace import apps as appsmod
from server.workspace import blender
from server.workspace import blender_ext as bx
from server.workspace import editor as editormod
from server.workspace import setup as S

REPO = Path(__file__).resolve().parents[3]
CALC = "text-43e26ca1d86c37ed"  # demo/cache/lessons: "Build a Python calculator", a lesson-mode VS Code lesson
BLENDER = "e2e-blender-donut"  # test_open_in_app's donut lesson (donut.blend), saved to the library
EXCEL = "e2e-excel-budget"  # the catalog's "Intro to Excel" lesson as the builder writes it (test_excel_lesson)
CALC_CODE = "\ndef add(a, b):\n    return a + b\n\nprint(add(2, 3))\n"

# app id -> (the .app folder name, its CLI on PATH)
APPS = {"vscode": ("Visual Studio Code", "code"), "blender": ("Blender", None), "excel": ("Microsoft Excel", None)}


class Machine:
    """The learner's Mac, as the engine sees it. install() puts an app in its Applications folder; launch() is the
    Workspace runner (every process miyagi starts for the learner); run() answers the setup check's probes."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.apps = root / "Applications"
        self.apps.mkdir(parents=True)
        self.bindir = root / "bin"
        self.bindir.mkdir()
        self.python = str(self.bindir / "python3.12")
        self.bins: dict[str, str] = {"python3.12": self.python, "python3": self.python}
        self.pkgs: dict[str, str] = {}  # pip name -> version, in the Python the check reads
        self.launched: list[list[str]] = []
        self.bridges: list[dict] = []  # what blender_ext.instances answers
        self.bridge_connects = True  # a launched Blender's bridge answers (False: Blender never connects)
        self.venv_s = 0.0  # how long a lesson .venv takes to build
        self.venvs: list[tuple[str, float, float]] = []  # (folder, started, finished)
        self.coach_looks: list[str] = []
        self.offline = False  # the setup check's Claude call fails for every lesson

    def install(self, tool: str) -> None:
        app, cli = APPS[tool]
        (self.apps / f"{app}.app").mkdir(exist_ok=True)
        if cli:
            self.bins[cli] = str(self.bindir / cli)

    # -- detection
    def which(self, name, *a, **k):
        return self.bins.get(name)

    def find_app(self, bundle_id, name, run=None):
        p = self.apps / f"{name}.app"
        return str(p) if name and p.exists() else None

    def app_path(self, ed: dict) -> str | None:
        p = self.apps / f"{ed['app']}.app"
        return str(p) if p.exists() else None

    def blender_exe(self) -> str | None:
        app = self.apps / "Blender.app"
        return str(app / "Contents" / "MacOS" / "Blender") if app.exists() else None

    def run(self, argv, timeout=None):
        if argv[0] == self.python and "-c" in argv:
            if "version_info" in argv[-1]:
                return 0, "3 12 arm64"
            out = [json.dumps({"i": i, "ok": pip.lower() in self.pkgs, "ver": self.pkgs.get(pip.lower(), ""),
                               "mod": mods[0] if mods else ""})
                   for i, (mods, pip) in enumerate(json.loads(argv[-1]))]
            return 0, "\n".join(out)
        if len(argv) == 2 and argv[1] == "--version":
            return 0, "Python 3.12.4" if argv[0] == self.python else "1.96.0"
        return 127, ""

    # -- launching
    def launch(self, argv) -> bool:
        self.launched.append([str(a) for a in argv])
        exe = self.blender_exe()
        if exe and argv and argv[0] == exe and self.bridge_connects:
            blend = next((a for a in argv if str(a).endswith(".blend")), None)
            self.bridges.append({"app": "blender", "port": 8801, "pid": 4242, "file": str(blend)})
        return True

    def opened(self, needle: str) -> list[list[str]]:
        return [a for a in self.launched if any(needle in x for x in a)]

    def create_blend(self, argv, timeout):  # blender.run_blender: Blender's factory scene, made headless
        Path(argv[-1]).write_bytes(BLEND_BYTES)
        return 0

    def ask_claude(self, graph: dict, client) -> dict:  # setup._ask_claude
        answer = CLAUDE.get(str((graph.get("lesson") or {}).get("id")))
        if answer is None or self.offline:
            raise ConnectionError("offline")
        return json.loads(json.dumps(answer))

    def build_venv(self, folder, python_lesson: bool = False) -> bool:  # wsmod.ensure_lesson_venv
        py = Path(folder) / ".venv" / "bin" / "python"
        if py.exists():  # as the real one: a folder with a .venv is left alone, at once
            return False
        t0 = time.monotonic()
        time.sleep(self.venv_s)
        py.parent.mkdir(parents=True, exist_ok=True)
        py.write_text("#!/bin/sh\n")
        self.venvs.append((str(folder), t0, time.monotonic()))
        return True


def _tool(tool: str, kind: str, why: str) -> dict:
    return {"tool": tool, "kind": kind, "why": why, "needed": True, "min_version": "", "binary": "", "import_name": "",
            "pip_name": "", "brew": "", "brew_cask": False, "url": ""}


# What the setup check's Claude call answers, by lesson id (the shape REQ_SCHEMA asks for); any other lesson: offline
CLAUDE = {"lesson-excel-budget": {"editor": {"needed": False, "why": "all the work happens in Excel."},
                                  "tools": [_tool("excel", "app", "You type the budget in Excel.")]}}


@pytest.fixture
def machine(tmp_path, monkeypatch, quiet_env):  # noqa: F811
    m = Machine(tmp_path / "mac")
    monkeypatch.setattr(appsmod, "APP_ROOTS", [m.apps])
    monkeypatch.setattr(S, "find_app", m.find_app)
    monkeypatch.setattr(editormod, "_app_path", m.app_path)
    monkeypatch.setattr(shutil, "which", m.which)
    monkeypatch.setattr(S, "best_python", lambda compatible=None: m.python)
    monkeypatch.setattr(S, "brew_path", lambda: None)
    monkeypatch.setattr(S, "make_client", lambda: object())  # "has a key"; the call itself fails: the offline list
    monkeypatch.setattr(S, "_ask_claude", m.ask_claude)
    monkeypatch.setattr(wsmod, "requirements", lambda g, folder: S.requirements(g, workdir=folder, run=m.run))
    monkeypatch.setattr(wsmod, "ensure_lesson_venv", m.build_venv)
    monkeypatch.setattr(wsmod, "python_terminal_settings", lambda folder: True)
    monkeypatch.setattr(blender, "find_blender", m.blender_exe)
    monkeypatch.setattr(blender, "run_blender", m.create_blend)
    monkeypatch.setattr(bx, "instances", lambda timeout=bx.TIMEOUT_S: list(m.bridges))
    monkeypatch.setattr(bx, "state", lambda *a, **k: None)  # no HTTP to a bridge port
    monkeypatch.setattr(O, "running_without_bridge", lambda found: False)
    monkeypatch.setattr(O, "WATCH_POLL_S", 0.02)
    monkeypatch.setattr(O, "WATCH_S", 0.6)
    monkeypatch.setattr(session_mod, "NO_EDITOR_POLL_S", 0.0)

    async def on_step(s, gen, step):  # the on-screen coach's look once the bridge answers (a model call when real)
        m.coach_looks.append(step["id"])

    monkeypatch.setattr(onscreen_coach, "on_step", on_step)
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path / "lessons" / "work"))  # under the lessons root (a .venv can build)
    (tmp_path / "lessons" / "work").mkdir(parents=True)
    lib = tmp_path / "library"  # MIYAGI_LIBRARY_DIR (quiet_env)
    lib.mkdir(exist_ok=True)
    shutil.copy(REPO / "demo" / "cache" / "lessons" / f"{CALC}.json", lib / f"{CALC}.json")
    (lib / f"{BLENDER}.json").write_text(json.dumps(blender_graph()), encoding="utf-8")
    (lib / f"{EXCEL}.json").write_text(json.dumps(builder.normalize_checks(excel_text_lesson(), set())), encoding="utf-8")
    return m


class Learner:
    """The app's side of the WebSocket: every message is read on a thread into a queue, so a wait has a deadline
    (TestClient's receive_json blocks forever) and the whole log stays for the sequence asserts."""

    def __init__(self, ws) -> None:
        self.ws, self.q, self.log = ws, queue.Queue(), []
        self.t0 = time.monotonic()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self) -> None:
        with contextlib.suppress(Exception):  # the socket closed
            while True:
                self.q.put((time.monotonic(), self.ws.receive_json()))

    def send(self, type_: str, payload: dict | None = None) -> None:
        self.ws.send_json({"type": type_, "payload": payload or {}})

    def action(self, kind: str, text: str | None = None) -> None:
        self.send("action", {"kind": kind, **({"text": text} if text else {})})

    def until(self, type_: str, pred=lambda p: True, timeout: float = 3.0) -> dict:
        """The next `type_` message whose payload matches pred, within timeout seconds; its payload."""
        end = time.monotonic() + timeout
        while True:
            try:
                t, m = self.q.get(timeout=max(end - time.monotonic(), 0.001))
            except queue.Empty:
                raise AssertionError(f"no {type_} within {timeout} s; the learner saw {seen(self.log)}") from None
            m["t"] = t - self.t0
            self.log.append(m)
            if m["type"] == type_ and pred(m["payload"] or {}):
                return m["payload"]

    def quiet(self, s: float) -> None:
        """Read whatever comes in the next s seconds."""
        end = time.monotonic() + s
        while (left := end - time.monotonic()) > 0:
            try:
                t, m = self.q.get(timeout=left)
            except queue.Empty:
                return
            m["t"] = t - self.t0
            self.log.append(m)

    def at(self, type_: str, pred=lambda p: True) -> float:
        """Seconds from the start press to the first such message."""
        return next(m["t"] for m in self.log if m["type"] == type_ and pred(m["payload"] or {}))


def seen(log: list[dict]) -> list[str]:
    """What the learner sees, in order: the lesson, each step start / pass, each card by its title, the end."""
    out = []
    for m in log:
        p = m["payload"] or {}
        if m["type"] == "lesson.ready":
            out.append("lesson.ready")
        elif m["type"] in ("step.started", "step.passed"):
            out.append(f"{m['type']}:{p.get('stepId')}")
        elif m["type"] == "card":
            out.append(f"card:{p.get('title')}")
        elif m["type"] == "lesson.ended":
            out.append(f"lesson.ended:{p.get('reason')}")
    return out


@contextlib.contextmanager
def first_lesson(monkeypatch, m: Machine, workspace: Workspace | None = None):
    """A fresh engine with the app connected, signed in and past onboarding: (learner, http client, engine)."""
    from fastapi.testclient import TestClient

    from server.orchestrator import main

    eng = main.Engine()
    eng.recorder.enabled = False
    ws = workspace or Workspace(enabled=True, runner=m.launch)
    ws.editor_check = lambda: S.editor_missing_card(run=m.run)  # real windows' "VS Code not found" check, on the Machine
    eng.workspace = eng.session.workspace = ws
    # the real checks and setup; the coach, finder and diagrams would call a model
    eng.session.m = eng.modules = Modules(demo=False, force_stubs="lesson,coach,finder,diagrams")
    monkeypatch.setattr(main, "engine", eng)
    monkeypatch.setattr(main, "host_allowed", lambda _h: True)  # TestClient's Host is "testserver"
    monkeypatch.setattr(main, "ENGINE_TOKEN", None)  # the companion's POST /vscode/event needs no token here
    with TestClient(main.app) as client, client.websocket_connect("/") as sock:
        learner = Learner(sock)
        learner.until("engine.hello")
        learner.until("status", lambda p: p.get("state") == "idle")
        yield learner, client, eng


def _start(L: Learner, lid: str) -> None:
    L.t0 = time.monotonic()
    L.send("library.start", {"id": lid})  # Home's / Library's Start lesson


def _save(client, path: Path, text: str) -> None:
    """The learner types and saves in VS Code: the file on disk, then the companion's save event."""
    path.write_text(text, encoding="utf-8")
    assert client.post("/vscode/event", json={"type": "save", "file": str(path)}).status_code == 200


def _calc_file(eng) -> Path:
    return Path(eng.session.workdir) / "calculator.py"


def _wait(L: Learner, cond, s: float = 2.0) -> bool:
    end = time.monotonic() + s
    while not cond():
        if time.monotonic() > end:
            return False
        L.quiet(0.03)
    return True


# --------------------------------------------------------------------------------------------- a. VS Code, installed
def test_vscode_lesson_opens_the_editor_and_a_correct_edit_passes_step_1(machine, monkeypatch):
    machine.install("vscode")
    with first_lesson(monkeypatch, machine) as (L, client, eng):
        _start(L, CALC)
        ready = L.until("lesson.ready")
        assert ready["lesson"]["mode"] == "lesson" and ready["steps"][0]["id"] == "s1"
        L.until("step.started", lambda p: p["stepId"] == "s1")
        assert eng.session.awaiting_start  # "Before you start": the app's sheet, the learner presses Start
        folder = str(Path(eng.session.workdir))
        assert machine.opened(folder), machine.launched  # VS Code opened on the lesson folder under the sheet
        assert machine.launched[0][0] == machine.bins["code"] and machine.launched[0][-1].endswith("calculator.py")
        L.action("start")
        L.until("status", lambda p: p.get("state") == "watching")
        assert _wait(L, lambda: not eng.session.awaiting_start)
        f = _calc_file(eng)
        _save(client, f, f.read_text(encoding="utf-8") + "\ndef add(a, b):\n    return a - b\n")  # wrong: not yet
        L.quiet(0.3)
        assert "step.passed:s1" not in seen(L.log)
        _save(client, f, f.read_text(encoding="utf-8").replace("a - b", "a + b") + "\nprint(add(2, 3))\n")
        t_save = time.monotonic()
        passed = L.until("step.passed", lambda p: p["stepId"] == "s1", timeout=2.0)
        assert time.monotonic() - t_save < 0.8  # VS Code's save (the companion) or the folder watcher: at once
        assert passed["nextStepId"] == "s2"
    s = seen(L.log)
    assert s == ["lesson.ready", "step.started:s1", "step.passed:s1"], s  # VS Code and Python are here: no setup card
    assert L.at("lesson.ready") < 1.5 and L.at("step.started") < 1.5  # a saved lesson starts at once


# --------------------------------------------------------------------------------------------- b. VS Code missing
def _no_vscode_then_install(L: Learner, eng, machine) -> None:
    _start(L, CALC)
    L.until("lesson.ready")
    card = L.until("card", lambda p: p.get("title") == "VS Code not found")
    assert card["setup"]["editorNeeded"] and card["actions"] == ["install", "skip_setup"]
    assert card["setup"]["items"][0]["install"]["url"].startswith("https://code.visualstudio.com")
    L.until("step.started", lambda p: p["stepId"] == "s1")
    assert machine.launched == []  # nothing opened: no editor to open it in
    machine.install("vscode")  # the learner downloads it from the card and comes back
    # the ~1 s tick looks again and opens the lesson by itself
    assert _wait(L, lambda: machine.opened(str(Path(eng.session.workdir))), 3.0), machine.launched


def test_no_vscode_shows_not_found_then_the_lesson_opens_once_it_is_installed(machine, monkeypatch):
    with first_lesson(monkeypatch, machine) as (L, client, eng):
        _no_vscode_then_install(L, eng, machine)
        L.action("start")
        assert _wait(L, lambda: not eng.session.awaiting_start)
        f = _calc_file(eng)
        _save(client, f, f.read_text(encoding="utf-8") + CALC_CODE)
        L.until("step.passed", lambda p: p["stepId"] == "s1", timeout=2.0)
    s = seen(L.log)
    assert s == ["lesson.ready", "card:VS Code not found", "step.started:s1", "step.passed:s1"], s
    assert L.at("card", lambda p: p.get("title") == "VS Code not found") < 2.0


@pytest.mark.xfail(strict=True, reason="found by this harness, not fixed yet: in a lesson-mode lesson _offer_editor "
                   "clears session._setup_card after the not-found card went out, so _editor_found_check never sends "
                   "'VS Code found' and the app's VS Code sheet stays up after VS Code opened")
def test_installing_vscode_takes_the_not_found_sheet_down(machine, monkeypatch):
    with first_lesson(monkeypatch, machine) as (L, _client, eng):
        _no_vscode_then_install(L, eng, machine)
        L.quiet(0.3)
    assert "card:VS Code found" in seen(L.log), seen(L.log)


# --------------------------------------------------------------------------------------------- c. Blender
def _open_blender(L: Learner, eng) -> Path:
    _start(L, BLENDER)
    L.until("lesson.ready")
    L.until("step.started", lambda p: p["stepId"] == "s1")
    offer = L.until("card", lambda p: "open_in_app" in (p.get("actions") or []))
    assert (offer["title"], offer["body"]) == ("Blender is ready", "Open donut.blend in Blender?")
    assert offer["setup"]["actionLabels"]["open_in_app"] == "Open in Blender" and offer["setup"]["holdVideo"] is False
    L.action("open_in_app", "blender")
    L.until("card", lambda p: "Opening donut.blend" in json.dumps(p))
    return Path(eng.session.workdir) / "donut.blend"


def test_blender_lesson_opens_blender_and_step_1_runs_once_the_bridge_connects(machine, monkeypatch):
    machine.install("blender")
    with first_lesson(monkeypatch, machine) as (L, _client, eng):
        blend = _open_blender(L, eng)
        assert blend.read_bytes() == BLEND_BYTES  # made from Blender's factory scene before the launch
        assert machine.launched and machine.launched[-1][0] == machine.blender_exe()
        assert str(blend) in machine.launched[-1] and len(machine.launched) == 1  # Blender once, never VS Code
        st = O._state(eng.session)
        assert _wait(L, lambda: st["watch"].done())
        assert st["watch"].result() is True  # the bridge answered for donut.blend within the watch
        assert machine.coach_looks == ["s1", "s1"]  # at the step's start, and again once Blender's bridge answered
        assert eng.session.step["id"] == "s1" and eng.session.phase == "active"
    assert seen(L.log) == ["lesson.ready", "step.started:s1", "card:Blender is ready",
                           "card:Opening donut.blend in Blender"], seen(L.log)


@pytest.mark.xfail(strict=True, reason="fixed on branch claude/project-thread-xlox69-openapp")
def test_blender_that_never_connects_says_so(machine, monkeypatch):
    machine.install("blender")
    machine.bridge_connects = False
    with first_lesson(monkeypatch, machine) as (L, _client, eng):
        _open_blender(L, eng)
        mark = len(L.log)
        L.quiet(O.WATCH_S + 0.6)  # past the watch: today it only logs "no bridge answered"
        later = [m["payload"] for m in L.log[mark:] if m["type"] == "card"]
        assert later and "Blender" in json.dumps(later), seen(L.log)


# --------------------------------------------------------------------------------------------- d. Excel
def test_excel_lesson_opens_the_workbook_and_the_saved_cells_pass_step_1(machine, monkeypatch):
    from server.checks import sheets

    machine.install("vscode")
    machine.install("excel")
    with first_lesson(monkeypatch, machine) as (L, _client, eng):
        _start(L, EXCEL)
        L.until("lesson.ready")
        L.until("step.started", lambda p: p["stepId"] == "s1")
        offer = L.until("card", lambda p: "open_in_app" in (p.get("actions") or []))
        assert (offer["title"], offer["body"]) == ("Excel is ready", "Open budget.xlsx in Excel?")
        L.action("start")
        L.action("open_in_app", "excel")
        L.until("card", lambda p: "Opening budget.xlsx" in json.dumps(p))
        book = Path(eng.session.workdir).resolve() / "budget.xlsx"
        assert O.sheet_open_argv("excel", book) in machine.launched, machine.launched  # the sheet app, on the file
        assert sheets.read_book(book) is not None  # a real (empty) workbook, never a 0-byte file Excel refuses
        L.quiet(0.5)  # the folder watcher sees the new workbook
        assert "step.passed:s1" not in seen(L.log)  # empty: not yet
        excel_save(book, HEADERS)  # the learner types the headers and rows in Excel and saves
        t_save = time.monotonic()
        L.until("step.passed", lambda p: p["stepId"] == "s1", timeout=2.0)  # the folder watcher's change, graded
        assert time.monotonic() - t_save < 1.0
    s = seen(L.log)
    assert s == ["lesson.ready", "step.started:s1", "card:Excel is ready", "card:Opening budget.xlsx in Excel",
                 "step.passed:s1"], s


@pytest.mark.xfail(strict=True, reason="found by this harness, not fixed yet: offline (no key, Claude down) "
                   "setup.local_requirements reads the app from the lesson title only (work_app), never lesson.app, so "
                   "an Excel lesson whose title doesn't say Excel gets no Excel row and no Open in Excel card (and a Mac "
                   "without VS Code is told 'VS Code not found' for it)")
def test_excel_lesson_offline_still_offers_open_in_excel(machine, monkeypatch):
    machine.install("excel")
    machine.offline = True
    with first_lesson(monkeypatch, machine) as (L, _client, _eng):
        _start(L, EXCEL)
        L.until("step.started", lambda p: p["stepId"] == "s1")
        L.until("card", lambda p: "open_in_app" in (p.get("actions") or []), timeout=1.5)


@pytest.mark.xfail(strict=True, reason="found by this harness, not fixed yet: a lesson-mode Excel lesson opens VS Code "
                   "full screen on budget.xlsx (load_graph -> _open_editor_full) before the learner presses Open in Excel")
def test_excel_lesson_never_opens_vscode(machine, monkeypatch):
    machine.install("vscode")
    machine.install("excel")
    with first_lesson(monkeypatch, machine) as (L, _client, _eng):
        _start(L, EXCEL)
        L.until("card", lambda p: "open_in_app" in (p.get("actions") or []))
    assert not [a for a in machine.launched if a[0] == machine.bins["code"]], machine.launched


# --------------------------------------------------------------------------------------------- e. a fresh .venv
def _real_windows_workspace(m: Machine, monkeypatch) -> Workspace:
    """The Workspace as on a real Mac (its runner is its own _spawn, so open() builds the lesson .venv first), with
    the process start and S2's window code on the Machine."""

    class MacWorkspace(Workspace):
        def _spawn(self, argv):  # Workspace._spawn's Popen, on the Machine
            return m.launch(argv)

    def open_lesson_editor(folder, file=None, **kw):
        m.launch([m.bins.get("code") or "code", str(folder), *(["-g", str(file)] if file else [])])
        return {"opened": True}

    monkeypatch.setattr(editormod, "open_lesson_editor", open_lesson_editor)
    ws = MacWorkspace(enabled=True)
    ws.show = lambda *a, **k: False  # no companion HTTP
    ws.reveal = lambda *a, **k: False
    ws.front = lambda: False
    return ws


VENV_S = 1.5


@pytest.fixture
def fresh_mac(machine, monkeypatch):
    """A fresh Mac: VS Code, and no Python 3 but the one inside miyagi.app, so the lesson's .venv is built first."""
    machine.install("vscode")
    monkeypatch.setattr(S, "bundled_python", lambda: machine.python)
    machine.venv_s = VENV_S
    return machine


def _watching(p: dict) -> bool:
    return p.get("state") == "watching"


def test_a_fresh_venv_build_today_holds_step_1_until_it_finishes(fresh_mac, monkeypatch):
    m = fresh_mac
    with first_lesson(monkeypatch, m, _real_windows_workspace(m, monkeypatch)) as (L, _client, eng):
        _start(L, CALC)
        L.until("lesson.ready")
        L.until("step.started", lambda p: p["stepId"] == "s1")
        L.until("status", _watching, timeout=VENV_S + 3)  # step 1 running: its check rows, the editor box
        assert m.venvs and Path(m.venvs[0][0]) == Path(eng.session.workdir)
        assert m.opened(str(Path(eng.session.workdir)))
    # today: step.started goes out, then the opening of VS Code (Workspace.open) builds the .venv first, in the
    # step's own start: the step runs (status watching, check rows) only once the .venv is made
    _folder, _v0, v1 = m.venvs[0]
    assert L.at("step.started") < 1.0
    assert L.at("status", _watching) >= v1 - L.t0 - 0.05, (L.at("status", _watching), v1 - L.t0)


@pytest.mark.xfail(strict=True, reason="fixed on branch claude/project-thread-xlox69-startwait")
def test_step_1_starts_before_the_venv_finishes(fresh_mac, monkeypatch):
    m = fresh_mac
    with first_lesson(monkeypatch, m, _real_windows_workspace(m, monkeypatch)) as (L, _client, _eng):
        _start(L, CALC)
        L.until("step.started", lambda p: p["stepId"] == "s1")
        L.until("status", _watching, timeout=VENV_S + 3)
        assert L.at("status", _watching) < 1.0, L.at("status", _watching)
        assert _wait(L, lambda: bool(m.venvs), VENV_S + 1)  # it still builds, beside the running step


# --------------------------------------------------------------------------------------------- f. Stop mid-setup
def test_stop_while_setup_is_in_progress_is_answered_promptly(fresh_mac, monkeypatch):
    m = fresh_mac
    m.venv_s = 2.5  # setup is busy (the .venv) when the learner presses Stop
    with first_lesson(monkeypatch, m, _real_windows_workspace(m, monkeypatch)) as (L, _client, _eng):
        _start(L, CALC)
        L.until("lesson.ready")
        L.quiet(0.2)
        t_stop = time.monotonic()
        L.send("end_lesson")  # the bar's Stop
        ended = L.until("lesson.ended", timeout=1.5)
        took = time.monotonic() - t_stop
        assert ended["reason"] == "stopped"
        L.quiet(m.venv_s)  # the .venv finishes in its thread: nothing of that lesson comes back
    assert took < 1.0, took
    s = seen(L.log)
    after = s[s.index("lesson.ended:stopped") + 1:]
    assert not [x for x in after if x.startswith(("step.", "lesson.ready", "card:"))], s

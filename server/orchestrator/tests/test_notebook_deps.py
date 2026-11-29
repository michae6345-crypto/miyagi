"""A step that runs the lesson's Python waits for its missing packages (tester Eyuel, Nov 25: TensorFlow MNIST lesson,
VS Code's notebook said "No kernel determined"). Offline: the probe's interpreter run is faked or the test's own Python."""

from __future__ import annotations

import asyncio
import json
import sys

import pytest

from server.orchestrator import notebook_deps as D
from server.orchestrator import setup_gate as G
from server.orchestrator.tests.test_setup_gate import _reqs, rig  # noqa: F401 - the fixture
from server.orchestrator.tests.test_session import run


def _item(tool, **extra):
    return {"tool": tool, "label": tool, "kind": "python_package", "needed": True,
            "install": {"method": "pip", "command": f"pip install {tool}"}, **extra}


# --------------------------------------------------------------------------- the probe


@pytest.mark.parametrize("pip,mod", [("tensorflow", "tensorflow"), ("scikit-learn", "sklearn"), ("pillow", "PIL"),
                                     ("opencv-python", "cv2"), ("numpy", "numpy"), ("tensorflow>=2.15", "tensorflow")])
def test_pip_names_map_to_import_names(pip, mod):
    assert D.import_names(_item(pip))[0] == mod


def test_optional_and_non_pip_rows_are_not_required():
    items = [_item("tensorflow"), _item("tensorflow-metal"), _item("ipywidgets"), _item("numpy", needed=False),
             {"tool": "vscode", "kind": "editor"}, {"tool": "python", "kind": "python_package", "needed": True}]
    assert [it["tool"] for it in D.required(items)] == ["tensorflow"]


def test_probe_sends_import_names_and_reads_the_answer():
    seen = {}

    def fake(argv, timeout):
        seen.update(argv=argv, timeout=timeout)
        return 0, json.dumps([True, False])

    items = [_item("scikit-learn"), _item("tensorflow")]
    miss = D.missing_in("/venv/bin/python", items, run=fake)
    assert [it["tool"] for it in miss] == ["tensorflow"]
    assert seen["argv"][:2] == ["/venv/bin/python", "-I"] and seen["timeout"] <= 10
    cands = json.loads(seen["argv"][-1])
    assert cands[0][0] == "sklearn" and cands[1][0] == "tensorflow"
    assert "find_spec" in seen["argv"][3] and "import_module" not in seen["argv"][3]


def test_a_probe_that_gives_no_answer_is_unknown_not_missing():
    assert D.missing_in("/py", [_item("tensorflow")], run=lambda argv, timeout: (124, "")) is None


def test_the_real_probe_finds_what_is_there():
    miss = D.missing_in(sys.executable, [_item("pytest"), _item("miyagi-no-such-package-xyz")])
    assert [it["tool"] for it in miss] == ["miyagi-no-such-package-xyz"]


def test_no_venv_no_probe(tmp_path):
    assert D.probe(str(tmp_path), [_item("tensorflow")]) is None


def test_plain_line():
    assert D.line(_item("tensorflow")) == "TensorFlow isn't installed in this lesson's Python yet."
    assert D.line(_item("scikit-learn")).startswith("scikit-learn isn't installed")


# --------------------------------------------------------------------------- in a session


def _notebook(rig, monkeypatch, missing):  # noqa: F811
    from server.orchestrator import lesson_notebook

    monkeypatch.setattr(lesson_notebook, "name", lambda s: "mnist.ipynb")
    probes = []

    def probe(folder, items):
        probes.append([it["tool"] for it in items])
        return [it for it in items if it["tool"] in missing]
    monkeypatch.setattr(D, "probe", probe)
    return probes


async def _start(rig):  # noqa: F811
    await rig.start_lesson()
    await asyncio.sleep(0.05)
    await rig.settle()
    await rig.s.start_step(1)  # a step that runs in the notebook, the setup list known
    await asyncio.sleep(0.05)
    await rig.settle()


def test_a_missing_package_holds_the_step_until_install(rig, monkeypatch):  # noqa: F811
    missing = {"tensorflow"}
    probes = _notebook(rig, monkeypatch, missing)

    async def go():
        await _start(rig)
        held = G.gate(rig.s).payload()
        holding = G.holds(rig.s)
        missing.clear()
        await rig.s.action("setup_retry")  # the panel's Install
        await asyncio.sleep(0.1)
        await rig.settle()
        return held, holding, G.gate(rig.s).payload()

    held, holding, after = run(go())
    assert probes and probes[0] == ["numpy", "tensorflow"]
    assert holding and held["phase"] == "failed" and held["holds"]
    row = held["items"][0]
    assert row["tool"] == "tensorflow" and row["status"] == "failed" and row["errorCode"] == "not_installed"
    assert row["error"] == "TensorFlow isn't installed in this lesson's Python yet."
    assert [r["tool"] for r in held["items"]] == ["tensorflow"]  # numpy is there: no row
    assert rig.state.get("tensorflow") and not rig.state.get("numpy")  # Install installed only the missing one
    assert after["phase"] == "done" and not after["holds"]


def test_continue_anyway_is_respected_on_later_steps(rig, monkeypatch):  # noqa: F811
    _notebook(rig, monkeypatch, {"tensorflow"})

    async def go():
        await _start(rig)
        await rig.s.action("setup_continue")
        await rig.settle()
        await rig.s.start_step(2)
        await asyncio.sleep(0.05)
        await rig.settle()
        return G.holds(rig.s)

    assert run(go()) is False


def test_nothing_missing_no_hold(rig, monkeypatch):  # noqa: F811
    probes = _notebook(rig, monkeypatch, set())

    async def go():
        await _start(rig)
        return G.gate(rig.s).payload()

    p = run(go())
    assert probes and p["phase"] == "idle" and not p["holds"]


def test_only_optional_missing_no_hold(rig, monkeypatch):  # noqa: F811
    from server.orchestrator import workspace as wsmod

    probes = _notebook(rig, monkeypatch, {"tensorflow-metal"})
    monkeypatch.setattr(wsmod, "requirements", lambda graph, folder: [
        {**_item("numpy"), "installed": True, "ok": True}, {**_item("tensorflow-metal"), "installed": False, "ok": False}])

    async def go():
        await _start(rig)
        return G.gate(rig.s).payload()

    p = run(go())
    assert not p["holds"] and "tensorflow-metal" not in [r["tool"] for r in p["items"]]
    assert all("tensorflow-metal" not in x for x in probes)


def test_no_venv_no_hold(rig, monkeypatch):  # noqa: F811
    from server.orchestrator import lesson_notebook

    monkeypatch.setattr(lesson_notebook, "name", lambda s: "mnist.ipynb")  # the real probe: tmp_path has no .venv

    async def go():
        await _start(rig)
        return G.gate(rig.s).payload()

    assert run(go())["phase"] == "idle"


def test_no_setup_list_no_probe(rig, monkeypatch):  # noqa: F811
    from server.orchestrator import workspace as wsmod

    probes = _notebook(rig, monkeypatch, {"tensorflow"})
    monkeypatch.setattr(wsmod, "requirements", lambda graph, folder: [])

    async def go():
        await _start(rig)
        return G.gate(rig.s).payload()

    assert run(go())["phase"] == "idle" and probes == []


def test_not_a_python_step_no_probe(rig, monkeypatch):  # noqa: F811
    probes = []
    monkeypatch.setattr(D, "probe", lambda folder, items: probes.append(1) or items)

    async def go():
        await _start(rig)  # the PINN fixture: no notebook, no python run command
        return G.gate(rig.s).payload()

    assert run(go())["phase"] == "idle" and probes == []


def test_check_on_such_a_step_says_the_plain_line_not_not_yet(rig, monkeypatch):  # noqa: F811
    missing = {"tensorflow"}
    _notebook(rig, monkeypatch, missing)

    async def go():
        await _start(rig)
        await rig.s.action("setup_continue")  # waved through; the notebook then says "No kernel"
        await rig.settle()
        m = rig.mark()
        await rig.s.action("check_step")
        await asyncio.sleep(0.05)
        await rig.settle()
        return [e["payload"] for e in rig.since(m) if e["type"] == "card"], G.holds(rig.s)

    cards, holding = run(go())
    titles = [c.get("title") for c in cards]
    assert "TensorFlow isn't installed in this lesson's Python yet" in titles and "Not yet" not in titles
    card = next(c for c in cards if c.get("title", "").startswith("TensorFlow"))
    assert card.get("checkedAt") and card.get("verdict") == "not_done"
    assert holding  # the gate holds again, with its Install

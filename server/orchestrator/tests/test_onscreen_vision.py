"""On-screen coach, vision fallback (MIC-194): with Accessibility off and nothing found by the free chain (bridge, AX,
OCR), ONE vision call per pointing request circles the target from the screenshot. With AX on, nothing changes.
Offline: the strict hub, a fake resolver, a fake vision_point.point (no model, no network)."""
from __future__ import annotations

import time

import pytest

from server.orchestrator import onscreen_coach as OC
from server.orchestrator.screen_bridge import FakeScreen
from server.orchestrator.tests.test_onscreen_coach import (
    HIT,
    Resolver,
    blender_graph,
    marks,
    start,
)
from server.orchestrator.tests.test_session import Rig, run
from server.screen import app_target
from server.screen import vision_point as VP
from server.screen.types import Rect, ScreenObservation, Window

SCREEN = Rect(0, 0, 1728, 1117)
WIN = Rect(0, 33, 1400, 1000)
BOX = Rect(600.0, 140.0, 48.0, 22.0)


def obs(app="Blender", t=None, win=WIN) -> ScreenObservation:
    return ScreenObservation(t=time.time() if t is None else t, app=app,
                             windows=[Window(app, "donut.blend", win)] if win else [], screen=SCREEN, scale=2.0)


class Point:
    """Stands in for vision_point.point: records each call, answers `res`."""

    def __init__(self, res=None):
        self.res = res or VP.Pointed(BOX, "picked", 0.9, "Add")
        self.calls: list[dict] = []

    async def __call__(self, frame, o, **kw):
        self.calls.append({"frame": frame, "obs": o, **kw})
        return self.res


@pytest.fixture
def fast(monkeypatch):
    monkeypatch.setattr(OC, "STEP_DELAYS_S", (0.0, 0.0, 0.0, 0.0))
    monkeypatch.setattr(OC, "HOLD_POLL_S", 0.0)
    for k in ("MIYAGI_VISION_POINT", "MIYAGI_VISION_TARGET"):
        monkeypatch.delenv(k, raising=False)


@pytest.fixture
def screen():
    scr = FakeScreen()
    scr.ax_down = True                       # Accessibility not granted (setup asks only for Screen Recording)
    scr.frame_pair = ("<frame>", obs())
    return scr


@pytest.fixture
def rig(tmp_path, monkeypatch, screen):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.delenv("DEMO", raising=False)
    return Rig(tmp_path, screen=screen)


@pytest.fixture
def none_found(monkeypatch, fast):
    r = Resolver(result=None)
    monkeypatch.setattr(app_target, "resolve", r)
    return r


@pytest.fixture
def point(monkeypatch):
    p = Point()
    monkeypatch.setattr(VP, "point", p)
    return p


# ------------------------------------------------------------------ fallback selection

def test_ax_off_and_ocr_misses_circles_from_vision(rig, none_found, point):
    run(start(rig))
    ms = marks(rig)
    assert len(point.calls) == 1
    assert len(ms) == 1
    m = ms[0]["marks"][0]
    assert (m["x"], m["y"], m["w"], m["h"]) == (600.0, 140.0, 48.0, 22.0)
    assert m["label"] == "Add"                         # the step's own target words, not the model's
    call = point.calls[0]
    assert call["window"] == WIN and call["app_label"] == "Blender"
    assert '"Add"' in call["intent"] and "Shift+A" in call["intent"]


def test_ax_on_never_calls_vision(rig, screen, none_found, point):
    screen.ax_down = False
    run(start(rig))
    assert point.calls == [] and marks(rig) == []


def test_free_chain_hit_never_calls_vision(rig, monkeypatch, fast, point):
    monkeypatch.setattr(app_target, "resolve", Resolver(HIT))
    run(start(rig))
    assert point.calls == []
    assert len(marks(rig)) == 1


def test_step_retries_share_one_vision_call(rig, none_found, point):
    point.res = VP.Pointed(None, "none", 0.9)
    run(start(rig))
    assert len(none_found.calls) == len(OC.STEP_DELAYS_S)   # the free chain is asked on every retry...
    assert len(point.calls) == 1                             # ...the model once per pointing request
    assert marks(rig) == []


def test_calls_that_never_went_out_do_not_spend_the_request(rig, none_found, point):
    point.res = VP.Pointed(None, "budget")
    run(start(rig))
    assert len(point.calls) == len(OC.STEP_DELAYS_S)


def test_show_me_is_its_own_request(rig, none_found, point):
    point.res = VP.Pointed(None, "none", 0.9)
    run(start(rig))
    assert len(point.calls) == 1
    point.res = VP.Pointed(BOX, "picked", 0.9, "Add")
    assert run(OC.on_where(rig.s, rig.s.step)) is True
    assert len(point.calls) == 2 and len(marks(rig)) == 1


def test_kill_switches(rig, monkeypatch, none_found, point):
    monkeypatch.setenv("MIYAGI_VISION_POINT", "0")
    run(start(rig))
    assert point.calls == []
    monkeypatch.delenv("MIYAGI_VISION_POINT")
    monkeypatch.setenv("MIYAGI_VISION_TARGET", "0")
    assert run(OC.on_where(rig.s, rig.s.step)) is False
    assert point.calls == []


@pytest.mark.parametrize("pair", [
    (None, None),                                  # no frame (paused / capture down)
    ("<frame>", obs(t=time.time() - 30)),          # a stale frame
    ("<frame>", obs(app="Safari")),                # another app in front
    ("<frame>", obs(win=None)),                    # the app's window isn't on the frame
])
def test_no_call_without_a_fresh_frame_of_the_app_in_front(rig, screen, none_found, point, pair):
    screen.frame_pair = pair
    run(start(rig))
    assert point.calls == [] and marks(rig) == []


@pytest.mark.parametrize("rect", [
    Rect(1500, 140, 48, 22),                       # outside the app's window
    Rect(10, 40, 1300, 900),                       # most of the window: not one control
    Rect(600, 140, 3, 3),                          # too small
])
def test_vision_box_goes_through_the_same_gate(rig, none_found, point, rect):
    point.res = VP.Pointed(rect, "picked", 0.95, "Add")
    run(start(rig))
    assert len(point.calls) == 1 and marks(rig) == []


def test_vision_box_under_the_overlay_is_dropped(rig, none_found, point, monkeypatch):
    monkeypatch.setattr(OC, "_observe", lambda s: ([BOX.pad(2).to_dict()], ""))
    run(start(rig))
    assert len(point.calls) == 1 and marks(rig) == []
    assert point.calls[0]["exclude"] == [BOX.pad(2).to_dict()]   # and the model never saw what's under it


def test_a_tab_step_asks_by_the_tab_name(rig, none_found, point):
    g = blender_graph()
    g["steps"] = [dict(g["steps"][1], index=1)]
    point.res = VP.Pointed(BOX, "picked", 0.9, "wrench")
    run(start(rig, g))
    assert point.calls and "Modifier tab" in point.calls[0]["intent"]
    assert marks(rig)[0]["marks"][0]["label"] == "Modifier tab"   # our words, not the model's


def test_vision_intent_words():
    step = blender_graph()["steps"][1]
    t = OC.vision_intent(step)
    assert "Modifier tab (Properties editor)" in t and "The step: In the Properties editor" in t
    assert OC.vision_intent({"instructions": ""}) == ""


def test_real_screen_bridge_ax_off_reads_the_reader():
    from server.orchestrator.screen_bridge import ScreenBridge

    b = ScreenBridge(enabled=False)
    b.reader = type("R", (), {"status": "ok", "ax_trusted": False, "thread_alive": True})()
    assert b.ax_off() is True
    assert b.frame() == (None, None)               # a reader without latest_frame: no picture

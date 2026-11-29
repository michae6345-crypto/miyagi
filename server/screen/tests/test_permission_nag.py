"""Nov 28, the Screen Recording nag: the engine never attempts a capture macOS would answer with its prompt.

- no capture without an active lesson (or "Spot errors", or one ask): gate.py, ScreenReader._grab, ScreenBridge;
- every capture path preflights first and never runs `screencapture` / ScreenCaptureKit without the grant;
- CGRequestScreenCaptureAccess at most once per process, never when preflight says yes;
- the engine stops when the app that started it is gone (parent_watch.py).
Offline: no real capture, no real process is signalled.
"""
from __future__ import annotations

import threading
import time

import pytest

from server.screen import gate, parent_watch


# ------------------------------------------------------------------ request once

def test_no_request_when_preflight_is_true():
    calls = []
    assert gate.request_once(lambda: True, lambda: calls.append(1) or True) is True
    assert calls == []


def test_one_request_then_none_while_preflight_stays_false():
    calls = []
    req = lambda: calls.append(1) or False  # noqa: E731 - the learner hasn't switched it on yet
    assert gate.request_once(lambda: False, req) is False
    for _ in range(20):  # a loop asking again after the one allowed request
        assert gate.request_once(lambda: False, req) is False
    assert calls == [1]


def test_macos_request_permission_asks_once(monkeypatch):
    macos = pytest.importorskip("server.screen.macos")
    calls = []
    monkeypatch.setattr(macos, "has_permission", lambda: False)
    monkeypatch.setattr(macos.Quartz, "CGRequestScreenCaptureAccess", lambda: calls.append(1) or False)
    for _ in range(5):
        assert macos.request_permission() is False
    assert calls == [1]


# ------------------------------------------------------------------ preflight before every capture path

def test_screencapture_cli_never_runs_without_the_grant(monkeypatch):
    macos = pytest.importorskip("server.screen.macos")
    ran = []
    monkeypatch.setattr(macos, "has_permission", lambda: False)
    monkeypatch.setattr(macos, "display_asleep", lambda: False)
    monkeypatch.setattr(macos.subprocess, "run", lambda *a, **k: ran.append(a))
    with pytest.raises(macos.ScreenPermissionError):
        macos.capture_main_display_cli()
    assert ran == []


def test_cg_capture_never_attempted_without_the_grant(monkeypatch):
    macos = pytest.importorskip("server.screen.macos")
    tried = []
    monkeypatch.setattr(macos, "has_permission", lambda: False)
    monkeypatch.setattr(macos, "display_asleep", lambda: False)
    monkeypatch.setattr(macos.Quartz, "CGDisplayCreateImage", lambda *a: tried.append(a))
    monkeypatch.setattr(macos.Quartz, "CGWindowListCreateImage", lambda *a: tried.append(a))
    with pytest.raises(macos.ScreenPermissionError):
        macos.capture_main_display()
    with pytest.raises(macos.ScreenPermissionError):
        macos.capture_window_image(1)
    assert tried == []


def test_sck_never_called_without_the_grant(monkeypatch):
    sck = pytest.importorskip("server.screen.sck")
    if sck.SCK is None:
        pytest.skip("no ScreenCaptureKit binding here")
    from server.screen.types import ScreenPermissionError

    c = sck.SCKCapturer.__new__(sck.SCKCapturer)  # no __init__: nothing about this Mac is read
    tried = []
    c._capture_once = lambda *a: tried.append(a)
    monkeypatch.setattr(sck.Quartz, "CGPreflightScreenCaptureAccess", lambda: False)
    with pytest.raises(ScreenPermissionError):
        c.capture()
    assert tried == []


# ------------------------------------------------------------------ no capture without a lesson

def test_gate_open_outside_the_engine():
    assert gate.needed()  # python -m server.screen, scripts: not gated


def test_gate_closed_in_the_engine_until_a_hold():
    gate.enforce(True)
    assert not gate.needed()
    gate.hold("reader")
    assert gate.needed()
    gate.release_all("reader")
    assert not gate.needed()
    with gate.need("ask"):
        assert gate.needed()
    assert not gate.needed()


def test_close_wins_over_every_hold():
    gate.enforce(True)
    gate.hold("reader")
    gate.close("test")
    assert not gate.needed()
    gate.hold("ask")
    assert not gate.needed()
    assert gate.request_once(lambda: False, lambda: True) is False


def _reader(monkeypatch, granted=True):
    macos = pytest.importorskip("server.screen.macos")
    from server.screen.reader import ScreenReader

    grabs = []
    monkeypatch.setattr(macos, "has_permission", lambda: granted)
    monkeypatch.setattr(macos, "target_display_id", lambda: 1)
    monkeypatch.setattr(macos, "capture_main_display_cli", lambda **k: grabs.append(("cli", k)) or (_ for _ in ()).throw(
        macos.ScreenUnavailableError("test: stop here")))
    monkeypatch.setattr(macos, "capture_main_display", lambda *a: grabs.append(("cg", a)) or (_ for _ in ()).throw(
        macos.ScreenUnavailableError("test: stop here")))
    r = ScreenReader()
    r.use_sck = False
    return r, macos, grabs


def test_reader_captures_nothing_without_a_lesson(monkeypatch):
    r, macos, grabs = _reader(monkeypatch)
    gate.enforce(True)
    with pytest.raises(gate.NotNeeded):
        r._grab()
    assert grabs == []


def test_paused_mid_read_is_quiet_no_frame_and_no_error(monkeypatch):
    """pause() releases the hold before the reader thread stops: that read answers None and keeps no last_error, so
    the next resume() is never seen as "screen down"."""
    r, macos, grabs = _reader(monkeypatch)
    gate.enforce(True)
    before = r.last_error
    assert r.observe_now(force=True) is None
    assert r.last_error == before
    assert grabs == []


def test_reader_captures_during_a_lesson(monkeypatch):
    r, macos, grabs = _reader(monkeypatch)
    gate.enforce(True)
    gate.hold("reader")
    with pytest.raises(macos.ScreenUnavailableError):
        r._grab()
    assert grabs  # it got as far as a capture attempt


def test_reader_never_attempts_without_the_grant_even_in_a_lesson(monkeypatch):
    r, macos, grabs = _reader(monkeypatch, granted=False)
    gate.enforce(True)
    gate.hold("reader")
    with pytest.raises(macos.ScreenPermissionError):
        r._grab()
    assert grabs == []


def test_an_ask_captures_while_no_lesson_runs(monkeypatch):
    r, macos, grabs = _reader(monkeypatch)
    gate.enforce(True)
    with pytest.raises(macos.ScreenUnavailableError):
        r.capture_once()
    assert grabs  # the learner asked: one capture
    assert not gate.needed()  # and the gate is closed again right after


def test_bridge_holds_only_between_resume_and_pause():
    from server.orchestrator.screen_bridge import ScreenBridge

    class R:
        thread_alive = True

        def start(self):
            return self

        def stop(self):
            pass

    b = ScreenBridge(enabled=True)
    b.reader, b.paused, b.started = R(), True, True
    gate.enforce(True)
    assert not gate.needed()
    b.resume("step 1")
    assert gate.needed()
    b.pause("lesson ended")
    assert not gate.needed()


# ------------------------------------------------------------------ the engine goes with its app

def test_no_watch_without_an_app_pid():
    assert parent_watch.watch(env={}) is None  # an engine started by hand in Terminal


def test_parent_pid_from_env():
    assert parent_watch.parent_from_env({"MIYAGI_PARENT_PID": "4242"}) == 4242
    assert parent_watch.parent_from_env({"MIYAGI_PARENT_PID": "1"}) is None
    assert parent_watch.parent_from_env({"MIYAGI_PARENT_PID": "nope"}) is None


def test_orphaned_rules():
    alive = lambda pid: True  # noqa: E731
    dead = lambda pid: False  # noqa: E731
    assert not parent_watch.orphaned(4242, 4242, lambda: 4242, alive)
    assert parent_watch.orphaned(4242, 4242, lambda: 1, alive)  # reparented to launchd
    assert parent_watch.orphaned(4242, 4242, lambda: 777, alive)  # a new parent
    assert parent_watch.orphaned(4242, 900, lambda: 900, dead)  # behind a launcher: the app's pid is gone


def test_born_under_launchd_is_not_orphaned_while_the_app_lives():
    # a double-forked launcher: ppid was already 1 at start. A healthy engine is never killed for that.
    assert not parent_watch.orphaned(4242, 1, lambda: 1, lambda pid: True)
    assert parent_watch.orphaned(4242, 1, lambda: 1, lambda pid: False)  # the app's pid is what counts then


@pytest.mark.skipif(not hasattr(threading, "Event"), reason="threads")
def test_engine_exits_when_its_parent_dies():
    if parent_watch.os.name != "posix":
        pytest.skip("POSIX only")
    ppid = {"v": 4242}
    stopped = threading.Event()
    th = parent_watch.watch(parent_pid=4242, interval=0.01, on_orphan=stopped.set,
                            getppid=lambda: ppid["v"], is_alive=lambda pid: ppid["v"] == 4242)
    assert th is not None
    time.sleep(0.05)
    assert not stopped.is_set()  # the app is alive: nothing happens
    ppid["v"] = 1  # the app crashed / was force-quit: launchd adopts the engine
    assert stopped.wait(2.0)
    th.join(1.0)
    assert not th.is_alive()


def test_stop_engine_closes_capture_and_signals_itself(monkeypatch):
    sent, exits = [], []
    monkeypatch.setattr(parent_watch.os, "getpgrp", lambda: 50)
    monkeypatch.setattr(parent_watch.os, "getpid", lambda: 50)
    monkeypatch.setattr(parent_watch.os, "killpg", lambda pg, sig: sent.append(("group", pg, sig)))
    monkeypatch.setattr(parent_watch.os, "kill", lambda pid, sig: sent.append(("pid", pid, sig)))
    monkeypatch.setattr(parent_watch.os, "_exit", lambda code: exits.append(code))
    gate.enforce(True)
    gate.hold("reader")
    parent_watch.stop_engine(grace_s=0.01)
    assert not gate.needed()  # nothing captures from now on
    assert sent == [("group", 50, parent_watch.signal.SIGTERM)]
    time.sleep(0.1)
    assert exits == [0]  # the SIGTERM didn't end it (faked): the grace timer does

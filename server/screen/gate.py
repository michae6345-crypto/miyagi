"""Screen capture gate (Nov 28, the Screen Recording nag): when the engine may touch the screen at all.

macOS shows "miyagi would like to record this computer's screen" every time a process without the grant ATTEMPTS a
capture (ScreenCaptureKit, CGDisplayCreateImage, CGWindowListCreateImage, and `/usr/sbin/screencapture`, which asks
on every run), and every time CGRequestScreenCaptureAccess is called. A process that started before the learner
switched miyagi on keeps reading "not granted" from CGPreflightScreenCaptureAccess until it restarts, so a capture
loop in that process would prompt again and again. Three rules, all here, no pyobjc import (tested offline):

  1. need     The engine captures only while something needs the screen: a lesson step or "Spot errors" (the
              ScreenBridge holds "reader" from resume() to pause()), or one explicit ask (circle to ask holds "ask"
              for one capture). enforce() is switched on by the engine's ScreenBridge; library and CLI use
              (python -m server.screen, tests) is not gated. close() is for an engine whose app is gone
              (parent_watch.py): nothing captures again in this process.
  2. preflight  Every capture path checks CGPreflightScreenCaptureAccess first (macos.py, sck.py) and raises
              ScreenPermissionError instead of attempting it: a check never prompts, an attempt does.
  3. once     CGRequestScreenCaptureAccess at most once per process, and only while preflight says no
              (request_once). The app owns the prompt (onboarding, on a click); the engine never needs it.
"""
from __future__ import annotations

import contextlib
import logging
import threading
from collections.abc import Callable, Iterator

log = logging.getLogger("screen.gate")


class NotNeeded(RuntimeError):
    """A capture was asked for while nothing needs the screen (or after close()). Not an error state: the reader's
    observe_now answers None and keeps no last_error, so a later resume() isn't seen as "screen down"."""

_lock = threading.Lock()
_holds: dict[str, int] = {}
_enforced = False
_closed = False
_requested = False


def enforce(on: bool = True) -> None:
    """The engine's ScreenBridge: from now on nothing captures unless a hold says so."""
    global _enforced
    with _lock:
        _enforced = bool(on)


def hold(why: str) -> None:
    with _lock:
        _holds[why] = _holds.get(why, 0) + 1


def release(why: str) -> None:
    with _lock:
        n = _holds.get(why, 0) - 1
        if n > 0:
            _holds[why] = n
        else:
            _holds.pop(why, None)


def release_all(why: str) -> None:
    with _lock:
        _holds.pop(why, None)


@contextlib.contextmanager
def need(why: str) -> Iterator[None]:
    """One explicit capture (circle to ask): needed for the duration of the block only."""
    hold(why)
    try:
        yield
    finally:
        release(why)


def needed() -> bool:
    """May the screen be captured now? Always False once closed; True unless enforced without a hold."""
    with _lock:
        if _closed:
            return False
        return not _enforced or bool(_holds)


def idle_reason() -> str:
    with _lock:
        if _closed:
            return "the app is gone"
        return "no lesson or ask needs the screen"


def close(why: str = "") -> None:
    """Nothing captures again in this process (its app is gone)."""
    global _closed
    with _lock:
        _closed = True
        _holds.clear()
    log.info("screen capture closed for good (%s)", why or "shutdown")


def request_once(preflight: Callable[[], bool], request: Callable[[], object]) -> bool:
    """CGRequestScreenCaptureAccess, at most once per process and never while preflight already says yes.
    -> the preflight answer (True) or the one request's answer; False every later time (no prompt)."""
    global _requested
    try:
        if preflight():
            return True
    except Exception:  # noqa: BLE001 - can't tell: never prompt on a guess
        return False
    with _lock:
        if _requested or _closed:
            return False
        _requested = True
    try:
        return bool(request())
    except Exception:  # noqa: BLE001
        return False


def _reset_for_tests() -> None:
    global _enforced, _closed, _requested
    with _lock:
        _holds.clear()
        _enforced = _closed = _requested = False

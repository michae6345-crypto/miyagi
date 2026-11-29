"""The engine goes when its app goes (Nov 28, the Screen Recording nag).

The installed app spawns the engine detached (its own process group, so a quit can stop the engine and everything it
started: app/src/main/engineProcess.ts). A detached child gets no SIGHUP when the app dies, so an app that crashed, was
force-quit, or was killed by System Settings' "Quit & Reopen" before its quit step finished left an engine running
until the next launch reclaimed it, still able to read the screen. macOS attributes that engine's captures to miyagi,
so the learner saw "miyagi would like to record this computer's screen" with miyagi already quit.

The app passes its pid in MIYAGI_PARENT_PID (app/src/main/localEngine.ts). While it is set, a daemon thread checks
every `interval` seconds; the engine is orphaned when its parent changed (reparented to launchd, ppid 1) or the app's
pid is gone. Then capture is closed for good (gate.close) and the engine stops: SIGTERM to its own group (it leads
one: the kernels and commands it started go too; else to itself), and os._exit after a grace period if that hangs.
An engine started by hand in Terminal (no MIYAGI_PARENT_PID) is never watched, nor one on Windows (not detached
there, and os.kill(pid, 0) means CTRL_C_EVENT). No pyobjc: tested offline.
"""
from __future__ import annotations

import logging
import os
import signal
import threading
from collections.abc import Callable, Mapping

from . import gate

log = logging.getLogger("screen.parent_watch")

ENV = "MIYAGI_PARENT_PID"
INTERVAL_S = 1.0
EXIT_GRACE_S = 5.0


def parent_from_env(env: Mapping[str, str] | None = None) -> int | None:
    raw = (os.environ if env is None else env).get(ENV, "").strip()
    try:
        pid = int(raw)
    except ValueError:
        return None
    return pid if pid > 1 else None


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:  # exists, owned by someone else (can't be the app, but don't guess it's gone)
        return True
    except OSError:
        return False
    return True


def orphaned(parent_pid: int | None, start_ppid: int | None, getppid: Callable[[], int] = os.getppid,
             is_alive: Callable[[int], bool] = alive) -> bool:
    ppid = getppid()
    if ppid == 1 and start_ppid != 1:  # reparented to launchd since we started (not born under it: a double fork)
        return True
    if start_ppid is not None and start_ppid != 1 and ppid != start_ppid:
        return True
    return parent_pid is not None and not is_alive(parent_pid)


def stop_engine(grace_s: float = EXIT_GRACE_S) -> None:
    """Close capture, then SIGTERM this engine (its group when it leads one); os._exit if still here after grace_s."""
    gate.close("the app is gone")
    t = threading.Timer(grace_s, lambda: os._exit(0))
    t.daemon = True
    t.start()
    try:
        if os.getpgrp() == os.getpid():
            os.killpg(os.getpid(), signal.SIGTERM)
        else:
            os.kill(os.getpid(), signal.SIGTERM)
    except OSError:
        os._exit(0)


def watch(parent_pid: int | None = None, interval: float = INTERVAL_S, on_orphan: Callable[[], None] | None = None,
          getppid: Callable[[], int] = os.getppid, is_alive: Callable[[int], bool] = alive,
          stop: threading.Event | None = None, env: Mapping[str, str] | None = None) -> threading.Thread | None:
    """Start the watch. -> the daemon thread, or None when no app pid was given (an engine started by hand)."""
    pid = parent_pid if parent_pid is not None else parent_from_env(env)
    if pid is None or os.name != "posix":  # Windows: os.kill(pid, 0) would send CTRL_C_EVENT; no detached group there
        return None
    if env is None:  # read once: never handed on to VS Code, the learner's commands or an engine started from them
        os.environ.pop(ENV, None)
    start_ppid = getppid()
    done = stop or threading.Event()
    act = on_orphan or stop_engine

    def run() -> None:
        while not done.wait(interval):
            try:
                gone = orphaned(pid, start_ppid, getppid, is_alive)
            except Exception:  # noqa: BLE001 - a failed check is not a dead parent
                continue
            if gone:
                log.warning("the app (pid %s) is gone: stopping the engine and its screen reading", pid)
                act()
                return

    th = threading.Thread(target=run, name="parent-watch", daemon=True)
    th.start()
    log.info("watching the app (pid %s): the engine stops when it goes", pid)
    return th

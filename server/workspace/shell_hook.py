"""Exact Terminal.app / iTerm2 runs from a zsh hook (Dec 6, integrations; the founder's call: "yes, with a consent
screen"). VS Code's terminal already reports each command's exit code (the companion's command_end); a learner who
types in Terminal.app was graded on OCR of the window alone. With the learner's consent, the app (main process,
app/src/main/features/shellhook.ts) adds one marked line to ~/.zshrc that sources ~/.miyagi/shell/hook.zsh. That
hook appends one record per command to ~/.miyagi/shell/commands.log, and only while ~/.miyagi/shell/active says a
lesson runs (below):

    M1 <exit> <t0> <t1> <cwd bytes> <cmd bytes>\\n<cwd><cmd>\\n

t0 / t1 are epoch seconds (start, end); the lengths are byte counts, so a command with newlines, tabs or emoji reads
back whole. The engine (this module) turns the flag on while a lesson runs and off otherwise (set_active), and reads
new records as the companion's command_end events ({id, commandLine, exitCode, outputTail [], cwd, startedAt,
endedAt (ms), source "shell"}), so every rule that grades a run step on VS Code's report grades a Terminal run the
same way. The hook sees no output: what a run printed still comes from the screen.

The flag is one line, "<engine pid> <epoch seconds>" (flag_text). The hook records only while that process is alive
and the line is under 4 hours old, so an engine killed mid-lesson (no set_active(False)) never leaves the hook
logging. While a lesson runs, set_active(True) rewrites the line once it is REFRESH_S old (main.py's shell loop calls
it every minute), so a long lesson never ages out.

Privacy: nothing is recorded outside a lesson; the log stays on this Mac, is read by nothing but the engine, and is
emptied when the lesson ends. A lesson-folder run then goes the way of VS Code's (graded, and the coach may get its
command). Removing the hook (the app's Turn off) takes the line out of ~/.zshrc.

    shell_dir()                     ~/.miyagi/shell, or MIYAGI_SHELL_DIR
    installed(dir)                  the hook file is there (the app installed it)
    set_active(on, dir)             the flag (this engine's pid and the time); off also empties the log
    parse(data)                     records in a log's bytes -> (commands, bytes used)
    Reader(dir).read_new()          the commands appended since the last read (a truncated log starts over)
"""
from __future__ import annotations

import logging
import os
import time
from pathlib import Path

log = logging.getLogger("server.workspace.shell_hook")

FORMAT = b"M1"
HOOK = "hook.zsh"
LOG = "commands.log"
FLAG = "active"
MAX_READ = 1 << 20  # one read takes at most 1 MB of new log (a runaway loop of commands never stalls the engine)
MAX_FIELD = 64 * 1024  # a cwd or command longer than this is not a record (a corrupt line): skipped
REFRESH_S = 15 * 60  # set_active(True) rewrites a flag this old; the hook ignores one over 4 hours (14400 s) old


def shell_dir() -> Path:
    return Path(os.environ.get("MIYAGI_SHELL_DIR") or Path.home() / ".miyagi" / "shell")


def installed(d: Path | None = None) -> bool:
    return ((d or shell_dir()) / HOOK).is_file()


def flag_text(pid: int | None = None, now: float | None = None) -> str:
    """The flag's line: the engine's pid and when it was written (epoch seconds)."""
    return f"{os.getpid() if pid is None else pid} {int(time.time() if now is None else now)}\n"


def _flag(flag: Path) -> tuple[int, int] | None:
    """(pid, written) from the flag, or None (missing, empty: an older engine's, or unreadable)."""
    try:
        pid, t = flag.read_text(encoding="ascii").split()
        return int(pid), int(t)
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def set_active(on: bool, d: Path | None = None, now: float | None = None) -> None:
    """The hook records only while the flag names this engine and is fresh. On: written when missing, another
    process's, or REFRESH_S old (atomically: the hook never reads half a line). Off also empties the log: nothing is
    kept between lessons."""
    d = d or shell_dir()
    flag = d / FLAG
    try:
        if on:
            t = time.time() if now is None else now
            cur = _flag(flag)
            if cur is None or cur[0] != os.getpid() or t - cur[1] >= REFRESH_S:
                d.mkdir(parents=True, exist_ok=True, mode=0o700)
                tmp = d / f"{FLAG}.tmp"
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, "w", encoding="ascii") as fh:
                    fh.write(flag_text(now=t))
                os.replace(tmp, flag)
        else:
            if flag.exists():
                flag.unlink()
            lg = d / LOG
            if lg.exists() and lg.stat().st_size:
                lg.write_bytes(b"")
    except OSError as e:
        log.warning("shell hook flag: %s", e)


def _num(b: bytes) -> float | None:
    try:
        return float(b)
    except ValueError:
        return None


def parse(data: bytes) -> tuple[list[dict], int]:
    """The whole records in data -> (commands, bytes consumed). A record cut off at the end (the hook still writing)
    is left for the next read; a line that is no record is skipped to the next newline."""
    out: list[dict] = []
    i, n = 0, len(data)
    while i < n:
        nl = data.find(b"\n", i)
        if nl < 0:
            break
        head = data[i:nl].split(b" ")
        if len(head) != 6 or head[0] != FORMAT:
            i = nl + 1
            continue
        code, t0, t1, lc, lm = (_num(x) for x in head[1:])
        if None in (code, t1, lc, lm) or not (0 <= lc <= MAX_FIELD and 0 <= lm <= MAX_FIELD):
            i = nl + 1
            continue
        start, lc, lm = nl + 1, int(lc), int(lm)
        end = start + lc + lm
        if end >= n:  # its body (and the newline after it) isn't all written yet
            break
        if data[end:end + 1] != b"\n":  # lengths don't fit: not a record we can trust
            i = nl + 1
            continue
        cwd = data[start:start + lc].decode("utf-8", "replace")
        cmd = data[start + lc:end].decode("utf-8", "replace")
        out.append({"commandLine": cmd, "exitCode": int(code), "outputTail": [], "cwd": cwd,
                    "startedAt": int((t0 or t1) * 1000), "endedAt": int(t1 * 1000), "source": "shell"})
        i = end + 1
    return out, i


class Reader:
    """Follows commands.log: each read_new() returns the records appended since the last one."""

    def __init__(self, d: Path | None = None) -> None:
        self.dir = d or shell_dir()
        self.pos = 0
        self.seq = 0

    def read_new(self) -> list[dict]:
        p = self.dir / LOG
        try:
            size = p.stat().st_size
        except OSError:
            self.pos = 0
            return []
        if size < self.pos:  # emptied (a lesson ended): start over
            self.pos = 0
        if size == self.pos:
            return []
        try:
            with open(p, "rb") as fh:
                fh.seek(self.pos)
                data = fh.read(min(size - self.pos, MAX_READ))
        except OSError:
            return []
        cmds, used = parse(data)
        if not cmds and used == 0 and len(data) >= MAX_READ:
            used = len(data)  # a megabyte without one record: skip it rather than stall
        self.pos += used
        for c in cmds:
            self.seq += 1
            c["id"] = f"shell-{self.seq}"
        return cmds

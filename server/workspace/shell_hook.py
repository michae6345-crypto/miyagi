"""Terminal.app / iTerm2: the commands the learner runs and their exit codes, from a small shell hook (Dec 6,
integrations, docs/INTEGRATIONS.md #1). The same evidence VS Code's companion gives (command_end), for learners who
work in Terminal: a run step passes on the command really running and exiting 0, never on an OCR guess.

How it fits together:

    ~/.miyagi/shell-hook.zsh / .bash   the hook (zsh: preexec + precmd; bash: PROMPT_COMMAND). write_hooks() puts
                                       them there; they do nothing unless a lesson is running
    ~/.miyagi/lesson.on                "a lesson is running": the engine's pid. lesson_started() writes it,
                                       lesson_ended() and engine exit remove it. The hook checks it at every prompt
                                       (a builtin test + kill -0: no process started) and logs only while that
                                       engine is alive
    ~/.miyagi/shell.log                one JSON line per command: {"ev": "end", "cmd", "exit", "cwd", "t", "t0"}
                                       (zsh also logs {"ev": "start", ...} so a server still running counts).
                                       Made 0600 by lesson_started(), deleted by lesson_ended(): nothing is kept
                                       between lessons. The hook appends only while it exists. No output is logged.
    the learner's ~/.zshrc / ~/.bashrc one guarded line, `[ -f ~/.miyagi/shell-hook.zsh ] && . ~/.miyagi/...  # miyagi
                                       shell hook`. Only with the learner's consent: the app's Settings (main
                                       feature shellHook.ts) adds and removes it; nothing in the engine writes rc
                                       files. rc_status() says whether it is there.

pump() reads new log lines and hands each one to server.workspace.vscode_ext.record_event as a command_start /
command_end with source "shell", the shape the companion sends, so session._need_run, terminal_run.live_start and
the checks read them with no other change. A command from VS Code's own terminal (TERM_PROGRAM=vscode) is dropped
while the companion reports commands itself, so one run never counts twice.

Off unless enable() (the engine turns it on at start, like scene_refresh): tests and evals never touch ~/.miyagi.
"""
from __future__ import annotations

import contextlib
import json
import logging
import os
import threading
from pathlib import Path

log = logging.getLogger(__name__)

DIR_ENV = "MIYAGI_DOT_DIR"  # tests: a temp folder instead of ~/.miyagi
MAX_LOG_BYTES = 1024 * 1024  # a lesson's log past 1 MB starts over (a loop in the shell, a pasted script)
MAX_CMD_CHARS = 4000
RC_MARK = "# miyagi shell hook"

_on = False
_lock = threading.Lock()
_offset = 0  # bytes of shell.log already pumped
_n = 0  # ids for the pumped commands


def home() -> Path:
    return Path(os.environ.get(DIR_ENV) or Path.home() / ".miyagi").expanduser()


def log_path() -> Path:
    return home() / "shell.log"


def marker_path() -> Path:
    return home() / "lesson.on"


def hook_path(shell: str) -> Path:
    return home() / f"shell-hook.{'bash' if shell == 'bash' else 'zsh'}"


# ---------------------------------------------------------------- the hook scripts
# Both escape the command for JSON with parameter expansion only (no subprocess per prompt): \ " newline tab CR, and
# drop any other control character. The reader skips a line that still fails to parse.
_ESC = r'''_miyagi_json() {
  local s="$1"
  s=${s//\\/\\\\}; s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}; s=${s//$'\t'/\\t}; s=${s//$'\r'/\\r}
  s=${s//[[:cntrl:]]/}
  REPLY=$s
}
_miyagi_on() {
  [[ -f "$_MIYAGI_LOG" && -f "$_MIYAGI_ON" ]] || return 1
  local pid; read -r pid < "$_MIYAGI_ON" 2>/dev/null
  [[ -n "$pid" && "$pid" != *[!0-9]* ]] && kill -0 "$pid" 2>/dev/null
}'''

ZSH_HOOK = r'''# miyagi: logs the commands you run to ~/.miyagi/shell.log, only while a miyagi lesson is running.
# Remove it in miyagi's Settings (or delete the "miyagi shell hook" line in ~/.zshrc).
[[ -n "$_MIYAGI_HOOKED" ]] && return 0
_MIYAGI_HOOKED=1
_MIYAGI_DIR="${MIYAGI_DOT_DIR:-$HOME/.miyagi}"
_MIYAGI_LOG="$_MIYAGI_DIR/shell.log"
_MIYAGI_ON="$_MIYAGI_DIR/lesson.on"
''' + _ESC + r'''
_miyagi_preexec() {
  _miyagi_cmd="$1"; _miyagi_t0=$EPOCHREALTIME
  _miyagi_on || return 0
  local REPLY c d
  _miyagi_json "$1"; c=$REPLY; _miyagi_json "$PWD"; d=$REPLY
  print -r -- "{\"ev\":\"start\",\"cmd\":\"$c\",\"cwd\":\"$d\",\"t\":$_miyagi_t0,\"pid\":$$,\"term\":\"${TERM_PROGRAM:-}\"}" >> "$_MIYAGI_LOG" 2>/dev/null
}
_miyagi_precmd() {
  local code=$?
  [[ -n "$_miyagi_cmd" ]] || return 0
  local cmd="$_miyagi_cmd" t0="$_miyagi_t0"; _miyagi_cmd=""
  _miyagi_on || return 0
  local REPLY c d
  _miyagi_json "$cmd"; c=$REPLY; _miyagi_json "$PWD"; d=$REPLY
  print -r -- "{\"ev\":\"end\",\"cmd\":\"$c\",\"exit\":$code,\"cwd\":\"$d\",\"t\":$EPOCHREALTIME,\"t0\":$t0,\"pid\":$$,\"term\":\"${TERM_PROGRAM:-}\"}" >> "$_MIYAGI_LOG" 2>/dev/null
}
zmodload zsh/datetime 2>/dev/null
autoload -Uz add-zsh-hook
add-zsh-hook preexec _miyagi_preexec
add-zsh-hook precmd _miyagi_precmd
'''

# bash has no preexec without a DEBUG trap (which other tools own): PROMPT_COMMAND reads the command just run from
# history. A prompt with no new history entry (Enter on an empty line) logs nothing.
BASH_HOOK = r'''# miyagi: logs the commands you run to ~/.miyagi/shell.log, only while a miyagi lesson is running.
# Remove it in miyagi's Settings (or delete the "miyagi shell hook" line in ~/.bashrc).
[[ -n "$_MIYAGI_HOOKED" ]] && return 0
_MIYAGI_HOOKED=1
_MIYAGI_DIR="${MIYAGI_DOT_DIR:-$HOME/.miyagi}"
_MIYAGI_LOG="$_MIYAGI_DIR/shell.log"
_MIYAGI_ON="$_MIYAGI_DIR/lesson.on"
''' + _ESC + r'''
_miyagi_last=""; _miyagi_seen=0
_miyagi_prompt() {
  local code=$?
  local h; h=$(HISTTIMEFORMAT= history 1)
  if (( ! _miyagi_seen )); then _miyagi_seen=1; _miyagi_last=$h; return $code; fi
  [[ -n "$h" && "$h" != "$_miyagi_last" ]] || return $code
  _miyagi_last=$h
  _miyagi_on || return $code
  local cmd="${h#*[0-9]  }" REPLY c d
  _miyagi_json "$cmd"; c=$REPLY; _miyagi_json "$PWD"; d=$REPLY
  printf '{"ev":"end","cmd":"%s","exit":%d,"cwd":"%s","t":%s,"pid":%d,"term":"%s"}\n' "$c" "$code" "$d" "${EPOCHREALTIME:-$(date +%s)}" "$$" "${TERM_PROGRAM:-}" >> "$_MIYAGI_LOG" 2>/dev/null
  return $code
}
case ";${PROMPT_COMMAND:-};" in *";_miyagi_prompt;"*) ;; *) PROMPT_COMMAND="_miyagi_prompt${PROMPT_COMMAND:+;$PROMPT_COMMAND}" ;; esac
'''


def rc_line(shell: str) -> str:
    """The one line the app adds to the learner's rc file (with their consent). Guarded: with miyagi gone, it does
    nothing."""
    name = hook_path(shell).name
    return f'[ -f "$HOME/.miyagi/{name}" ] && . "$HOME/.miyagi/{name}"  {RC_MARK}'


def rc_files() -> dict[str, Path]:
    h = Path.home()
    return {"zsh": h / ".zshrc", "bash_profile": h / ".bash_profile", "bash": h / ".bashrc"}


def rc_status() -> dict[str, bool]:
    """Which rc files carry miyagi's line (the learner said yes in Settings). Reads only those two files' lines."""
    out = {}
    for shell, p in rc_files().items():
        try:
            out[shell] = any(RC_MARK in ln for ln in p.read_text(encoding="utf-8", errors="replace").splitlines())
        except OSError:
            out[shell] = False
    return out


def write_hooks() -> bool:
    """Write (or refresh) both hook scripts in ~/.miyagi. They are inert until an rc file sources them, and then log
    only during a lesson. False when the folder can't be written."""
    try:
        home().mkdir(parents=True, exist_ok=True)
        for shell, text in (("zsh", ZSH_HOOK), ("bash", BASH_HOOK)):
            p = hook_path(shell)
            if not p.exists() or p.read_text(encoding="utf-8") != text:
                tmp = p.with_suffix(p.suffix + ".tmp")
                tmp.write_text(text, encoding="utf-8")
                os.replace(tmp, p)
        return True
    except OSError as exc:
        log.warning("shell hook: cannot write %s: %s", home(), exc)
        return False


# ---------------------------------------------------------------- lesson on / off
def enable(on: bool = True) -> None:
    """The engine turns the hook's lesson switch on at start (server/orchestrator/main.py); off in tests and evals."""
    global _on
    _on = bool(on)
    if _on:
        write_hooks()


def enabled() -> bool:
    return _on


def lesson_started(pid: int | None = None) -> None:
    """A lesson is ready: an empty 0600 shell.log and the marker with this engine's pid. Nothing unless enable()."""
    global _offset
    if not _on:
        return
    with _lock:
        try:
            home().mkdir(parents=True, exist_ok=True)
            fd = os.open(log_path(), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            os.close(fd)
            os.chmod(log_path(), 0o600)
            marker_path().write_text(f"{pid or os.getpid()}\n", encoding="utf-8")
            _offset = 0
        except OSError as exc:
            log.warning("shell hook: cannot start the lesson log: %s", exc)


def lesson_ended() -> None:
    """The lesson is over: the hook stops logging and the log is deleted (nothing kept between lessons)."""
    global _offset
    with _lock:
        for p in (marker_path(), log_path()):
            with contextlib.suppress(OSError):
                p.unlink()
        _offset = 0


# ---------------------------------------------------------------- reading
def parse_line(line: str) -> dict | None:
    """One log line as {ev, cmd, exit, cwd, t, t0, pid, term}, or None (a torn or garbled line)."""
    try:
        d = json.loads(line)
    except ValueError:
        return None
    if not isinstance(d, dict) or d.get("ev") not in ("start", "end") or not isinstance(d.get("cmd"), str):
        return None
    cmd = d["cmd"].strip()[:MAX_CMD_CHARS]
    if not cmd:
        return None
    out = {"ev": d["ev"], "cmd": cmd, "cwd": str(d.get("cwd") or ""), "pid": d.get("pid"),
           "term": str(d.get("term") or "")}
    for k in ("t", "t0"):
        try:
            out[k] = float(d[k]) if d.get(k) is not None else None
        except (TypeError, ValueError):
            out[k] = None
    if d["ev"] == "end":
        try:
            out["exit"] = int(d.get("exit"))
        except (TypeError, ValueError):
            out["exit"] = None
    return out


def read_new() -> list[dict]:
    """Log entries appended since the last read (whole lines only). A log that shrank (a new lesson) is read from the
    start; one past MAX_LOG_BYTES is emptied after reading."""
    global _offset
    p = log_path()
    with _lock:
        try:
            size = p.stat().st_size
        except OSError:
            return []
        if size < _offset:
            _offset = 0
        if size == _offset:
            return []
        try:
            with open(p, "rb") as fh:
                fh.seek(_offset)
                data = fh.read(min(size - _offset, MAX_LOG_BYTES))
        except OSError:
            return []
        end = data.rfind(b"\n")
        if end < 0:
            return []
        _offset += end + 1
        if _offset >= MAX_LOG_BYTES:
            with contextlib.suppress(OSError):
                os.truncate(p, 0)
            _offset = 0
    lines = data[: end + 1].decode("utf-8", errors="replace").splitlines()
    return [e for e in (parse_line(ln) for ln in lines) if e is not None]


def as_event(e: dict) -> dict:
    """A log entry in the companion's command event shape (server.workspace.vscode_ext)."""
    global _n
    _n += 1
    t0 = e.get("t0") if e["ev"] == "end" else e.get("t")
    started = int((t0 or e.get("t") or 0) * 1000)
    c = {"id": f"sh-{e.get('pid')}-{started}", "commandLine": e["cmd"], "cwd": e["cwd"], "startedAt": started,
         "outputTail": []}
    if e["ev"] == "end":
        c["exitCode"] = e.get("exit")
        c["endedAt"] = int((e.get("t") or 0) * 1000)
    return {"type": "command_end" if e["ev"] == "end" else "command_start", "source": "shell", "command": c,
            "term": e.get("term") or ""}


def pump() -> int:
    """Hand new shell commands to the companion's event stream. Returns how many went in. Never raises."""
    if not _on:
        return 0
    try:
        from server.workspace import vscode_ext as vx

        entries = read_new()
        if not entries:
            return 0
        companion = any(ev.get("source") != "shell" and ev.get("type") in ("command_end", "command_start")
                        for ev in vx.recent_events(0))
        n = 0
        for e in entries:
            if companion and e.get("term") == "vscode":
                continue  # the companion reports VS Code's terminal itself
            vx.record_event(as_event(e))
            n += 1
        return n
    except Exception:  # noqa: BLE001
        log.exception("shell hook: pump failed")
        return 0


def reset() -> None:
    """Tests."""
    global _offset, _n, _on
    _offset, _n, _on = 0, 0, False

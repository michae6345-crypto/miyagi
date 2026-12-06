"""server.workspace.shell_hook: Terminal.app / iTerm2's opt-in hook. The scripts run in real bash (and zsh when it is
installed) against a temp MIYAGI_DOT_DIR; the log feeds the companion's event stream as command_start / command_end."""
from __future__ import annotations

import json
import os
import shutil
import subprocess

import pytest

from server.orchestrator import terminal_run
from server.workspace import shell_hook as sh
from server.workspace import vscode_ext as vx

SCRIPT = 'echo hi\nfalse\ncd /tmp\necho "a \\"q\\" \\\\ b"\n\nls /nonexistent-miyagi\nexit\n'


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "m"))
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    sh.reset()
    vx.reset_events()
    yield tmp_path
    sh.lesson_ended()
    sh.reset()
    vx.reset_events()


def _run(shell: str, tmp, script: str = SCRIPT, marker_pid: int | None = None) -> None:
    h = tmp / "home"
    rc = h / (".zshrc" if shell == "zsh" else ".bashrc")
    rc.write_text(sh.rc_line(shell).replace("$HOME/.miyagi", str(tmp / "m")) + "\n")
    if marker_pid is not None:
        sh.marker_path().write_text(str(marker_pid))  # no newline: the hook still reads it
    env = {**os.environ, "HOME": str(h), "ZDOTDIR": str(h), "MIYAGI_DOT_DIR": str(tmp / "m"), "TERM_PROGRAM": "Apple_Terminal"}
    subprocess.run([shell, "-i"], input=script, text=True, env=env, capture_output=True, timeout=30, cwd=str(tmp))


def _entries() -> list[dict]:
    return [e for e in (sh.parse_line(ln) for ln in sh.log_path().read_text().splitlines()) if e]


SHELLS = [s for s in ("bash", "zsh") if shutil.which(s)]


@pytest.mark.parametrize("shell", SHELLS)
def test_real_shell_logs_commands_and_exit_codes(home, shell):
    sh.enable()
    sh.lesson_started(pid=os.getpid())  # this test process stands in for the engine
    _run(shell, home)
    ends = [e for e in _entries() if e["ev"] == "end"]
    got = [(e["cmd"], e["exit"]) for e in ends]
    assert ("echo hi", 0) in got and ("false", 1) in got
    assert any(c == "ls /nonexistent-miyagi" and x not in (0, None) for c, x in got)
    assert ('echo "a \\"q\\" \\\\ b"', 0) in got  # quotes and backslashes survive the JSON
    assert next(e for e in ends if e["cmd"] == "cd /tmp")["cwd"] == "/tmp"
    assert all(e["term"] == "Apple_Terminal" for e in ends)
    if shell == "zsh":  # preexec: a start line for each command, so a server still running counts
        assert any(e["ev"] == "start" and e["cmd"] == "echo hi" for e in _entries())


@pytest.mark.parametrize("shell", SHELLS)
def test_nothing_logged_without_a_lesson(home, shell):
    sh.enable()
    sh.lesson_started(pid=os.getpid())
    sh.marker_path().unlink()  # no lesson running
    _run(shell, home)
    assert sh.log_path().read_text() == ""


@pytest.mark.parametrize("shell", SHELLS)
def test_nothing_logged_when_the_engine_is_gone(home, shell):
    sh.enable()
    sh.lesson_started(pid=os.getpid())
    dead = subprocess.Popen(["true"])
    dead.wait()
    _run(shell, home, marker_pid=dead.pid)  # a marker left by an engine that crashed
    assert sh.log_path().read_text() == ""


def test_lesson_switch_makes_a_private_log_and_deletes_it(home):
    sh.lesson_started()
    assert not sh.log_path().exists()  # off until the engine enables it (tests and evals never touch ~/.miyagi)
    sh.enable()
    assert sh.hook_path("zsh").read_text() == sh.ZSH_HOOK and sh.hook_path("bash").read_text() == sh.BASH_HOOK
    sh.lesson_started()
    assert sh.log_path().stat().st_mode & 0o777 == 0o600
    assert sh.marker_path().read_text().strip() == str(os.getpid())
    sh.lesson_ended()
    assert not sh.log_path().exists() and not sh.marker_path().exists()


def test_reader_takes_whole_lines_and_skips_garbage(home):
    sh.enable()
    sh.lesson_started()
    good = {"ev": "end", "cmd": "git status", "exit": 0, "cwd": "/x", "t": 10.5, "t0": 10.0, "pid": 7, "term": ""}
    with open(sh.log_path(), "a") as fh:
        fh.write(json.dumps(good) + "\n" + "not json\n" + '{"ev":"end","cmd":"   "}\n' + '{"ev":"end","cmd":"half')
    got = sh.read_new()
    assert [e["cmd"] for e in got] == ["git status"] and got[0]["exit"] == 0
    with open(sh.log_path(), "a") as fh:
        fh.write('","exit":3,"t":11}\n')
    assert [(e["cmd"], e["exit"]) for e in sh.read_new()] == [("half", 3)]
    assert sh.read_new() == []


def test_pump_feeds_the_companion_stream(home):
    sh.enable()
    sh.lesson_started()
    with open(sh.log_path(), "a") as fh:
        fh.write(json.dumps({"ev": "start", "cmd": "npm run dev", "cwd": "/p", "t": 100.0, "pid": 9, "term": ""}) + "\n")
        fh.write(json.dumps({"ev": "end", "cmd": "ls", "exit": 0, "cwd": "/p", "t": 101.0, "t0": 100.5, "pid": 9,
                             "term": ""}) + "\n")
    assert sh.pump() == 2
    evs = vx.recent_events(0)
    assert [e["type"] for e in evs] == ["command_start", "command_end"]
    end = evs[1]["command"]
    assert evs[1]["source"] == "shell" and end["commandLine"] == "ls" and end["exitCode"] == 0
    assert end["startedAt"] == 100500 and end["outputTail"] == []
    assert terminal_run._here(evs[1], "/somewhere/else", "/somewhere/else")  # a Terminal anywhere counts


def test_vscode_terminal_left_to_the_companion(home):
    sh.enable()
    sh.lesson_started()
    vx.record_event({"type": "command_end", "command": {"id": 1, "commandLine": "python3 a.py", "exitCode": 0}})
    with open(sh.log_path(), "a") as fh:
        fh.write(json.dumps({"ev": "end", "cmd": "python3 a.py", "exit": 0, "t": 1.0, "term": "vscode"}) + "\n")
        fh.write(json.dumps({"ev": "end", "cmd": "ls", "exit": 0, "t": 2.0, "term": "iTerm.app"}) + "\n")
    assert sh.pump() == 1
    assert [e["command"]["commandLine"] for e in vx.recent_events(0) if e.get("source") == "shell"] == ["ls"]


def test_pump_is_off_unless_enabled(home):
    sh.log_path().parent.mkdir(parents=True)
    sh.log_path().write_text(json.dumps({"ev": "end", "cmd": "ls", "exit": 0, "t": 1.0}) + "\n")
    assert sh.pump() == 0 and vx.recent_events(0) == []


def test_rc_status_reads_only_the_marked_line(home):
    assert sh.rc_status() == {"zsh": False, "bash_profile": False, "bash": False}
    (home / "home" / ".zshrc").write_text("export PATH=x\n" + sh.rc_line("zsh") + "\n")
    assert sh.rc_status() == {"zsh": True, "bash_profile": False, "bash": False}
    assert sh.RC_MARK in sh.rc_line("bash") and "shell-hook.bash" in sh.rc_line("bash")


def test_live_start_sees_a_shell_server_still_running(home):
    sh.enable()
    sh.lesson_started()
    with open(sh.log_path(), "a") as fh:
        fh.write(json.dumps({"ev": "start", "cmd": "npm run dev", "cwd": "/elsewhere", "t": 500.0, "pid": 1}) + "\n")
    same = lambda a, b: a.strip() == b.strip()  # noqa: E731
    assert terminal_run.live_start({}, "/lesson", 400.0, "npm run dev", same) == 500.0


def test_the_app_writes_the_same_line():
    """The consent step lives in the app (app/src/main/features/shellHook.ts): its lines must be these, word for word."""
    from pathlib import Path

    ts = (Path(__file__).resolve().parents[3] / "app/src/main/features/shellHook.ts").read_text()
    for shell in ("zsh", "bash"):
        line = sh.rc_line(shell).replace("  " + sh.RC_MARK, "  ${RC_MARK}")
        assert f"{shell}: `{line}`" in ts, shell
    assert f"RC_MARK = '{sh.RC_MARK}'" in ts


def test_the_apps_engine_home_never_moves_dot_miyagi(monkeypatch, tmp_path):
    """The app starts the engine with MIYAGI_HOME=~/miyagi/engine (localEngine.ts). The shell hook, the connections
    file, miyagi's Chrome profile and the Figma plugin must stay in ~/.miyagi, where the rc line, Settings and the
    learner look: only MIYAGI_DOT_DIR moves them (tests)."""
    from server.workspace import browser_state, connections, figma_state

    monkeypatch.delenv("MIYAGI_DOT_DIR", raising=False)
    monkeypatch.setenv("MIYAGI_HOME", str(tmp_path / "miyagi" / "engine"))
    monkeypatch.setenv("HOME", str(tmp_path))
    dot = tmp_path / ".miyagi"
    assert sh.home() == dot and connections.path().parent == dot
    assert figma_state.plugin_dir().parent == dot and browser_state.profile_dir().parent == dot
    assert "MIYAGI_HOME" not in sh.ZSH_HOOK + sh.BASH_HOOK

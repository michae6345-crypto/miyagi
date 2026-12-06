"""Exact Terminal checks (Dec 6): a lesson's run step passes on a Terminal.app command the zsh hook recorded, through
the same path as VS Code's command_end (server.workspace.shell_hook -> main.companion_event -> vscode_ext): exit 0
passes, a crash fails, a run in another folder or before the step never counts."""
from __future__ import annotations

import asyncio
import tempfile
import time
from pathlib import Path

import pytest

from server.orchestrator import workspace as wsmod
from server.orchestrator.modules import Modules
from server.orchestrator.tests.test_session import Rig, run
from server.workspace import shell_hook, vscode_ext


def lesson() -> dict:
    return {
        "lesson": {"id": "lesson-hello", "title": "Run your first script", "goal": "run a python script", "mode": "lesson",
                   "libraries": {}},
        "sources": [],
        "steps": [{"id": "s1", "index": 1, "title": "Run hello.py", "kind": "run", "file": "hello.py",
                   "code": "print('hi')", "run_command": "python3 hello.py", "instructions": "Run hello.py in the terminal.",
                   # what the builder gives every run step (textlesson._finalize): graded on the run when the
                   # terminal can't be read
                   "checks": [{"id": "s1c1", "type": "screen_absent", "label": "No errors in the terminal", "app": "Terminal",
                               "pattern": r"Traceback|Error:"}], "precision_checks": [], "targets": [], "explanations": [], "hints": [], "common_mistakes": []}],
    }


@pytest.fixture
def rig(tmp_path, monkeypatch):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.setattr("server.workspace.editor.editor_id", lambda: "vscode")
    monkeypatch.setattr(wsmod, "requirements", lambda g, folder: [])
    monkeypatch.setattr(wsmod, "find_resources", lambda g: [])
    with vscode_ext._lock:  # a clean event pool: no command_end of another test
        vscode_ext._events.clear()
        vscode_ext._latest.clear()
    return Rig(tmp_path, modules=Modules(demo=False, force_stubs="lesson,coach,finder,diagrams"))


async def _start(rig) -> Path:
    await rig.s.load_graph(lesson())
    for _ in range(3):
        await rig.settle()
        await asyncio.sleep(0.02)
    wd = Path(rig.s.workdir)
    (wd / "hello.py").write_text("print('hi')\n")
    return wd


def _hook_line(code: int, cwd: Path, cmd: str, t: float) -> bytes:
    c, m = str(cwd).encode(), cmd.encode()
    return b"M1 %d %f %f %d %d\n" % (code, t, t + 0.2, len(c), len(m)) + c + m + b"\n"


async def _terminal(rig, shell_dir: Path, reader, *lines: bytes) -> None:
    """What Engine._shell_loop does each 0.5 s: new hook records in as command_end events, then a check."""
    with open(shell_dir / shell_hook.LOG, "ab") as fh:
        fh.write(b"".join(lines))
    for c in reader.read_new():
        vscode_ext.record_event({"type": "command_end", "command": c, "source": "shell"})
    await rig.s.evaluate("run_end")
    await rig.settle()


def test_a_terminal_run_passes_the_run_step_and_a_crash_does_not(rig, tmp_path):
    shell_dir = tmp_path / "shell"
    shell_dir.mkdir()
    reader = shell_hook.Reader(shell_dir)

    async def go():
        wd = await _start(rig)
        now = time.time() + 1
        other = Path(tempfile.mkdtemp(prefix="not-the-lesson-"))  # a folder outside the lesson's
        assert not str(other).startswith(str(wd))
        await _terminal(rig, shell_dir, reader, _hook_line(0, other, "python3 hello.py", now))
        assert not rig.of("step.passed")
        await _terminal(rig, shell_dir, reader, _hook_line(0, wd, "python3 hello.py", rig.s._step_wall_t0 - 60))  # before the step
        assert not rig.of("step.passed")
        await _terminal(rig, shell_dir, reader, _hook_line(1, wd, "python3 hello.py", now))  # it crashed
        assert not rig.of("step.passed")
        rows = [c for c in rig.of("check.updated") if c["checkId"] == "s1-ran"]
        assert rows and rows[-1]["status"] == "fail"
        await _terminal(rig, shell_dir, reader, _hook_line(0, wd, "python3 hello.py", now + 2))  # fixed, run again
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"]

    run(go())

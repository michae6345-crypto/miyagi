"""Exact Terminal checks (Dec 6, integrations): the zsh hook's records (format M1) as the engine reads them. The hook
text is the app's own (app/src/main/features/shellhook.ts HOOK_ZSH, the one place it lives); where zsh is installed a
real interactive zsh runs it."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from server.workspace import shell_hook as sh

TS = Path(__file__).resolve().parents[3] / "app" / "src" / "main" / "features" / "shellhook.ts"


def hook_text() -> str:
    """HOOK_ZSH from the TypeScript template literal, unescaped as JavaScript would."""
    src = TS.read_text(encoding="utf-8")
    body = src.split("export const HOOK_ZSH = `", 1)[1].split("\n`\n", 1)[0] + "\n"
    return re.sub(r"\\([\\$`])", r"\1", body)


def rec(code: int, cwd: str, cmd: str, t0: float = 100.0, t1: float = 101.5) -> bytes:
    c, m = cwd.encode(), cmd.encode()
    return b"M1 %d %f %f %d %d\n" % (code, t0, t1, len(c), len(m)) + c + m + b"\n"


def test_parse_records_whole_and_skips_junk():
    data = rec(0, "/l", "echo hi") + b"garbage line\n" + rec(3, "/l", "two\nlines \t é") + rec(1, "/l", "part")[:-3]
    cmds, used = sh.parse(data)
    assert [(c["exitCode"], c["commandLine"]) for c in cmds] == [(0, "echo hi"), (3, "two\nlines \t é")]
    assert cmds[0] == {"commandLine": "echo hi", "exitCode": 0, "outputTail": [], "cwd": "/l", "startedAt": 100000,
                       "endedAt": 101500, "source": "shell"}
    assert used == len(data) - len(rec(1, "/l", "part")[:-3])  # the half-written record waits for the next read


def test_reader_follows_the_log_and_starts_over_when_emptied(tmp_path):
    r = sh.Reader(tmp_path)
    assert r.read_new() == []
    (tmp_path / sh.LOG).write_bytes(rec(0, "/l", "a"))
    assert [c["id"] for c in r.read_new()] == ["shell-1"]
    with open(tmp_path / sh.LOG, "ab") as fh:
        fh.write(rec(1, "/l", "b"))
    assert [c["commandLine"] for c in r.read_new()] == ["b"] and r.read_new() == []
    sh.set_active(False, tmp_path)  # a lesson ended: the log is emptied
    assert (tmp_path / sh.LOG).read_bytes() == b""
    (tmp_path / sh.LOG).write_bytes(rec(0, "/l", "c"))
    assert [c["commandLine"] for c in r.read_new()] == ["c"]


def test_flag_follows_set_active(tmp_path):
    sh.set_active(True, tmp_path / "s")
    assert (tmp_path / "s" / sh.FLAG).exists()
    sh.set_active(False, tmp_path / "s")
    assert not (tmp_path / "s" / sh.FLAG).exists()


@pytest.mark.skipif(not shutil.which("zsh"), reason="zsh is not installed")
def test_a_real_zsh_running_the_apps_hook(tmp_path):
    home, sd = tmp_path, tmp_path / ".miyagi" / "shell"
    sd.mkdir(parents=True)
    (sd / "hook.zsh").write_text(hook_text())
    (home / ".zshrc").write_text(f'[[ -f "$HOME/.miyagi/shell/hook.zsh" ]] && source "$HOME/.miyagi/shell/hook.zsh"\n')
    (home / "lesson").mkdir()
    sh.set_active(True, sd)
    script = f"cd {home / 'lesson'}\npython3 -c 'print(1)'\npython3 -c 'import sys; sys.exit(2)'\nexit\n"
    subprocess.run(["zsh", "-i"], input=script, text=True, capture_output=True, timeout=30,
                   env={"HOME": str(home), "ZDOTDIR": str(home), "PATH": os.environ["PATH"], "TERM": "dumb"})
    cmds = sh.Reader(sd).read_new()
    runs = [(c["exitCode"], c["commandLine"], c["cwd"]) for c in cmds if c["commandLine"].startswith("python3")]
    assert runs == [(0, "python3 -c 'print(1)'", str(home / "lesson")), (2, "python3 -c 'import sys; sys.exit(2)'", str(home / "lesson"))]
    assert all(c["endedAt"] >= c["startedAt"] > 0 for c in cmds)

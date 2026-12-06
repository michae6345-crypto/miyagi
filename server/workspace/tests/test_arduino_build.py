"""server.workspace.arduino_build: the lesson sketch's build result as an Arduino check reads it. No real arduino-cli
here: a stand-in script prints what arduino-cli 1.x prints for a good and a broken sketch."""
from __future__ import annotations

import os
import stat
import time

import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.workspace import arduino_build as ab

FAKE = r'''#!/bin/sh
if [ "$1" = "version" ]; then echo "arduino-cli  Version: 1.1.1 Commit: fa6eafcb Date: 2024-11-22T09:31:36Z"; exit 0; fi
# compile --fqbn <fqbn> <sketch dir>
echo "$@" >> "$(dirname "$0")/calls.txt"
if grep -q "pinMod(" "$4"/*.ino; then
  echo "$4/Blink.ino: In function 'void setup()':" >&2
  echo "$4/Blink.ino:5:3: error: 'pinMod' was not declared in this scope; did you mean 'pinMode'?" >&2
  echo "Compilation error: 'pinMod' was not declared in this scope; did you mean 'pinMode'?" >&2
  exit 1
fi
echo "Sketch uses 924 bytes (2%) of program storage space. Maximum is 32256 bytes."
echo "Global variables use 9 bytes (0%) of dynamic memory, leaving 2039 bytes for local variables. Maximum is 2048 bytes."
'''

GOOD = "void setup() {\n  pinMode(13, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(13, HIGH);\n  delay(1000);\n}\n"


@pytest.fixture
def lesson(tmp_path, monkeypatch):
    tools = tmp_path / "tools"
    tools.mkdir()
    exe = tools / "arduino-cli"
    exe.write_text(FAKE)
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv("MIYAGI_ARDUINO_CLI", str(exe))
    wd = tmp_path / "lesson"
    (wd / "Blink").mkdir(parents=True)
    (wd / "Blink" / "Blink.ino").write_text(GOOD)
    ab.reset()
    yield wd
    ab.reset()


def test_finds_the_sketch_folder(lesson):
    assert ab.find_sketch(lesson) == lesson / "Blink"
    (lesson / "Blink" / "sketch.yaml").write_text("default_fqbn: arduino:avr:nano\n")
    assert ab._fqbn(lesson / "Blink") == "arduino:avr:nano"
    (lesson / "Blink" / "sketch.yaml").write_text("default_fqbn: ; rm -rf /\n")
    assert ab._fqbn(lesson / "Blink") == ab.DEFAULT_FQBN


def test_good_and_broken_sketch(lesson):
    text = ab.compile_text(lesson / "Blink")
    assert text.splitlines() == ["arduino-cli: 1.1.1", "sketch Blink: Blink/Blink.ino", "board: arduino:avr:uno",
                                 "build: ok", "program storage: 924 bytes (2%)", "memory: 9 bytes (0%)"]
    (lesson / "Blink" / "Blink.ino").write_text(GOOD.replace("pinMode(", "pinMod("))
    bad = ab.compile_text(lesson / "Blink").splitlines()
    assert "build: failed" in bad
    assert "error: Blink.ino:5:3: error: 'pinMod' was not declared in this scope; did you mean 'pinMode'?" in bad


def test_not_installed(lesson, monkeypatch):
    monkeypatch.setenv("MIYAGI_ARDUINO_CLI", str(lesson / "nope"))
    assert ab.compile_text(lesson / "Blink").splitlines()[0] == "arduino-cli: not installed"


def test_checks_read_the_build_and_recompile_only_on_change(lesson):
    step = {"id": "s2", "checks": [{"id": "c1", "type": "file_contains", "file": "arduino-build.txt",
                                    "pattern": r"^build: ok$"}]}
    ctx = RunContext(workdir=str(lesson))
    assert evaluate_step(step, ctx)[0]["status"] == "fail"  # off: nothing compiled, nothing written
    ab.enable()
    ab.refresh(lesson / "arduino-build.txt", wait=True)
    assert evaluate_step(step, ctx)[0]["status"] == "pass"
    calls = (lesson.parent / "tools" / "calls.txt").read_text().splitlines()
    assert len(calls) == 1 and calls[0].startswith("compile --fqbn arduino:avr:uno")
    ab.refresh(lesson / "arduino-build.txt", wait=True)
    assert len((lesson.parent / "tools" / "calls.txt").read_text().splitlines()) == 1  # unchanged: no new build
    time.sleep(0.01)
    (lesson / "Blink" / "Blink.ino").write_text(GOOD.replace("pinMode(", "pinMod("))
    os.utime(lesson / "Blink" / "Blink.ino", (time.time() + 5, time.time() + 5))
    ab.refresh(lesson / "arduino-build.txt", wait=True)
    assert "build: failed" in (lesson / "arduino-build.txt").read_text()
    assert evaluate_step(step, ctx)[0]["status"] == "fail"

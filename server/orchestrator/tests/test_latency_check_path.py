"""Check my work does not wait for things that don't depend on each other, and the disk read behind "the screen is ahead
of the disk" is remembered until the file changes.
Run: env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest server/orchestrator/tests/test_latency_check_path.py -q"""

from __future__ import annotations

import asyncio
import os

from server.orchestrator.session import LessonSession
from server.orchestrator.tests.test_check_live import _nn_rig, _to_step
from server.orchestrator.tests.test_session import run


def test_the_fresh_capture_runs_beside_the_save_not_after_it(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    log: list[str] = []

    async def fresh_frame(timeout):
        log.append("capture start")
        await asyncio.sleep(0.05)
        log.append("capture end")
        return True

    async def save(step):
        log.append("save start")
        await asyncio.sleep(0.2)
        log.append("save end")
        return False

    screen.fresh_frame = fresh_frame

    async def go():
        _before, after = await _to_step(rig, screen, "nn3")
        (rig.workdir / "nn.py").write_text(after, encoding="utf-8")
        screen.text["Code"] = ["nn.py", *after.splitlines()]
        rig.s._save_step_file = save
        log.clear()
        await rig.s.action("check_step")
        await rig.settle()

    run(go())
    assert log.index("capture start") < log.index("save end")  # the capture did not wait for the save
    assert "nn3" in [p["stepId"] for p in rig.of("step.passed")]  # and the verdict is the same


def test_disk_lines_are_read_once_per_file_state(tmp_path):
    s = LessonSession.__new__(LessonSession)
    f = tmp_path / "nn.py"
    f.write_text("a = 1\nb = 2\n", encoding="utf-8")
    first = s._disk_lines(f)
    assert s._disk_lines(f) is first  # the same read, not a new one
    st = f.stat()
    f.write_text("a = 1\nc = 3\n", encoding="utf-8")
    os.utime(f, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000))
    again = s._disk_lines(f)
    assert again is not first and any("c = 3" in x or "c=3" in x for x in again)
    f.unlink()
    assert s._disk_lines(f) == frozenset()

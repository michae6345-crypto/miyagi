"""Review round 2 (Nov 29): the normal path never says "Different copy" without a real signal (window titles, S2,
the companion). A slow autosave, a steady typing stretch and a stale hold before Do it for me all stay quiet.
Offline: the curated lesson, no screen capture, no companion, no model."""

import asyncio

from server.orchestrator.tests.test_check_live import _nn_rig, _to_step, _check_cards, _no_user_settings  # noqa: F401
from server.orchestrator.tests.test_session import run


def test_slow_autosave_1_5s_on_check(tmp_path, monkeypatch):
    """Autosave lands 1.5 s after Check (low-end Mac / autoSaveDelay 1500): should pass, never 'Different copy'."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        _b, after = await _to_step(rig, screen, "nn3")
        screen.text["Code"] = ["nn.py", *after.splitlines()]

        async def autosave():
            await asyncio.sleep(1.5)
            (rig.workdir / "nn.py").write_text(after, encoding="utf-8")

        saver = asyncio.ensure_future(autosave())
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        await saver
        print("CARDS A", [c["title"] for c in _check_cards(rig, mark)])
        assert not any(c["title"].startswith("Different copy") for c in _check_cards(rig, mark))

    run(go())


def test_typing_stretch_then_all_green(tmp_path, monkeypatch):
    """Learner types steadily (no 1 s pause): a first complete step line was seen 10 s ago, the last line just typed."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        before, after = await _to_step(rig, screen, "nn3")
        new = [l for l in after.splitlines() if l not in before.splitlines()]
        partial = before.rstrip("\n").splitlines() + new[:2]
        mark = rig.mark()
        screen.text["Code"] = ["nn.py", *partial]
        await rig.s.evaluate("screen")
        await rig.settle()
        rig.clock.t += 10
        screen.text["Code"] = ["nn.py", *after.splitlines()]  # last keystroke just now
        await rig.s.evaluate("screen")
        await rig.settle()
        print("CARDS B", [c["title"] for c in _check_cards(rig, mark)])
        assert not any(c["title"].startswith("Different copy") for c in _check_cards(rig, mark))

    run(go())


def test_stale_ahead_then_do_it_for_me(tmp_path, monkeypatch):
    """Screen was ahead once, the autosave then wrote it (no evaluation since), Do it for me 5 s later."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        before, after = await _to_step(rig, screen, "nn3")
        wrong = after.replace("20000", "200")
        screen.text["Code"] = ["nn.py", *wrong.splitlines()]
        await rig.s.evaluate("screen")
        await rig.settle()
        print("SINCE", rig.s._ahead_since)
        (rig.workdir / "nn.py").write_text(wrong, encoding="utf-8")  # autosave (no evaluation ran after)
        rig.clock.t += 5
        rig.s.last_offtrack = {"stepId": "nn3", "diff": {"file": "nn.py", "yours": "x", "expected": "y"}}
        assert rig.s._screen_ahead(rig.s.step) is None  # the autosave wrote it: nothing ahead any more
        mark = rig.mark()
        await rig.s.action("apply_fix")
        await rig.settle()
        print("CARDS C", [c["title"] for c in _check_cards(rig, mark)])
        assert not any(c["title"].startswith("Different copy") for c in _check_cards(rig, mark))

    run(go())

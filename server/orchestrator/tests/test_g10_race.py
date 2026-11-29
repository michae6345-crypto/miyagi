"""G10 review round 2 (the reviewer's repros): a watcher poll during Do it for me's own check is the engine's write, not
a learner save; a Check my work pressed during the press still shows its red rows."""
import asyncio
from server.orchestrator.tests.test_session import _lesson_rig, _text_lesson, run


def _build():
    async def build(goal, workdir, on_update=None, **kw):
        g = _text_lesson()
        doc = {"type": "file_contains", "label": "add() has a docstring", "file": "calc.py", "pattern": r'"""'}
        g["steps"][0]["checks"] = [{"id": "s1c1", **doc}]
        g["steps"][0]["precision_checks"].append({"id": "s1p2", **doc})
        return g
    return build


def test_watcher_poll_during_the_press_own_check(tmp_path, monkeypatch):
    """The 0.5 s watcher polls while the press's own evaluate holds the lock (its gate runs in a worker thread)."""
    rig, screen, calls = _lesson_rig(tmp_path, monkeypatch, _build())
    spoke = []
    rig.s._consider_speaking = lambda *a, **k: spoke.append(a)
    orig = rig.s._gate_off_loop
    state = {"done": False, "task": None}

    async def gate(*a, **k):
        if rig.s._quiet() and not state["done"] and (tmp_path / "calc.py").read_text().strip():
            state["done"] = True
            state["task"] = asyncio.ensure_future(rig.s.on_file_change([str(tmp_path / "calc.py")]))
            await asyncio.sleep(0)
        r = await orig(*a, **k)
        await asyncio.sleep(0.01)  # the worker thread takes a moment
        return r

    rig.s._gate_off_loop = gate

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()
        rig.clock.t += 60
        n = len(rig.of("check.updated"))
        await rig.s.action("apply_fix")
        if state["task"]:
            await state["task"]
        await rig.settle()
        return rig.of("check.updated")[n:], [c for c in rig.of("card")]

    after, cards = run(go())
    assert state["done"]
    fails = [u for u in after if u["status"] == "fail"]
    assert not fails, fails
    assert not spoke, spoke


def test_check_my_work_during_the_press(tmp_path, monkeypatch):
    rig, screen, calls = _lesson_rig(tmp_path, monkeypatch, _build())
    orig = rig.s.evaluate
    state = {"task": None}

    async def ev(trigger):
        if trigger == "file" and rig.s._quiet() and state["task"] is None:
            state["task"] = asyncio.ensure_future(orig("check"))
            await asyncio.sleep(0)
        await orig(trigger)

    rig.s.evaluate = ev

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()
        rig.clock.t += 60
        n = len(rig.of("check.updated"))
        await rig.s.action("apply_fix")
        if state["task"]:
            await state["task"]
        await rig.settle()
        return rig.of("check.updated")[n:]

    after = run(go())
    assert [u for u in after if u["status"] == "fail"], "Check my work's red row was hidden"

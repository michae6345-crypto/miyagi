"""G10 review round 1 (Nov 28): one-press Do it for me must not (1) offer an Undo that restores another write,
(2) turn rows red when the file watcher later sees the engine's own write, or (3) say "Added" when it replaced the
learner's code. The first two are the reviewer's repro tests (scratchpad test_g10_probe.py), with assertions."""

from server.orchestrator.tests.test_session import _lesson_rig, _text_lesson, run


def test_watcher_after_press_turns_rows_red(tmp_path, monkeypatch):
    async def build(goal, workdir, on_update=None, **kw):
        g = _text_lesson()
        doc = {"type": "file_contains", "label": "add() has a docstring", "file": "calc.py", "pattern": r'"""'}
        g["steps"][0]["checks"] = [{"id": "s1c1", **doc}]
        g["steps"][0]["precision_checks"].append({"id": "s1p2", **doc})
        return g

    rig, screen, calls = _lesson_rig(tmp_path, monkeypatch, build)

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()
        rig.clock.t += 60
        await rig.s.action("apply_fix")
        await rig.settle()
        n = len(rig.of("check.updated"))
        await rig.s.on_file_change([str(tmp_path / "calc.py")])  # the 0.5 s watcher sees the engine's own write
        await rig.settle()
        return rig.of("check.updated")[n:]

    after = run(go())
    assert not [u for u in after if u["status"] == "fail"]
    assert rig.s._own_write is None  # used once: the learner's next save is theirs again


def test_already_in_undo_restores_an_older_step(tmp_path, monkeypatch):
    async def build(goal, workdir, on_update=None, **kw):
        g = _text_lesson()
        doc = {"type": "file_contains", "label": "sub() has a docstring", "file": "calc.py", "pattern": r'"""'}
        g["steps"][1]["checks"] = [{"id": "s2c1", **doc}]
        g["steps"][1]["precision_checks"].append({"id": "s2p2", **doc})
        return g

    rig, screen, calls = _lesson_rig(tmp_path, monkeypatch, build)
    p = tmp_path / "calc.py"

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()
        rig.clock.t += 60
        await rig.s.action("apply_fix")  # step 1: typed on disk
        await rig.settle()
        for _ in range(5):
            if rig.s.step and rig.s.step["id"] == "s2":
                break
            rig.clock.t += 10
            await rig.s.tick()
            await rig.settle()
        assert rig.s.step["id"] == "s2" and rig.s.undo is None  # step 1's Undo stayed with step 1
        p.write_text(p.read_text() + "\ndef sub(a, b):\n    return a - b\n")
        rig.clock.t += 60
        await rig.s.action("apply_fix")  # step 2: code already there
        await rig.settle()
        card = rig.of("card")[-1]
        assert card["title"] == "Typed it in calc.py" and "undo" not in (card.get("actions") or [])
        await rig.s.action("undo")
        await rig.settle()

    run(go())
    assert "def add(a, b):" in p.read_text() and "def sub(a, b):" in p.read_text()


def test_do_it_for_me_says_it_replaced_the_learners_version(tmp_path, monkeypatch):
    async def build(goal, workdir, on_update=None, **kw):
        g = _text_lesson()  # only a screen row (VS Code not redrawn yet): the "Done" card says what changed
        g["steps"][0]["precision_checks"] = []
        g["steps"][0]["checks"] = [{"id": "s1c1", "type": "screen_contains", "label": "add() on screen", "app": "Code",
                                    "pattern": "never on this screen"}]
        return g

    rig, screen, calls = _lesson_rig(tmp_path, monkeypatch, build)
    p = tmp_path / "calc.py"

    async def go():
        await rig.s.learn("build a calculator in Python", mode="lesson")
        await rig.settle()
        p.write_text("def add(a, b):\n    return a - b\n")  # the learner's own (wrong) add
        rig.clock.t += 60
        await rig.s.action("apply_fix")
        await rig.settle()

    run(go())
    assert p.read_text().count("def add(") == 1 and "return a + b" in p.read_text()
    card = [c for c in rig.of("card") if c.get("stepId") == "s1"][-1]
    assert card["title"] == "Done" and card["body"] == "Put def add(a, b) in place of yours in calc.py."
    assert card["actions"] == ["undo"]  # this press's own write: its Undo is the learner's version

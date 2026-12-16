"""Put VS Code beside the panel (resnap.py): one calm card per step when the lesson window is maximized, full screen or
dragged under the panel; "Fit it beside" goes through the existing layout.fit path; "Not now" is remembered for the
lesson; a small overlap is ignored; nothing ever moves without the press. Fake window rects, no real window."""

from __future__ import annotations

import asyncio

from server.orchestrator import resnap, stubs
from server.orchestrator.tests.test_layout_fit import FakeWS, _lesson, _rig
from server.orchestrator.tests.test_launch_contract import quiet_env  # noqa: F401 - fixture
from server.workspace import editor as editor_mod

PANEL = {"x": 1048.0, "y": 69.0, "w": 360.0, "h": 761.0}
BESIDE = {"rect": {"x": 0, "y": 69, "w": 1040, "h": 761}, "fullscreen": False}
MAXIMIZED = {"rect": {"x": 0, "y": 25, "w": 1440, "h": 800}, "fullscreen": False}
FULL = {"rect": {"x": 0, "y": 0, "w": 1440, "h": 900}, "fullscreen": True}
UNDER = {"rect": {"x": 700, "y": 100, "w": 700, "h": 600}, "fullscreen": False}  # dragged right, under the panel
GRAZE = {"rect": {"x": 0, "y": 69, "w": 1100, "h": 761}, "fullscreen": False}  # 52 pt over: ignored


def _cards(fake):
    return [c for c in fake.of("card") if c["title"] == resnap.OFFER_TITLE]


def _go(monkeypatch, layout, reads=2, fit="fitted"):
    eng, fake, seen = _rig(monkeypatch, fit, layout)
    monkeypatch.setattr(editor_mod, "panel_rect", lambda: dict(PANEL))

    async def go():
        await _lesson(eng)
        for _ in range(reads):
            await eng.session._layout_editor_check()
        return eng

    return eng, fake, seen, go


def test_pure_rules():
    assert resnap.covered(MAXIMIZED["rect"], PANEL)
    assert resnap.covered(UNDER["rect"], PANEL)
    assert resnap.covered(FULL["rect"], PANEL, fullscreen=True)
    assert not resnap.covered(BESIDE["rect"], PANEL)
    assert not resnap.covered(GRAZE["rect"], PANEL)
    assert not resnap.covered(None, PANEL) and not resnap.covered(MAXIMIZED["rect"], None)


def test_maximized_offers_one_card_once_steady(quiet_env, monkeypatch):
    eng, fake, seen, go = _go(monkeypatch, MAXIMIZED, reads=1)
    asyncio.run(go())
    assert _cards(fake) == []  # one read: the learner may still be dragging
    eng2, fake2, seen2, go2 = _go(monkeypatch, MAXIMIZED, reads=4)
    asyncio.run(go2())
    cards = _cards(fake2)
    assert len(cards) == 1 and cards[0]["kind"] == "step" and cards[0]["actions"] == ["fit_window", "fit_window_no"]
    assert len(cards[0]["title"].split()) <= 12 and seen2 == []  # nothing moved without the press


def test_full_screen_and_dragged_under_the_panel_offer(quiet_env, monkeypatch):
    for layout in (FULL, UNDER):
        eng, fake, seen, go = _go(monkeypatch, layout, reads=2)
        asyncio.run(go())
        assert len(_cards(fake)) == 1 and seen == []


def test_small_overlap_and_beside_are_ignored(quiet_env, monkeypatch):
    for layout in (GRAZE, BESIDE):
        eng, fake, seen, go = _go(monkeypatch, layout, reads=4)
        asyncio.run(go())
        assert _cards(fake) == []


def test_a_moving_window_is_left_alone(quiet_env, monkeypatch):
    eng, fake, seen, go = _go(monkeypatch, MAXIMIZED, reads=0)

    async def drag():
        await go()
        for x in (600, 650, 700, 750):
            monkeypatch.setattr(editor_mod, "lesson_window_layout",
                                lambda folder, x=x, **k: {"rect": {"x": x, "y": 100, "w": 700, "h": 600}, "fullscreen": False})
            await eng.session._layout_editor_check()

    asyncio.run(drag())
    assert _cards(fake) == []


def test_press_refits_through_the_layout_fit_path_and_no_repeat_on_the_step(quiet_env, monkeypatch):
    eng, fake, seen, go = _go(monkeypatch, MAXIMIZED, reads=3)

    async def run():
        await go()
        await eng.dispatch({"type": "action", "payload": {"kind": "fit_window"}}, ws=fake)
        for _ in range(3):
            await eng.session._layout_editor_check()

    asyncio.run(run())
    assert seen == [eng.session.workdir]  # fit_lesson_window called once, with the lesson folder
    assert len(_cards(fake)) == 1  # still maximized (fake), same step: asked once


def test_no_is_remembered_for_the_lesson(quiet_env, monkeypatch):
    eng, fake, seen, go = _go(monkeypatch, MAXIMIZED, reads=3)

    async def run():
        await go()
        await eng.dispatch({"type": "action", "payload": {"kind": "fit_window_no"}}, ws=fake)
        for idx in (1, 2):  # later steps of the same lesson
            eng.session.idx = idx
            for _ in range(3):
                await eng.session._layout_editor_check()

    asyncio.run(run())
    assert len(_cards(fake)) == 1 and seen == []


def test_next_step_asks_again_when_not_declined(quiet_env, monkeypatch):
    eng, fake, seen, go = _go(monkeypatch, MAXIMIZED, reads=3)

    async def run():
        await go()
        eng.session.idx = 1
        for _ in range(3):
            await eng.session._layout_editor_check()

    asyncio.run(run())
    assert len(_cards(fake)) == 2


def test_hello_lists_fit_window(quiet_env, monkeypatch):
    eng, *_ = _rig(monkeypatch, "fitted", None)
    assert "fit_window" in eng.capabilities()

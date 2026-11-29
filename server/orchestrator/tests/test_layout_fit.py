"""layout.fit in the engine (Nov 28, snap beside): engine.hello lists it, the command re-lays the lesson window out
through editor.fit_lesson_window, a full-screen window gets the calm one-line card instead of a forced exit, and
layout.editor tells the panel where VS Code is (sent when it changes). A fake WebSocket on the real hub (payloads
checked against the contract); the editor functions are fakes, so no real window is ever read or moved."""

from __future__ import annotations

import asyncio

from server.orchestrator import session as session_mod
from server.orchestrator import stubs
from server.orchestrator.tests.test_launch_contract import FakeReader, _engine, quiet_env  # noqa: F401 - fixture
from server.workspace import editor as editor_mod
from shared.contracts.events import APP_COMMANDS, V2_CAPABILITIES, validate_engine_payload


class FakeWS:
    def __init__(self) -> None:
        self.sent: list[dict] = []

    async def send_json(self, msg: dict) -> None:
        if msg["type"] in ("card", "layout.editor"):
            validate_engine_payload(msg["type"], msg["payload"])
        self.sent.append(msg)

    def of(self, type_: str) -> list[dict]:
        return [m["payload"] for m in self.sent if m["type"] == type_]


def _rig(monkeypatch, fit_result: str, layout: dict | None):
    main, eng, _ws, _calls = _engine(monkeypatch)
    fake = FakeWS()
    eng.hub.join(fake)
    seen: list[str] = []
    monkeypatch.setattr(editor_mod, "fit_lesson_window", lambda folder, **k: seen.append(folder) or fit_result)
    monkeypatch.setattr(editor_mod, "lesson_window_layout", lambda folder, **k: layout)
    return eng, fake, seen


async def _lesson(eng) -> None:
    await eng.session.load_graph(stubs.load_fixture_lesson())
    await eng.session.drain()
    eng.session.screen.reader = FakeReader()  # the "real screen reader" gate (tests otherwise never touch windows)
    eng.session.workdir = eng.session.workdir or "/tmp/miyagi-test-lesson"


def test_hello_lists_layout_fit_and_the_contract_knows_it(quiet_env, monkeypatch):
    eng, _fake, _seen = _rig(monkeypatch, "fitted", None)
    assert "layout.fit" in eng.capabilities()
    assert "layout.fit" in V2_CAPABILITIES and "layout.fit" in APP_COMMANDS
    assert validate_engine_payload("layout.editor", {"rect": {"x": 0, "y": 69, "w": 1300, "h": 761}, "fullscreen": False})


def test_full_screen_gets_the_card_and_is_never_forced_out(quiet_env, monkeypatch):
    eng, fake, seen = _rig(monkeypatch, editor_mod.FIT_FULLSCREEN,
                           {"rect": {"x": 0, "y": 0, "w": 1440, "h": 900}, "fullscreen": True})

    async def go():
        await _lesson(eng)
        await eng.dispatch({"type": "layout.fit", "payload": {}}, ws=fake)

    asyncio.run(go())
    assert seen == [eng.session.workdir]
    cards = [c for c in fake.of("card") if c["title"] == session_mod.FIT_FULLSCREEN_TITLE]
    assert len(cards) == 1 and cards[0]["kind"] == "step" and cards[0]["actions"] == []
    assert len(cards[0]["title"].split()) <= 12 and "miyagi" in cards[0]["title"]  # lowercase brand, calm and short
    assert fake.of("layout.editor")[-1]["fullscreen"] is True


def test_a_fit_sends_no_card_and_a_fresh_layout_editor(quiet_env, monkeypatch):
    beside = {"rect": {"x": 0, "y": 69, "w": 1048, "h": 761}, "fullscreen": False}
    eng, fake, seen = _rig(monkeypatch, "fitted", beside)

    async def go():
        await _lesson(eng)
        await eng.dispatch({"type": "layout.fit", "payload": {}}, ws=fake)
        await eng.session._layout_editor_check()  # the tick's next read: unchanged, nothing sent again

    asyncio.run(go())
    assert len(seen) == 1
    assert not [c for c in fake.of("card") if c["title"] == session_mod.FIT_FULLSCREEN_TITLE]
    assert fake.of("layout.editor") == [beside]


def test_without_a_lesson_or_in_tests_nothing_moves(quiet_env, monkeypatch):
    eng, fake, seen = _rig(monkeypatch, "fitted", None)

    async def go():
        await eng.dispatch({"type": "layout.fit", "payload": {}}, ws=fake)  # no lesson
        await eng.session.load_graph(stubs.load_fixture_lesson())
        await eng.session.drain()
        eng.session.screen.reader = None  # tests: never the real editor
        await eng.dispatch({"type": "layout.fit", "payload": {}}, ws=fake)

    asyncio.run(go())
    assert seen == [] and fake.of("layout.editor") == []

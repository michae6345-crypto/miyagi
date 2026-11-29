"""card.shown (E14, MIC-88): the app sends it only when engine.hello.capabilities lists it (app features/cards/shown.ts),
so the engine lists it, and it stays an instant command (never queued behind a build or an answer)."""

from __future__ import annotations

from server.orchestrator.tests.test_launch_contract import _engine, quiet_env  # noqa: F401 - quiet_env: a fixture


def test_hello_lists_card_shown(quiet_env, monkeypatch):  # noqa: F811
    main, eng, _ws, _calls = _engine(monkeypatch)
    assert "card.shown" in eng.hello()["capabilities"]
    assert "card.shown" in main.INSTANT

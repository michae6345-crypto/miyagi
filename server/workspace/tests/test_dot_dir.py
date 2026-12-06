"""The app starts the engine with MIYAGI_HOME=~/miyagi/engine (app/src/main/localEngine.ts). The learner's connections,
miyagi's Chrome profile and the Figma plugin must stay in ~/.miyagi, where Settings writes and the learner looks:
only MIYAGI_DOT_DIR moves them (tests)."""
from __future__ import annotations

from server.workspace import browser_state, connections, figma_state


def test_the_apps_engine_home_never_moves_dot_miyagi(monkeypatch, tmp_path):
    monkeypatch.delenv("MIYAGI_DOT_DIR", raising=False)
    monkeypatch.setenv("MIYAGI_HOME", str(tmp_path / "miyagi" / "engine"))
    monkeypatch.setenv("HOME", str(tmp_path))
    dot = tmp_path / ".miyagi"
    assert connections.path().parent == dot
    assert figma_state.plugin_dir().parent == dot and browser_state.profile_dir().parent == dot
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "x"))
    assert connections.path().parent == tmp_path / "x"

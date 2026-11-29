"""offline-safe: DEMO=1 + MIYAGI_OFFLINE_SAFE=1 and no Screen Recording permission is a real error, never a replayed
screenshot (`fixture:` source). Without the flag, DEMO=1 still replays. No OS call: macos.has_permission and
load_fixture are fakes."""
from __future__ import annotations

import sys

import pytest

if sys.platform != "darwin":  # reader imports pyobjc (objc/Quartz), which only exists on macOS
    pytest.skip("pyobjc screen reader is macOS-only", allow_module_level=True)

from server.screen import macos, reader  # noqa: E402
from server.screen.types import Rect  # noqa: E402


@pytest.fixture
def no_permission(monkeypatch):
    for k in ("DEMO", "MIYAGI_OFFLINE_SAFE", "TUT_SCREEN_FIXTURE"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(macos, "has_permission", lambda: False)
    monkeypatch.setattr(reader, "load_fixture", lambda path: (object(), Rect(0, 0, 10, 10), 1.0, [], None))
    monkeypatch.setattr(reader.ScreenReader, "_ax_check", lambda self: False, raising=False)


def _reader():
    return reader.ScreenReader(use_ax=False, use_events=False)


def test_demo_alone_replays_a_fixture(monkeypatch, no_permission):
    monkeypatch.setenv("DEMO", "1")
    if not sorted(reader.FIXTURES_DIR.glob("*.png")):
        pytest.skip("no fixtures on disk")
    assert _reader()._grab()[5].startswith("fixture:")


def test_offline_safe_never_returns_a_fixture(monkeypatch, no_permission):
    monkeypatch.setenv("DEMO", "1")
    monkeypatch.setenv("MIYAGI_OFFLINE_SAFE", "1")
    with pytest.raises(macos.ScreenPermissionError):
        _reader()._grab()

"""Setup health rows (server.orchestrator.health), pure: an old companion reads not ok with the install fix."""

from __future__ import annotations

import pytest

from server.orchestrator import health


def _companion(**probes) -> dict:
    base = {"screen": True, "accessibility": True, "vscode": True, "keys": True}
    rows = health.from_probes({**base, **probes})
    return next(r for r in rows if r["id"] == "companion")


@pytest.mark.parametrize("version", ["0.0.6", "0.0.1", "0.0", "0.0.6-beta"])
def test_old_companion_is_missing_with_install_fix(version):
    row = _companion(companion=True, companionVersion=version)
    assert row["state"] == health.MISSING
    assert row["fix"] == "install_companion" and row["outdated"] is True
    assert row["version"] == version and "running" not in row


def test_old_companion_stays_missing_when_a_window_answers():
    row = _companion(companion=True, companionRunning=True, companionVersion="0.0.5")
    assert row["state"] == health.MISSING and row["fix"] == "install_companion"


@pytest.mark.parametrize("version", ["0.0.7", "0.0.8", "0.1", "0.10.0", "1.0.0"])
def test_current_companion_is_ok(version):
    row = _companion(companion=True, companionRunning=True, companionVersion=version)
    assert row["state"] == health.OK and "fix" not in row and "outdated" not in row
    assert row["running"] is True


def test_unknown_version_is_not_called_outdated():
    row = _companion(companion=True, companionVersion=None)
    assert row["state"] == health.OK and "fix" not in row
    assert not health.companion_outdated("") and not health.companion_outdated("beta")


def test_not_installed_keeps_its_fixes():
    assert _companion(companion=False)["fix"] == "install_companion"
    assert _companion(companion=False, vscode=False)["fix"] == "get_vscode"


def test_outdated_counts_against_ready():
    snap = health.summarize(health.from_probes({"screen": True, "accessibility": True, "vscode": True,
                                                "companion": True, "companionVersion": "0.0.6", "keys": True}))
    assert snap["ready"] == snap["total"] - 1


def test_payload_fits_the_health_contract():
    from server.orchestrator.main import contract_health
    from shared.contracts.events import engine_message

    snap = health.summarize(health.from_probes({"companion": True, "companionVersion": "0.0.6"}))
    row = next(r for r in engine_message("health", contract_health(snap))["payload"]["items"] if r["id"] == "companion")
    assert row["state"] == "missing" and row["fix"] == "install_companion" and row["outdated"] is True


def test_installed_but_not_running_is_ok_with_running_false():
    """Installed (the folder listing) but no VS Code window answers: the row is ok, `running` False, no fix."""
    row = _companion(companion=True, companionVersion="0.0.9", companionRunning=False)
    assert row["state"] == health.OK and row["running"] is False and "fix" not in row


def test_the_four_states_in_one_place():
    missing = _companion(companion=False)
    outdated = _companion(companion=True, companionVersion="0.0.6")
    installed = _companion(companion=True, companionVersion="0.0.9")
    running = _companion(companion=True, companionVersion="0.0.9", companionRunning=True)
    assert [r["state"] for r in (missing, outdated, installed, running)] == ["missing", "missing", "ok", "ok"]
    assert [r.get("running") for r in (missing, outdated, installed, running)] == [None, None, False, True]


def _vscode_probe(monkeypatch, tmp_path, spotlight):
    """vscode_installed on a fake Mac: no VS Code in either Applications folder, no `code` on PATH."""
    import shutil

    from server.workspace import editor

    calls = []
    monkeypatch.setattr(health.sys, "platform", "darwin")
    monkeypatch.setattr(health.Path, "home", staticmethod(lambda: tmp_path))
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    monkeypatch.setattr(editor, "_app_path", lambda ed: (calls.append(ed["bundle"]), spotlight)[1])
    monkeypatch.setattr(health, "_SPOTLIGHT", {"at": 0.0, "found": None})
    real_exists = health.Path.exists
    monkeypatch.setattr(health.Path, "exists", lambda p: False if str(p).startswith("/Applications") else real_exists(p))
    return calls


def test_vscode_outside_applications_counts_like_lessons_see_it(monkeypatch, tmp_path):
    # Luke's Mac: VS Code freshly downloaded, still in ~/Downloads. Lessons find it by Spotlight (editor._app_path),
    # so health must too, or setup says "Get VS Code" for a VS Code that is there.
    calls = _vscode_probe(monkeypatch, tmp_path, str(tmp_path / "Downloads" / "Visual Studio Code.app"))
    assert health.vscode_installed(now=lambda: 100.0) is True
    assert calls == ["com.microsoft.VSCode"]
    assert _companion(companion=False, vscode=True)["fix"] == "install_companion"


def test_vscode_spotlight_miss_is_missing_and_cached(monkeypatch, tmp_path):
    calls = _vscode_probe(monkeypatch, tmp_path, None)
    assert health.vscode_installed(now=lambda: 100.0) is False
    assert health.vscode_installed(now=lambda: 110.0) is False
    assert len(calls) == 1, "one mdfind per SPOTLIGHT_TTL_S, not one per health poll"
    assert health.vscode_installed(now=lambda: 100.0 + health.SPOTLIGHT_TTL_S + 1) is False
    assert len(calls) == 2

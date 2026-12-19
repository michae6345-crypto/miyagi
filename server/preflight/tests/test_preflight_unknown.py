"""A Python package whose import check ran out of time (a cold torch import: ok=None, unknown=True) reads the same on
both cards. Before, the preflight card counted it "to install" and offered Install, while the setup card after Build
left it out as "still checking", so nothing installed it. Now neither card calls it missing: the preflight card marks
the row unknown (the app's "N to install" leaves it out) and the lesson re-checks it once with a longer timeout."""

from __future__ import annotations

from server.preflight import needs_line, preflight_card
from server.workspace import missing, setup_card


def row(tool: str, *, ok, unknown: bool = False, kind: str = "python_package") -> dict:
    it = {"tool": tool, "label": tool, "kind": kind, "why": "", "needed": True, "installed": ok, "ok": ok,
          "version": "", "min_version": "",
          "install": {"method": "pip" if kind == "python_package" else "none", "command": f"pip install {tool}", "url": ""}}
    if unknown:
        it.update(installed=None, ok=None, unknown=True, detail="timed out checking (cold import); try again")
    return it


def editor() -> dict:
    return {**row("vscode", ok=True, kind="editor"), "label": "Visual Studio Code"}


def res_with(items: list[dict]) -> dict:
    return {"title": "Train a CNN", "style": "coding", "requirements": items, "buildPlan": {}, "chapters": []}


def preflight_to_install(card: dict) -> list[str]:
    """The app's count (cards/index.tsx Preflight): needed, not ok, not unknown, not a paid app."""
    return [x["tool"] for x in card["items"] if x["needed"] and not x["ok"] and not x.get("unknown")
            and x.get("setupKind") != "licensed_app" and not x.get("haveIt") and not x.get("using")]


def test_only_unknown_rows_offer_no_install_on_either_card():
    items = [editor(), row("numpy", ok=True), row("torch", ok=None, unknown=True)]
    card = preflight_card(res_with(items))
    assert "install" not in card["actions"]
    torch = next(x for x in card["items"] if x["tool"] == "torch")
    assert torch["ok"] is False and torch["unknown"] is True  # the app can tell "checking" from "missing"
    assert next(x for x in card["items"] if x["tool"] == "numpy")["unknown"] is False
    assert preflight_to_install(card) == [] == [it["tool"] for it in missing(items)]
    assert "install" not in setup_card(items)["actions"]
    line = needs_line(items)
    assert "to install" not in line and "torch (checking)" in line


def test_missing_and_unknown_rows_agree_on_what_installs():
    items = [editor(), row("pandas", ok=False), row("torch", ok=None, unknown=True)]
    card = preflight_card(res_with(items))
    assert "install" in card["actions"]
    assert preflight_to_install(card) == ["pandas"] == [it["tool"] for it in missing(items)]
    assert "install" in setup_card(items)["actions"]
    assert needs_line(items) == "Needs: Visual Studio Code ✓ torch (checking) pandas (to install in the lesson's .venv)"

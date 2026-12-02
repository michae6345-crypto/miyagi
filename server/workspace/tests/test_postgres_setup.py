"""PostgreSQL in the setup catalog (SQL courses): found where the usual installers put psql (off PATH), and a fresh
Mac without Homebrew gets the download page instead of a row with nothing to do."""
from server.workspace import setup as S


def item():
    return {"tool": S.ALIASES.get("postgres", "postgres"), "kind": "app", "label": "PostgreSQL"}


def test_aliases_land_on_the_catalog_entry():
    for name in ("postgres", "psql", "postgres.app", "postgresql@16"):
        assert S.ALIASES[name] == "postgresql"


def test_no_homebrew_gets_the_download_page():
    r = S.recipe(item(), None)
    assert r["method"] == "download" and r["url"].startswith("https://www.postgresql.org/")


def test_homebrew_gets_the_formula():
    r = S.recipe(item(), "/opt/homebrew/bin/brew")
    assert r["method"] == "brew" and r["package"] == "postgresql@16"


def test_edb_install_off_path_is_found(monkeypatch):
    psql = "/Library/PostgreSQL/16/bin/psql"
    monkeypatch.setattr(S.shutil, "which", lambda b: None)
    monkeypatch.setattr(S, "find_app", lambda *a, **k: None)
    monkeypatch.setattr(S.glob, "glob", lambda pat: [psql] if pat.startswith("/Library/PostgreSQL/") else [])
    out = S.check(item(), run=lambda argv, **k: (0, "psql (PostgreSQL) 16.2") if argv[0] == psql else (1, ""))
    assert out["installed"] and out["where"] == psql and out["version"].startswith("16.2")


def test_nothing_installed_reads_missing(monkeypatch):
    monkeypatch.setattr(S.shutil, "which", lambda b: None)
    monkeypatch.setattr(S, "find_app", lambda *a, **k: None)
    monkeypatch.setattr(S.glob, "glob", lambda pat: [])
    assert S.check(item(), run=lambda argv, **k: (1, ""))["installed"] is False

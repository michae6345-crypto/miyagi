"""Which app files the checks read through a view, and which app state files are refreshed before a check reads them
(Dec 6, integrations, docs/INTEGRATIONS.md). One place, so a new integration is one entry here.

Saved-file readers (level 3: what the learner saved). Each module is pure, stdlib only and never raises:

    godot          server/checks/godot.py          .tscn .tres .escn project.godot
    unity          server/checks/unity.py          .unity .prefab .asset ... ProjectSettings/*
    xcode          server/checks/xcode.py          project.pbxproj .xcscheme Info.plist .entitlements
    video_project  server/checks/video_project.py  Shotcut / Kdenlive .mlt, OpenShot .osp, Final Cut / Resolve .fcpxml,
                                                   Premiere .prproj, .edl
    media          server/checks/media.py          an exported .mp4 / .mov / .m4v (duration, size, codecs)
    psd            server/checks/psd.py            Photoshop .psd / .psb (layers)
    duckdb         server/checks/duckdb_db.py      DuckDB .duckdb / .ddb (tables, rows) through the duckdb CLI
    sqlite         server/checks/sqlite_db.py      SQLite .db / .sqlite (tables, rows), .sql (what each query returns on
                                                   the SQLite or DuckDB database next to it, else the learner's Postgres)

scan_text(path) is what evaluator.read_for_scan uses: None when no reader claims the file (read as usual). A text file
reads raw, then "# miyagi view", then the view, so a pattern on the raw text still matches; a binary one (a PSD, a
video, a gzip'd .prproj) reads as its view alone.

Live state files (level 4: the app's state now), written into the lesson folder right before a check reads them, each
off until the engine enables its module (server/orchestrator/main.py), like Blender's scene dump:

    docker-state.txt    server/workspace/docker_state.py   the local Docker Engine
    arduino-build.txt   server/workspace/arduino_build.py  arduino-cli compile of the lesson's sketch
    browser-state.txt   server/workspace/browser_state.py  miyagi's own Chrome profile, through DevTools
    figma-state.txt     server/workspace/figma_state.py    the miyagi plugin running in Figma
    google-sheet.xlsx   server/workspace/google_sheets.py  the learner's link-shared Google Sheet (read by sheets.py)
    notion-state.txt    server/workspace/notion_state.py   pages shared with the learner's Notion integration
    onshape-state.txt   server/workspace/onshape_state.py  the learner's newest Onshape document (their API keys)
    postgres-state.txt  server/workspace/postgres_state.py the learner's local PostgreSQL database (read only)

A module that is missing (another lane's, not merged yet) is skipped: the file then reads as it is on disk.
"""
from __future__ import annotations

import importlib
import os
from types import ModuleType

# name -> (module, predicate name, view function name)
_VIEWERS: dict[str, tuple[str, str, str]] = {
    "godot": ("server.checks.godot", "is_godot", "read_view"),
    "unity": ("server.checks.unity", "is_unity", "read_view"),
    "xcode": ("server.checks.xcode", "is_xcode", "read_view"),
    "video_project": ("server.checks.video_project", "", "view"),
    "media": ("server.checks.media", "", "view"),
    "psd": ("server.checks.psd", "", "view"),
    "duckdb": ("server.checks.duckdb_db", "claims", "view"),  # before sqlite: a .db can be DuckDB inside
    "sqlite": ("server.checks.sqlite_db", "is_sqlite", "view"),
}

STATE_FILES: dict[str, str] = {
    "docker-state.txt": "server.workspace.docker_state",
    "arduino-build.txt": "server.workspace.arduino_build",
    "browser-state.txt": "server.workspace.browser_state",
    "figma-state.txt": "server.workspace.figma_state",
    "google-sheet.xlsx": "server.workspace.google_sheets",
    "notion-state.txt": "server.workspace.notion_state",
    "onshape-state.txt": "server.workspace.onshape_state",
    "postgres-state.txt": "server.workspace.postgres_state",
}

VIEW_MARK = "# miyagi view"
_SNIFF = 8192


def _load(name: str) -> ModuleType | None:
    try:
        return importlib.import_module(name)
    except Exception:  # noqa: BLE001  (not merged yet, or broken: that reader is skipped)
        return None


def _readers() -> dict[str, ModuleType]:
    out = {}
    for name, (mod, _pred, _fn) in _VIEWERS.items():
        if (m := _load(mod)) is not None:
            out[name] = m
    return out


READERS: dict[str, ModuleType] = _readers()


def _claims(name: str, mod: ModuleType, path: str) -> bool:
    pred = _VIEWERS[name][1]
    if pred and callable(getattr(mod, pred, None)):
        try:
            return bool(getattr(mod, pred)(path))
        except Exception:  # noqa: BLE001
            return False
    exts = tuple(getattr(mod, "EXTS", ()) or ())
    p = path.lower().rstrip("/")
    return bool(exts) and p.endswith(exts)


def reader_for(path: str | os.PathLike) -> tuple[str, ModuleType] | None:
    p = os.fspath(path)
    for name, mod in READERS.items():
        if _claims(name, mod, p):
            return name, mod
    return None


def _binary(path: str) -> bool:
    try:
        with open(path, "rb") as fh:
            head = fh.read(_SNIFF)
    except OSError:
        return True
    return head[:2] == b"\x1f\x8b" or b"\x00" in head


def scan_text(path: str | os.PathLike) -> str | None:
    """The text a check scans for an app file a reader claims, or None (read the file as usual). FileNotFoundError when
    a claimed file is missing (the evaluator says "not found")."""
    hit = reader_for(path)
    if hit is None:
        return None
    name, mod = hit
    p = os.fspath(path)
    if not os.path.exists(p):
        raise FileNotFoundError(p)
    try:
        view = getattr(mod, _VIEWERS[name][2])(p) or ""
    except Exception:  # noqa: BLE001
        view = ""
    if os.path.isdir(p):
        return view
    if _binary(p):
        return view or None  # a binary file the reader couldn't read (a MATLAB .mat): read as before
    with open(p, encoding="utf-8", errors="replace") as fh:
        raw = fh.read()
    return f"{raw}\n\n{VIEW_MARK}\n{view}\n" if view else raw


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() in STATE_FILES


def refresh_state(rel: str, path: str) -> None:
    """Bring a live state file up to date before a check reads it (a no-op for any other file, or when its module is
    off or missing). Never raises."""
    mod_name = STATE_FILES.get(os.path.basename(str(rel or "").strip()).lower())
    if not mod_name or (mod := _load(mod_name)) is None:
        return
    try:
        mod.refresh(os.path.abspath(path))
    except Exception:  # noqa: BLE001
        pass


def enable_all() -> None:
    """The engine turns every live state reader on at start (tests and evals never do)."""
    for mod_name in STATE_FILES.values():
        if (mod := _load(mod_name)) is not None and callable(getattr(mod, "enable", None)):
            try:
                mod.enable()
            except Exception:  # noqa: BLE001
                pass

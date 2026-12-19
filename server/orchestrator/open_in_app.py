"""Open in Blender (Nov 24): the setup card of a Blender lesson opens the lesson's scene in the learner's Blender with
the miyagi bridge already running, so no add-on install is needed.

    blend_path(s)          <lesson folder>/<stem>.blend for a Blender lesson (graph.lesson.app.tool == "blender"),
                           else None. The stem: the first step whose "file" is a .blend, else the first file_contains
                           check on "<stem>.scene.json" (app_lesson.SCENE_GUIDE). A bare file name only.
    offer_card(s, items)   the setup card {title "Blender is ready", body "Open donut.blend in Blender?", actions
                           ["open_in_app"], setup.actionLabels.open_in_app "Open in Blender", setup.holdVideo False};
                           None when it does not apply (no Blender, no scene, workspace off). With
                           APP_RENDERS_OPEN_IN_APP False: the old passing note (setup_apps.note_card).
    open_card(s, items)    the same card, never the note: None when it does not apply or the flag is off.
    act(s, text)           the button: already open -> a note; another Blender without the bridge -> "quit first";
                           missing or 0-byte scene -> made from Blender's factory scene (headless, blender.create_blend);
                           a Blender older than blender.MIN_VERSION -> "Update Blender to 4.2 or newer";
                           then ONE launch through s.workspace.start (Workspace._start: Popen, new session, child_env), at
                           most once per LAUNCH_GRACE_S per file. Once the bridge answers for the file, the on-screen
                           coach looks again for the step that was current at the press; when Blender exits first or
                           nothing answers by WATCH_S, a card says so with Try again (_watch). Runs as a task beside
                           the command queue (session.action). Never raises.

Spreadsheets (Dec 6, integrations): an Excel or LibreOffice lesson (graph.lesson.app.tool in app_lesson.SHEET_APPS)
gets the same card for its workbook: "Excel is ready" / "Open budget.xlsx in Excel?" / Open in Excel. The button makes
an empty workbook in the lesson folder when there is none (sheets.new_workbook) and opens it in the app the setup scan
found, through s.workspace.run (`open -a "Microsoft Excel" <file>` on a Mac). The learner's saves land in the lesson
folder, where the step's file_contains checks read the cells (server/checks/sheets.py).

    sheet_path(s)          <lesson folder>/<name>.xlsx for a spreadsheet lesson, else None (the first step whose
                           "file" is a workbook, else the first workbook file_contains check)

Godot (Dec 6, integrations): a Godot lesson (lesson.app.tool "godot", or a title that names Godot) gets "Godot is
ready" / "Open this lesson's project in Godot?" / Open in Godot. The button writes a minimal project.godot in the
lesson folder when there is none (server/checks/godot.new_project, never overwritten) and opens Godot's editor on it
(`open -n -a Godot --args --path <folder> -e`), so the scenes and scripts the learner saves are the files the checks
read (server/checks/godot.py).

Every other app's press (Dec 19) ends the same way as Blender's: a launcher that hands off (`open -a`, xdg-open) is
read for its exit code (_open_or_retry); an app started directly (Unity's editor, Chrome, a bare godot binary) is
watched for an early exit (_watch_app); Chrome's DevTools port answering is its "connected". Each failure is a card
with Try again (retry_card), never a passing note.

Nothing here calls subprocess: Blender for the learner starts only through s.workspace.run, and the headless create
through blender.run_blender (its clean env). Every card it sends is <= 12 words.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import time
from pathlib import Path
from typing import Any

from server.checks import sheets
from server.lesson.app_lesson import SHEET_APPS
from server.workspace import apps as appsmod
from server.workspace import blender
from server.workspace import blender_ext as bx

from . import onscreen_coach, setup_apps

log = logging.getLogger("orchestrator.open_in_app")

APP_RENDERS_OPEN_IN_APP = True  # the app draws the open_in_app button (lane "app"); False: the old passing note
TOOL = "blender"
LABEL = "Blender"
LAUNCH_GRACE_S = 45.0  # a second press this soon after a launch never launches again (Blender takes a while to open)
WATCH_S = 30.0  # after a launch: how long to wait for the bridge to answer for the file before saying it didn't
WATCH_LATE_S = 120.0  # ...and how long to keep looking after that (a first launch on a new Mac verifies the app first)
WATCH_POLL_S = 1.0
MAX_WORDS = 12

_NAME = re.compile(r"[A-Za-z0-9 _.\-]+")
BLEND = ".blend"
SCENE_JSON = ".scene.json"

TITLE = f"{LABEL} is ready"
LABEL_OPEN = f"Open in {LABEL}"
ALREADY_OPEN = f"Already open in {LABEL}"
QUIT_FIRST = f"Quit {LABEL}, then press Open in {LABEL} again."
OPENING = f"{LABEL} is opening. Give it a moment."
NO_BLENDER = f"{LABEL} isn't on this Mac yet."
NO_SCENE = f"This lesson has no {LABEL} scene to open."
OTHER_APP = "Only this lesson's app opens from here."
CREATE_FAILED = "Couldn't make the scene file. Try again."
LAUNCH_FAILED = f"Couldn't start {LABEL}. Try again."
RETRY = "Try again"
NO_BRIDGE = f"{LABEL} didn't connect"
NO_BRIDGE_BODY = f"Quit {LABEL} if it's open, then try again."
CLOSED = f"{LABEL} closed right away"
CLOSED_BODY = "Open it once from Applications, then try again."
CONNECTED = f"{LABEL} is connected"
UNITY_CLOSED_BODY = "Open Unity Hub once and sign in, then try again."
SAVE_HINT = "Save with ⌘S so I can check your work."
TOO_OLD = f"Update {LABEL} to {blender.MIN_VERSION[0]}.{blender.MIN_VERSION[1]} or newer, then try again."


# ------------------------------------------------------------------ which file

def _tool(s: Any) -> str:
    app = ((getattr(s, "graph", None) or {}).get("lesson") or {}).get("app")
    return str(app.get("tool") or "").strip().lower() if isinstance(app, dict) else ""


def is_blender_lesson(s: Any) -> bool:
    return _tool(s) == TOOL


def is_sheet_lesson(s: Any) -> bool:
    return _tool(s) in SHEET_APPS


GODOT = "godot"


def is_godot_lesson(s: Any) -> bool:
    """A Godot lesson: the app lesson says so, or (a Godot lesson writes .gd code, so it is a code lesson with no
    lesson.app) its title names Godot (app_lesson.work_app)."""
    if _tool(s) == GODOT:
        return True
    try:
        from server.lesson.app_lesson import work_app

        return work_app(getattr(s, "graph", None) or {}) == GODOT
    except Exception:  # noqa: BLE001
        return False


def godot_open_argv(folder: Path, platform: str | None = None, which=None) -> list[str] | None:
    """Godot's editor on the lesson folder as its project: `open -a Godot --args --path <dir> -e` on a Mac, the
    godot / godot4 binary elsewhere; None when there is none."""
    import shutil
    import sys

    plat = platform or sys.platform
    if plat == "darwin":
        app = (appsmod.FREE_APPS.get(GODOT) or {}).get("app") or "Godot"
        return ["open", "-n", "-a", app, "--args", "--path", str(folder), "-e"]
    exe = next((p for p in ((which or shutil.which)(n) for n in ("godot", "godot4")) if p), None)
    return [exe, "--path", str(folder), "-e"] if exe else None


def _godot_card(s: Any, items: list[dict]) -> dict | None:
    """Open in Godot: the lesson folder as a Godot project, so the scenes and scripts the learner saves land where the
    checks read them (server/checks/godot.py). Only when the setup scan found Godot (or the learner has it)."""
    if not getattr(s, "workdir", None):
        return None
    row = next((it for it in items or [] if isinstance(it, dict) and str(it.get("tool") or "").lower() == GODOT), None)
    if row is None or row.get("using") or not (row.get("ok") or row.get("installed") or row.get("haveIt")):
        return None
    try:
        from server.workspace import setup as S

        card = S.setup_card([row])
    except Exception:  # noqa: BLE001
        log.exception("open_in_app: godot setup card failed")
        return None
    card.update(title="Godot is ready", body="Open this lesson's project in Godot?", actions=["open_in_app"])
    setup = card.setdefault("setup", {})
    setup["actionLabels"] = {"open_in_app": "Open in Godot"}
    setup["holdVideo"] = False
    return card


async def _act_godot(s: Any) -> None:
    """Open in Godot: make project.godot in the lesson folder when it has none (never overwritten), then open the
    editor on it, once per LAUNCH_GRACE_S."""
    from server.checks import godot

    wd = getattr(s, "workdir", None)
    if not wd:
        await _say(s, "This lesson has no folder to open.")
        return
    folder = Path(wd).expanduser()
    st = _state(s)
    async with st["lock"]:
        last = st["launched"].get(str(folder))
        if last is not None and _now(s) - last < LAUNCH_GRACE_S:
            await _say(s, "Godot is opening. Give it a moment.")
            return
        title = str(((getattr(s, "graph", None) or {}).get("lesson") or {}).get("title") or "miyagi lesson")
        if await asyncio.to_thread(godot.new_project, folder, title) is None:
            await _retry(s, "Couldn't make the Godot project")
            return
        argv = godot_open_argv(folder)
        ok, proc = await _open_or_retry(s, argv, "Godot")
        if not ok:
            return
        st["launched"][str(folder)] = _now(s)
        log.info("open_in_app: opened %s in Godot", folder)
        await _say(s, "Opening the lesson's project in Godot")
        if not _hands_off(argv):  # the godot binary itself (not a Mac): no bridge, but an early exit is a failure
            _watch_started(s, folder, proc, "Godot")


# ------------------------------------------------------------------ RStudio, Arduino IDE, Unity (Dec 6, integrations)
# A lesson whose step files are this app's (a .R / .Rmd script, an .ino sketch, a Unity scene or C# script) gets
# "<App> is ready" / "Open <file> in <App>?" / Open in <App> when the setup scan found the app. The button makes the
# file (or the Unity project) in the lesson folder when it is missing, then opens it, so the learner's saves land where
# the checks read them. rows: the setup scan's tool ids that mean this app.
FILE_APPS: dict[str, dict] = {
    "rstudio": {"label": "RStudio", "exts": (".r", ".rmd", ".qmd"), "rows": ("rstudio", "r"), "mac_app": "RStudio"},
    "arduino-ide": {"label": "Arduino IDE", "exts": (".ino",), "rows": ("arduino-ide", "arduino", "arduino-cli"),
                    "mac_app": "Arduino IDE"},
    "unity": {"label": "Unity", "exts": (".unity", ".cs", ".prefab"), "rows": ("unity", "unity-hub"), "mac_app": ""},
}
_STARTERS = {
    ".r": "# {title}\n",
    ".rmd": "---\ntitle: \"{title}\"\noutput: html_document\n---\n",
    ".qmd": "---\ntitle: \"{title}\"\n---\n",
    ".ino": "void setup() {{\n  // runs once\n}}\n\nvoid loop() {{\n  // runs again and again\n}}\n",
}


def file_app(s: Any) -> tuple[str, str] | None:
    """(app id, the step file name) for an RStudio / Arduino / Unity lesson, else None: the first step file (or
    target / check file) with the app's extension, a bare safe name."""
    for st in _steps(s):
        files = [st.get("file")] + [x.get("file") for x in (st.get("checks") or []) + (st.get("targets") or [])
                                    if isinstance(x, dict)]
        for f in files:
            if not isinstance(f, str):
                continue
            for app, spec in FILE_APPS.items():
                ext = next((e for e in spec["exts"] if f.strip().lower().endswith(e)), None)
                if ext and (name := safe_name(f.strip(), ext)):
                    return app, name
    return None


def file_app_path(s: Any) -> Path | None:
    """Where the step file lives: an Arduino sketch in its own folder (Blink/Blink.ino, Arduino's rule), a Unity file
    under Assets/, anything else in the lesson folder."""
    hit = file_app(s)
    if hit is None:
        return None
    app, name = hit
    if app == "arduino-ide":
        return _inside(getattr(s, "workdir", None), f"{name[:-4]}/{name}") if name[:-4].strip() else None
    if app == "unity":
        sub = "Assets/Scenes" if name.lower().endswith(".unity") else "Assets/Scripts" if name.lower().endswith(".cs") \
            else "Assets/Prefabs"
        return _inside(getattr(s, "workdir", None), f"{sub}/{name}")
    return _inside(getattr(s, "workdir", None), name)


def unity_editor(glob_root: str = "/Applications/Unity/Hub/Editor") -> str | None:
    """The newest Unity editor Unity Hub installed (…/Editor/<version>/Unity.app/Contents/MacOS/Unity)."""
    import glob

    found = sorted(glob.glob(f"{glob_root}/*/Unity.app/Contents/MacOS/Unity"))
    return found[-1] if found else None


def file_app_argv(app: str, path: Path, folder: Path, platform: str | None = None, editor: str | None = None) -> list[str] | None:
    import sys

    plat = platform or sys.platform
    if app == "unity":
        exe = editor or (unity_editor() if plat == "darwin" else None)
        if not exe:
            return None
        made = (folder / "Assets").is_dir() and (folder / "ProjectSettings").is_dir()
        return [exe, "-projectPath" if made else "-createProject", str(folder)]
    if plat == "darwin":
        return ["open", "-a", FILE_APPS[app]["mac_app"], str(path)]
    return ["xdg-open", str(path)] if not plat.startswith("win") else ["cmd", "/c", "start", "", str(path)]


def _file_app_card(s: Any, items: list[dict]) -> dict | None:
    hit, path = file_app(s), file_app_path(s)
    if hit is None or path is None:
        return None
    spec = FILE_APPS[hit[0]]
    row = next((it for it in items or [] if isinstance(it, dict) and str(it.get("tool") or "").lower() in spec["rows"]), None)
    if row is None or row.get("using") or not (row.get("ok") or row.get("installed") or row.get("haveIt")):
        return None
    try:
        from server.workspace import setup as S

        card = S.setup_card([row])
    except Exception:  # noqa: BLE001
        log.exception("open_in_app: %s setup card failed", hit[0])
        return None
    word = spec["label"]
    what = "this lesson's project" if hit[0] == "unity" else path.name
    card.update(title=f"{word} is ready", body=_short(f"Open {what} in {word}?", f"Open the lesson's file in {word}?"),
                actions=["open_in_app"])
    setup = card.setdefault("setup", {})
    setup["actionLabels"] = {"open_in_app": f"Open in {word}"}
    setup["holdVideo"] = False
    return card


async def _act_file_app(s: Any) -> None:
    hit, path = file_app(s), file_app_path(s)
    if hit is None or path is None:
        await _say(s, "This lesson has no file to open.")
        return
    app, spec = hit[0], FILE_APPS[hit[0]]
    word = spec["label"]
    folder = Path(getattr(s, "workdir", "")).expanduser()
    st = _state(s)
    async with st["lock"]:
        last = st["launched"].get(str(path))
        if last is not None and _now(s) - last < LAUNCH_GRACE_S:
            await _say(s, f"{word} is opening. Give it a moment.")
            return
        if app != "unity" and not path.exists():
            title = str(((getattr(s, "graph", None) or {}).get("lesson") or {}).get("title") or "miyagi lesson")
            starter = _STARTERS.get(path.suffix.lower(), "").format(title=title.replace('"', "'"))
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(starter, encoding="utf-8")
            except OSError:
                await _retry(s, _short(f"Couldn't make {path.name}", "Couldn't make the lesson's file"))
                return
        argv = file_app_argv(app, path, folder)
        ok, proc = await _open_or_retry(s, argv, word)
        if not ok:
            return
        st["launched"][str(path)] = _now(s)
        log.info("open_in_app: opened %s in %s", path, word)
        await _say(s, _short(f"Opening {path.name} in {word}" if app != "unity" else f"Opening the project in {word}",
                             f"Opening {word}"))
        if not _hands_off(argv):  # Unity's editor itself: no bridge, but an early exit is a failure
            _watch_started(s, path, proc, word, UNITY_CLOSED_BODY if app == "unity" else CLOSED_BODY)


# ------------------------------------------------------------------ Open in Chrome (Dec 6, integrations)
# A web lesson (its steps write .html / .jsx / .vue ... or run a dev server) gets "Chrome is ready" / "Open your page in
# miyagi's Chrome?" / Open in Chrome when Chrome is installed. It starts Chrome with miyagi's OWN profile
# (~/.miyagi/chrome-profile, server/workspace/browser_state.py), never the learner's usual one, on the lesson's page:
# the dev server's usual address, or the lesson's HTML file. Checks on browser-state.txt then read that page.
WEB_EXTS = (".html", ".htm", ".jsx", ".tsx", ".vue", ".svelte", ".astro")
_DEV_PORTS = ((re.compile(r"\b(vite|npm (run )?dev|pnpm dev|yarn dev|astro dev)\b"), 5173),
              (re.compile(r"\b(next dev|react-scripts start|npm start|serve\b)"), 3000),
              (re.compile(r"\b(flask run|app\.py)\b"), 5000),
              (re.compile(r"\bhttp\.server\b"), 8000))
CHROME = "chrome"


def web_lesson(s: Any) -> str | None:
    """The URL a web lesson's page opens on, else None."""
    steps = _steps(s)
    files = [str(x).strip() for st in steps for x in [st.get("file")] + [c.get("file") for c in st.get("checks") or []
                                                                         if isinstance(c, dict)] if isinstance(x, str)]
    if not any(f.lower().endswith(WEB_EXTS) for f in files):
        return None
    for st in steps:
        rc = str(st.get("run_command") or "")
        for rx, port in _DEV_PORTS:
            if rx.search(rc):
                return f"http://localhost:{port}/"
    html = next((f for f in files if f.lower().endswith((".html", ".htm")) and safe_name(f, f[f.rfind("."):])), None)
    path = _inside(getattr(s, "workdir", None), html) if html else None
    return path.as_uri() if path is not None else None


def _web_card(s: Any) -> dict | None:
    from server.workspace import browser_state

    if web_lesson(s) is None or not browser_state.chrome_paths():
        return None
    return {"kind": "setup", "title": "Chrome is ready", "body": "Open your page in miyagi's Chrome?",
            "actions": ["open_in_app"], "setup": {"actionLabels": {"open_in_app": "Open in Chrome"}, "holdVideo": False,
                                                  "editorNeeded": False, "items": []}}


async def _act_web(s: Any) -> None:
    from server.workspace import browser_state

    url = web_lesson(s)
    if url is None:
        await _say(s, "This lesson has no page to open.")
        return
    if url.startswith("file:"):  # the step's page, made empty when it isn't there yet (the learner types it)
        p = Path(url[len("file://"):])
        if not p.exists():
            with contextlib.suppress(OSError):
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("<!doctype html>\n", encoding="utf-8")
    argv = browser_state.launch_argv(url)
    ok, proc = await _open_or_retry(s, argv, "Chrome")
    if not ok:
        return
    await _say(s, "Opening your page in miyagi's Chrome")
    # Chrome's DevTools port is how miyagi reads the page (browser-state.txt): it answering is "connected"
    _watch_started(s, Path(url), proc, "Chrome", ready=browser_state.debug_port)


def safe_name(raw: Any, suffix: str) -> str | None:
    """raw when it is a bare file name ending in suffix ([A-Za-z0-9 _.-] only), else None: never an absolute path, a
    '..', a slash, a hidden file or an empty stem."""
    if not isinstance(raw, str):
        return None
    name = raw.strip()
    if not name.lower().endswith(suffix) or "/" in name or "\\" in name or ".." in name or name.startswith((".", "~")):
        return None
    if not _NAME.fullmatch(name) or not name[: -len(suffix)].strip(" ."):
        return None
    return name


def _steps(s: Any) -> list[dict]:
    steps = (getattr(s, "graph", None) or {}).get("steps") or getattr(s, "steps", None) or []
    return [st for st in steps if isinstance(st, dict)]


def blend_name(s: Any) -> str | None:
    """"donut.blend": the first step whose file is a .blend, else the first file_contains check on "donut.scene.json".
    Unsafe names (absolute, '..', a folder) are skipped, never followed."""
    steps = _steps(s)
    for st in steps:
        f = st.get("file")
        if isinstance(f, str) and f.strip().lower().endswith(BLEND):
            if name := safe_name(f, BLEND):
                return name
            log.info("open_in_app: unsafe step file %r skipped", f[:120])
    for st in steps:
        for c in st.get("checks") or []:
            if not isinstance(c, dict) or c.get("type") != "file_contains":
                continue
            f = c.get("file")
            if isinstance(f, str) and f.strip().lower().endswith(SCENE_JSON):
                if name := safe_name(f, SCENE_JSON):
                    return name[: -len(SCENE_JSON)] + BLEND
                log.info("open_in_app: unsafe scene check file %r skipped", f[:120])
    return None


def blend_path(s: Any) -> Path | None:
    """<s.workdir>/<stem>.blend, resolved, for a Blender lesson; None otherwise or when it would leave s.workdir."""
    if not is_blender_lesson(s):
        return None
    name, wd = blend_name(s), getattr(s, "workdir", None)
    if not name or not wd:
        return None
    try:
        root = Path(wd).expanduser().resolve()
        path = (root / name).resolve()
    except (OSError, RuntimeError, ValueError):
        return None
    if path == root or not path.is_relative_to(root):  # a symlink out of the lesson folder
        log.info("open_in_app: %s leaves the lesson folder", name)
        return None
    return path


def sheet_name(s: Any) -> str | None:
    """"budget.xlsx": the first step whose file is a workbook (.xlsx .xlsm .ods), else the first workbook
    file_contains check. Unsafe names are skipped, never followed."""
    steps = _steps(s)
    cands = [st.get("file") for st in steps]
    cands += [c.get("file") for st in steps for c in st.get("checks") or []
              if isinstance(c, dict) and c.get("type") == "file_contains"]
    for f in cands:
        if not isinstance(f, str):
            continue
        ext = next((e for e in sheets.BOOK_EXTS if f.strip().lower().endswith(e)), None)
        if ext is None:
            continue
        if name := safe_name(f, ext):
            return name
        log.info("open_in_app: unsafe workbook name %r skipped", f[:120])
    return None


def sheet_path(s: Any) -> Path | None:
    """<s.workdir>/<name>.xlsx, resolved, for a spreadsheet lesson; None otherwise or when it would leave s.workdir."""
    if not is_sheet_lesson(s):
        return None
    return _inside(getattr(s, "workdir", None), sheet_name(s))


def _inside(wd: Any, name: str | None) -> Path | None:
    if not name or not wd:
        return None
    try:
        root = Path(wd).expanduser().resolve()
        path = (root / name).resolve()
    except (OSError, RuntimeError, ValueError):
        return None
    if path == root or not path.is_relative_to(root):
        log.info("open_in_app: %s leaves the lesson folder", name)
        return None
    return path


def app_word(tool: str) -> str:
    """The app's short name for card copy: "Excel", "LibreOffice"."""
    return (appsmod.process_names(tool) or [appsmod.label(tool)])[0]


def sheet_open_argv(tool: str, path: Path, platform: str | None = None) -> list[str]:
    """How the learner's app opens the workbook: `open -a <App> <file>` on a Mac (the app the setup scan names),
    the file's own app elsewhere."""
    import sys

    plat = platform or sys.platform
    if plat == "darwin":
        e = appsmod.LICENSED.get(tool) or appsmod.FREE_APPS.get(tool) or {}
        app = e.get("app") or appsmod.label(tool)
        return ["open", "-a", app, str(path)]
    if plat.startswith("win"):
        return ["cmd", "/c", "start", "", str(path)]
    return ["xdg-open", str(path)]


# ------------------------------------------------------------------ the card

def _row(items: list[dict]) -> dict | None:
    return next((it for it in items or [] if isinstance(it, dict) and str(it.get("tool") or "").lower() == TOOL
                 and it.get("kind") != "editor"), None)


def _blender_found(row: dict | None) -> bool:
    if row is not None and (row.get("ok") or row.get("installed")):
        return True
    try:
        return blender.find_blender() is not None
    except Exception:  # noqa: BLE001 - a failed look is "not found"
        return False


def _short(text: str, fallback: str) -> str:
    return text if len(text.split()) <= MAX_WORDS else fallback


def _sheet_card(s: Any, items: list[dict]) -> dict | None:
    """Open in Excel / LibreOffice: only when the setup scan found the app (or the learner said "I have it")."""
    tool = _tool(s)
    path = sheet_path(s)
    if path is None:
        return None
    row = next((it for it in items or [] if isinstance(it, dict) and str(it.get("tool") or "").lower() == tool), None)
    if row is None or row.get("using") or not (row.get("ok") or row.get("installed") or row.get("haveIt")):
        return None  # not found, or the learner chose another app (Google Sheets) for this one
    try:
        from server.workspace import setup as S

        card = S.setup_card([row])
    except Exception:  # an odd row: no offer
        log.exception("open_in_app: sheet setup card failed")
        return None
    word = app_word(tool)
    card.update(title=f"{word} is ready", body=_short(f"Open {path.name} in {word}?", f"Open the lesson's workbook in {word}?"),
                actions=["open_in_app"])
    setup = card.setdefault("setup", {})
    setup["actionLabels"] = {"open_in_app": f"Open in {word}"}
    setup["holdVideo"] = False
    return card


def open_card(s: Any, items: list[dict]) -> dict | None:
    """The Open in Blender setup card, or None (flag off, workspace off, not a Blender lesson, no scene name, no
    Blender on this Mac). setup.items: the Blender row only. A spreadsheet lesson gets Open in Excel (_sheet_card)."""
    if not APP_RENDERS_OPEN_IN_APP:
        return None
    ws = getattr(s, "workspace", None)
    if ws is None or not getattr(ws, "enabled", False):
        return None
    if is_sheet_lesson(s):
        return _sheet_card(s, items)
    if is_godot_lesson(s):
        return _godot_card(s, items)
    if file_app(s) is not None and not is_blender_lesson(s):
        return _file_app_card(s, items)
    if not is_blender_lesson(s) and (web := _web_card(s)) is not None:
        return web
    path = blend_path(s)
    if path is None:
        return None
    row = _row(items)
    if not _blender_found(row):
        return None
    try:
        from server.workspace import setup as S

        card = S.setup_card([row] if row else [])
    except Exception:  # an odd row: no offer (the old note stays)
        log.exception("open_in_app: setup card failed")
        return None
    card.update(title=TITLE, body=_short(f"Open {path.name} in {LABEL}?", f"Open the lesson's scene in {LABEL}?"),
                actions=["open_in_app"])
    setup = card.setdefault("setup", {})
    setup["actionLabels"] = {"open_in_app": LABEL_OPEN}
    setup["holdVideo"] = False
    return card


def offer_card(s: Any, items: list[dict]) -> dict | None:
    """open_card; with APP_RENDERS_OPEN_IN_APP off, the old passing note ("Blender is ready", no buttons)."""
    if not APP_RENDERS_OPEN_IN_APP:
        note = setup_apps.ready_note(items or [])
        return setup_apps.note_card(note) if note else None
    return open_card(s, items)


# ------------------------------------------------------------------ the button

def _state(s: Any) -> dict:
    st = getattr(s, "_open_in_app", None)
    if not isinstance(st, dict):
        st = {"lock": asyncio.Lock(), "launched": {}, "watch": None, "watches": {}}
        s._open_in_app = st
    return st


def _now(s: Any) -> float:
    clock = getattr(s, "clock", None)
    return float(clock()) if callable(clock) else time.monotonic()


def _instances() -> list[dict]:
    try:
        return list(bx.instances() or [])
    except Exception:  # noqa: BLE001 - no answer is "no Blender with the bridge"
        return []


def _running_pids() -> list[int]:
    """pids of every running Blender (NSWorkspace, bundle org.blenderfoundation.blender); [] off macOS."""
    try:
        import AppKit
    except ImportError:
        return []
    try:
        apps = AppKit.NSRunningApplication.runningApplicationsWithBundleIdentifier_(blender.BUNDLE_ID) or []
        return [int(a.processIdentifier()) for a in apps if not a.isTerminated()]
    except Exception:  # noqa: BLE001
        return []


def running_without_bridge(found: list[dict]) -> bool:
    """A Blender runs that no bridge answers for (opened by the learner, without start_bridge.py): launching another
    would leave the learner with two. The seam tests replace."""
    pids = set(_running_pids())
    if not pids:
        return False
    bridged = {h.get("pid") for h in found if isinstance(h.get("pid"), int)}
    unknown = sum(1 for h in found if not isinstance(h.get("pid"), int))  # an older bridge without a pid
    return len(pids - bridged) > unknown


def _without_bridge(argv: list[str]) -> list[str]:
    """launch_argv minus its '--python <start_bridge.py>' pair (an old packaged app without blender-addon/)."""
    out = list(argv)
    if "--python" in out:
        i = out.index("--python")
        del out[i:i + 2]
    return out


async def _say(s: Any, text: str) -> None:
    await s.emit("card", setup_apps.note_card(text))


OPEN_WAIT_S = 10.0  # `open -a <App> <file>` returns once the app has the file (or says it has no such app)


def retry_card(title: str, body: str = "") -> dict:
    """A failure that stays up with one button, Try again (the card's open_in_app: the same press again)."""
    return {"kind": "setup", "title": title, "body": body, "actions": ["open_in_app"],
            "setup": {"actionLabels": {"open_in_app": RETRY}, "holdVideo": False, "editorNeeded": False, "items": []}}


async def _retry(s: Any, title: str, body: str = "") -> None:
    await s.emit("card", retry_card(title, body))


def _launch(ws: Any, argv: list[str]) -> tuple[bool, Any]:
    """(started?, the process or None): Workspace.start when it has one (the real launcher), else its runner."""
    if ws is None:
        return False, None
    start = getattr(ws, "start", None)
    if callable(start):
        proc = start(argv)
        return proc is not None, proc
    return bool(ws.run(argv)), None


def _exit_code(proc: Any, timeout: float) -> int | None:
    """proc's exit code, waiting up to timeout; None when it still runs (or there is no process to ask)."""
    if proc is None:
        return None
    try:
        return proc.wait(timeout=timeout)
    except Exception:  # noqa: BLE001 - TimeoutExpired: still running, as good as opened
        return None


def _exited(proc: Any) -> bool:
    try:
        return proc is not None and proc.poll() is not None
    except Exception:  # noqa: BLE001
        return False


_HANDS_OFF = ("open", "xdg-open", "cmd")  # launchers that exit at once, their code saying whether the app took it


def _hands_off(argv: list[str]) -> bool:
    return bool(argv) and Path(argv[0]).name in _HANDS_OFF


def _cant_open_body(word: str) -> str:
    return _short(f"Check {word} is in Applications, then try again.", "Check the app is installed, then try again.")


async def _open_or_retry(s: Any, argv: list[str] | None, word: str) -> tuple[bool, Any]:
    """Launch argv. A launcher that hands off (`open -a`, xdg-open) is waited on, up to OPEN_WAIT_S, for its exit
    code: not 0 means the app never got the file. Every failure is a card with Try again. -> (opened?, the process)."""
    ok, proc = _launch(getattr(s, "workspace", None), argv) if argv else (False, None)
    if not ok:
        await _retry(s, f"Couldn't start {word}")
        return False, None
    if _hands_off(argv):
        code = await asyncio.to_thread(_exit_code, proc, OPEN_WAIT_S)
        if code not in (None, 0):  # `open -a`: no such app, or it wouldn't start
            log.info("open_in_app: %s exited %s", argv[:3], code)
            await _retry(s, f"Couldn't open {word}", _cant_open_body(word))
            return False, None
    return True, proc


def _watch_started(s: Any, key: Path, proc: Any, word: str, closed_body: str = CLOSED_BODY, ready=None) -> None:
    """After an app started directly (not through `open`): _watch_app, once per key (a new press replaces it)."""
    if proc is None and ready is None:  # nothing to watch
        return
    st = _state(s)
    old = st["watches"].get(str(key))
    if old is not None and not old.done():
        old.cancel()
    st["watches"][str(key)] = st["watch"] = s._spawn(_watch_app(s, key, proc, word, closed_body, ready), timer=True)


async def _watch_app(s: Any, key: Path, proc: Any, word: str, closed_body: str, ready=None) -> bool:
    """Blender's _watch for the other apps. An exit that isn't 0 before the app is up: "<App> closed right away",
    Try again (an exit 0 is a hand-off, like Chrome's second launch opening a tab in the running one). ready (Chrome:
    its DevTools port answers) is the app's own connection signal: nothing by WATCH_S says "didn't connect", Try
    again, and a late answer until WATCH_LATE_S says it connected. With no signal, still running at WATCH_S is open.
    -> True when the app is up."""
    waited, told, epoch = 0.0, False, getattr(s, "lesson_epoch", None)
    limit = WATCH_S + WATCH_LATE_S if ready is not None else WATCH_S
    while waited < limit:
        await asyncio.sleep(WATCH_POLL_S)
        waited += WATCH_POLL_S
        if getattr(s, "lesson_epoch", None) != epoch:
            return False
        if ready is not None and await asyncio.to_thread(_answers, ready):
            if told:
                await _say(s, f"{word} is connected")
            return True
        code = proc.poll() if _exited(proc) else None
        if code not in (None, 0):
            log.info("open_in_app: %s exited %s before it was up", word, code)
            _forget_launch(s, key)
            await _retry(s, f"{word} closed right away", closed_body)
            return False
        if ready is None and code == 0:
            return True
        if ready is not None and not told and waited >= WATCH_S:
            log.info("open_in_app: %s didn't answer within %.0f s", word, WATCH_S)
            told = True
            _forget_launch(s, key)
            await _retry(s, f"{word} didn't connect", f"Quit miyagi's {word} if it's open, then try again.")
    return ready is None


def _answers(ready) -> bool:
    try:
        return bool(ready())
    except Exception:  # noqa: BLE001 - no answer
        return False


def _app_word(s: Any) -> str:
    """The app the press was for, for the last-resort card."""
    try:
        if is_sheet_lesson(s):
            return app_word(_tool(s))
        if is_godot_lesson(s):
            return "Godot"
        if (fa := file_app(s)) is not None and not is_blender_lesson(s):
            return FILE_APPS[fa[0]]["label"]
        if not is_blender_lesson(s) and web_lesson(s) is not None:
            return "Chrome"
    except Exception:  # noqa: BLE001
        pass
    return LABEL


async def act(s: Any, text: str | None = None) -> None:
    """The setup card's Open in <App>. Every failure is one short card with Try again; nothing raises."""
    try:
        await _act(s, text)
    except Exception:  # never a crash for a button
        log.exception("open_in_app failed")
        try:
            await _retry(s, f"Couldn't start {_app_word(s)}. Try again.")
        except Exception:
            log.exception("open_in_app: the failure card failed too")


async def _act(s: Any, text: str | None) -> None:
    tool = (text or "").strip().lower()
    if is_sheet_lesson(s) and tool in ("", _tool(s)):
        await _act_sheet(s)
        return
    if is_godot_lesson(s) and tool in ("", GODOT):
        await _act_godot(s)
        return
    if (fa := file_app(s)) is not None and not is_blender_lesson(s) and tool in ("", fa[0], *FILE_APPS[fa[0]]["rows"]):
        await _act_file_app(s)
        return
    if tool in ("", CHROME, "browser") and not is_blender_lesson(s) and web_lesson(s) is not None:
        await _act_web(s)
        return
    if tool and tool != TOOL:
        await _say(s, OTHER_APP)
        return
    path = blend_path(s)
    if path is None:
        await _say(s, NO_SCENE)
        return
    exe = await asyncio.to_thread(blender.find_blender)
    if not exe:
        await _say(s, NO_BLENDER)
        return
    st = _state(s)
    async with st["lock"]:  # two presses at once: the second waits, then sees the first's launch
        found = await asyncio.to_thread(_instances)
        if bx.pick(found, path) is not None:
            await _say(s, ALREADY_OPEN)
            return
        last = st["launched"].get(str(path))
        if last is not None and _now(s) - last < LAUNCH_GRACE_S:
            await _say(s, OPENING)
            return
        if await asyncio.to_thread(running_without_bridge, found):
            await _say(s, QUIT_FIRST)
            return
        if await asyncio.to_thread(blender.too_old, exe):  # Nov 28: the Blender about to open needs 4.2+ (bridge, dumper)
            await _say(s, TOO_OLD)
            return
        # missing, or 0 bytes (lesson mode touches step files): Blender's factory scene, made headless
        if not blender.has_content(path) and not await asyncio.to_thread(blender.create_blend, path, blender=exe):
            await _retry(s, CREATE_FAILED)
            return
        argv = bx.launch_argv(path, blender=exe)
        if not argv:
            await _say(s, NO_BLENDER)
            return
        bridged = Path(bx.BRIDGE_START).is_file()
        if not bridged:
            log.warning("open_in_app: %s is missing (blender-addon not bundled): opening Blender without the bridge",
                        bx.BRIDGE_START)
            argv = _without_bridge(argv)
        ok, proc = _launch(getattr(s, "workspace", None), argv)
        if not ok:
            await _retry(s, LAUNCH_FAILED)
            return
        st["launched"][str(path)] = _now(s)
        log.info("open_in_app: launched Blender on %s", path)
        await _say(s, _short(f"Opening {path.name} in {LABEL}", f"Opening {LABEL}"))
        if not bridged:  # no bridge can answer: "didn't connect" / "closed right away" would only mislead
            return
        gen, step = getattr(s, "step_gen", None), getattr(s, "step", None)
        st["watch"] = s._spawn(_watch(s, path, gen, step, proc), timer=True)


def _current(s: Any, gen: Any, step: Any) -> bool:
    return step is not None and getattr(s, "step_gen", None) == gen and getattr(s, "step", None) is step


def _app_lesson(s: Any) -> bool:
    try:
        return bool(onscreen_coach.is_app_lesson(s))
    except Exception:  # noqa: BLE001 - unsure: no circle (a wrong circle is worse than none)
        return False


def _forget_launch(s: Any, path: Path) -> None:
    """Try again launches again: the grace was for a Blender on its way, and that one isn't coming."""
    _state(s)["launched"].pop(str(path), None)


async def _watch(s: Any, path: Path, gen: Any, step: Any, proc: Any = None) -> bool:
    """Poll the bridge every WATCH_POLL_S. Every launch ends in a clear state (Dec 19: a card that said "Opening" for
    ever): the bridge answers (connected); the process exits first (closed right away: Gatekeeper, a damaged app); or
    nothing by WATCH_S ("didn't connect", Try again), still looking until WATCH_LATE_S for a slow first launch, which
    then says it connected. Once connected, and the step of the press is still current in an app lesson, the on-screen
    coach looks for that step again (once). -> True when it did."""
    waited, told, epoch = 0.0, False, getattr(s, "lesson_epoch", None)
    while waited < WATCH_S + WATCH_LATE_S:
        await asyncio.sleep(WATCH_POLL_S)
        waited += WATCH_POLL_S
        if getattr(s, "lesson_epoch", None) != epoch:  # another lesson (or none): this launch is no longer ours to say
            return False
        found = await asyncio.to_thread(_instances)
        if bx.pick(found, path) is not None:
            if told:
                await _say(s, CONNECTED)
            if not _current(s, gen, step) or not _app_lesson(s):
                return False
            s._spawn(onscreen_coach.on_step(s, gen, step))
            return True
        if _exited(proc):
            log.info("open_in_app: Blender exited (%s) before its bridge answered for %s", proc.poll(), path)
            _forget_launch(s, path)
            await _retry(s, CLOSED, CLOSED_BODY)
            return False
        if not told and waited >= WATCH_S:
            log.info("open_in_app: no bridge answered for %s within %.0f s", path, WATCH_S)
            told = True
            _forget_launch(s, path)
            await _retry(s, NO_BRIDGE, NO_BRIDGE_BODY)
    return False


async def _act_sheet(s: Any) -> None:
    """Open in Excel: make the lesson's workbook when it is missing or empty, then open it in the app (once per
    LAUNCH_GRACE_S per file)."""
    tool = _tool(s)
    word = app_word(tool)
    path = sheet_path(s)
    if path is None:
        await _say(s, "This lesson has no workbook to open.")
        return
    st = _state(s)
    async with st["lock"]:
        last = st["launched"].get(str(path))
        if last is not None and _now(s) - last < LAUNCH_GRACE_S:
            await _say(s, f"{word} is opening. Give it a moment.")
            return
        if not await asyncio.to_thread(sheets.new_workbook, path):
            await _retry(s, "Couldn't make the workbook.")
            return
        ok, _proc = await _open_or_retry(s, sheet_open_argv(tool, path), word)
        if not ok:
            return
        st["launched"][str(path)] = _now(s)
        log.info("open_in_app: opened %s in %s", path, word)
        # the checks read the SAVED workbook: nothing passes until the learner saves
        await s.emit("card", {**setup_apps.note_card(_short(f"Opening {path.name} in {word}", f"Opening {word}")),
                              "body": SAVE_HINT})

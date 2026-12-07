"""Unreal Engine: the level the learner has open in the Unreal Editor, sent by miyagi's own editor script
(server/workspace/unreal_bridge/miyagi_unreal.py, MIC-144, Dec 7). Unreal's Python Editor Script Plugin runs it inside
the editor; about once a second it reads the level on the editor's thread and POSTs it to this engine on localhost
(POST /unreal/state, with the engine token like the VS Code companion). No screen reading, no saved-file parsing:
Unreal saves levels and assets as binary .umap / .uasset files, so the editor itself is the only honest reader.

    record(payload)        validate one document and keep it (the latest only, in memory). Never raises.
    state_text()           the latest document as the lines a check reads (below)
    refresh(path)          write state_text to <lesson>/unreal-state.txt, at most once a second
                           (the evaluator calls it before a check reads that file; off unless enable())
    install_bridge()       copy the editor script to ~/.miyagi/unreal-bridge/ (enable() does it at engine start)
    received_at            time.time() of the latest accepted document, None before the first

The text, one fact per line, actors by their Outliner label, numbers as the Details panel shows them (cm, degrees):

    unreal: connected, project "MyGame", level /Game/Maps/Intro (9 actors)
    unreal: level saved                               ("unreal: level has unsaved changes")
    unreal: game default map /Game/Maps/Intro          (and "unreal: editor startup map ...")
    unreal: selected Crate
    actor Floor: StaticMeshActor at (0, 0, 0) rotation (0, 0, 0) scale (2, 2, 1)
    Floor: mesh /Engine/BasicShapes/Plane, material /Game/Materials/M_Floor
    actor Crate: StaticMeshActor at (200, 0, 50) rotation (0, 45, 0) scale (1, 1, 1), folder Props
    actor Lamp: PointLight at (200, 0, 250) ...
    Lamp: light intensity 8, color #FFA040
    actor BP_Door: blueprint /Game/Blueprints/BP_Door at (400, 0, 0) ...
    BP_Door: component DoorMesh (StaticMeshComponent), mesh /Engine/BasicShapes/Cube
    BP_Door: component Trigger (BoxComponent)
    blueprint /Game/Blueprints/BP_Door: parent Actor
    blueprint /Game/Blueprints/BP_Door: component Trigger (BoxComponent)
    material /Game/Materials/M_Crate: base color constant #C08040
    material /Game/Materials/M_Crate: base color parameter Color #C08040
    material instance /Game/Materials/MI_Pillar: parent /Game/Materials/M_Crate, Color #2040FF
    play: ran 2 times, from a Player Start             ("play: running" while it runs; "play: never run")
    play: player walked 640 cm
    play: BP_Door DoorMesh turned (0, 0, 0 -> 0, 90, 0)

Rotation is (pitch, yaw, roll), as the Details panel's Y, Z, X. The first line says "unreal: not connected (run the
miyagi script in Unreal)" before anything arrives, and when nothing arrived for STALE_S (Unreal closed, the script
stopped); the last level's lines still follow it, so a step the learner passed before quitting stays passed.

What is sent, and only this (the script builds it): the project's name and engine version, the level's path, the
unsaved flag, the default maps from Config/DefaultEngine.ini, the selected actors' labels, per actor its label, name,
class, Blueprint, folder, transform and components (name, class, static mesh, material paths, a light's intensity and
color, relative rotation and location), the Blueprints under /Game (parent class, component names and classes,
variable names), the materials under /Game (Base Color input kind and color, an instance's parent and parameters), and
Play in Editor (running, sessions, Player Start, distance walked, which components turned or moved). Never meshes,
textures, Blueprint graphs, C++ code, other projects or the Epic account.

Saved-level reading without the editor running (a headless `UnrealEditor-Cmd -run=pythonscript`) is not built: the
state is live only. docs/INTEGRATIONS.md says so.
"""
from __future__ import annotations

import logging
import math
import os
import re
import threading
import time
from pathlib import Path

log = logging.getLogger(__name__)

STATE_FILE = "unreal-state.txt"
FORMAT = "miyagi-unreal 1"
NOT_CONNECTED = "unreal: not connected (run the miyagi script in Unreal)"
EVERY_S = 1.0
STALE_S = 20.0  # the script sends at least every 5 s; past this, Unreal is closed or the script stopped
MAX_ACTORS = 2000
MAX_COMPONENTS = 32
MAX_ASSETS = 300
MAX_NAME = 200
MAX_CHANGES = 50

BRIDGE_SRC = Path(__file__).with_name("unreal_bridge")  # shipped with the engine (server/ is in the app bundle)
BRIDGE_FILES = ("miyagi_unreal.py", "README.md")

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}
_doc: dict | None = None
received_at: float | None = None


def bridge_dir() -> Path:
    """~/.miyagi/unreal-bridge (MIYAGI_DOT_DIR overrides ~/.miyagi): a fixed path the learner runs the script from."""
    return Path(os.environ.get("MIYAGI_DOT_DIR") or Path.home() / ".miyagi").expanduser() / "unreal-bridge"


def install_bridge() -> Path | None:
    """Copy the editor script to bridge_dir() when it differs. Its path, or None when it can't."""
    try:
        dest = bridge_dir()
        dest.mkdir(parents=True, exist_ok=True)
        for name in BRIDGE_FILES:
            src = (BRIDGE_SRC / name).read_bytes()
            target = dest / name
            if not target.is_file() or target.read_bytes() != src:
                tmp = target.with_suffix(target.suffix + ".tmp")
                tmp.write_bytes(src)
                os.replace(tmp, target)
        return dest / "miyagi_unreal.py"
    except OSError as exc:
        log.warning("unreal: cannot install the editor script in %s: %s", bridge_dir(), exc.strerror)
        return None


def enable(on: bool = True) -> None:
    """The engine turns it on at start (app_files.enable_all) and puts the script where the lesson says to run it."""
    global _on
    _on = bool(on)
    if _on:
        install_bridge()


def enabled() -> bool:
    return _on


def reset() -> None:
    """Off, no document, nothing written yet (tests)."""
    global _on, _doc, received_at
    _on = False
    with _lock:
        _last.clear()
        _doc = None
        received_at = None


def document() -> dict | None:
    return _doc


# ---------------------------------------------------------------- validation
class _Bad(ValueError):
    pass


_SAFE = re.compile(r"[\x00-\x1f\x7f]")
_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _str(v, cap: int = MAX_NAME) -> str:
    if v is None:
        return ""
    if not isinstance(v, str):
        raise _Bad("not a string")
    return _SAFE.sub(" ", v)[:cap]


def _num(v) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise _Bad("not a number")
    return float(v)


def _vec(v) -> list[float]:
    if not isinstance(v, list) or len(v) != 3:
        raise _Bad("not a vector")
    return [_num(x) for x in v]


def _opt_vec(v) -> list[float] | None:
    return None if v is None else _vec(v)


def _hex(v) -> str | None:
    if v is None:
        return None
    if not isinstance(v, str) or not _HEX.match(v):
        raise _Bad("not a color")
    return v.upper()


def _list(v, cap: int) -> list:
    if v is None:
        return []
    if not isinstance(v, list):
        raise _Bad("not a list")
    return v[:cap]


def _dict(v) -> dict:
    if v is None:
        return {}
    if not isinstance(v, dict):
        raise _Bad("not an object")
    return v


def _component(c) -> dict:
    c = _dict(c)
    out = {"name": _str(c.get("name")), "class": _str(c.get("class")), "mesh": _str(c.get("mesh")) or None,
           "materials": [_str(m) for m in _list(c.get("materials"), 8)], "rotation": _opt_vec(c.get("rotation")),
           "location": _opt_vec(c.get("location")), "color": _hex(c.get("color"))}
    out["intensity"] = _num(c["intensity"]) if c.get("intensity") is not None else None
    return out


def _actor(a) -> dict:
    a = _dict(a)
    label = _str(a.get("label")) or _str(a.get("name"))
    if not label:
        raise _Bad("actor without a name")
    return {"label": label, "name": _str(a.get("name")) or label, "class": _str(a.get("class")),
            "blueprint": _str(a.get("blueprint")) or None, "folder": _str(a.get("folder")),
            "location": _vec(a.get("location")), "rotation": _vec(a.get("rotation")), "scale": _vec(a.get("scale")),
            "components": [_component(c) for c in _list(a.get("components"), MAX_COMPONENTS)]}


def _blueprint(b) -> dict:
    b = _dict(b)
    return {"path": _str(b.get("path")), "parent": _str(b.get("parent")),
            "components": [{"name": _str(_dict(c).get("name")), "class": _str(_dict(c).get("class"))}
                           for c in _list(b.get("components"), MAX_COMPONENTS)],
            "variables": [{"name": _str(_dict(v).get("name")), "type": _str(_dict(v).get("type"))}
                          for v in _list(b.get("variables"), 50)]}


def _material(m) -> dict:
    m = _dict(m)
    kind = _str(m.get("kind"))
    if kind not in ("material", "instance"):
        raise _Bad("material kind")
    out: dict = {"path": _str(m.get("path")), "kind": kind}
    if kind == "material":
        bc = m.get("base_color")
        if bc is not None:
            bc = _dict(bc)
            out["base_color"] = {"kind": _str(bc.get("kind"), 40), "name": _str(bc.get("name")), "hex": _hex(bc.get("hex"))}
        return out
    out["parent"] = _str(m.get("parent"))
    out["vectors"] = {_str(k): _hex(v) for k, v in list(_dict(m.get("vectors")).items())[:20]}
    out["scalars"] = {_str(k): _num(v) for k, v in list(_dict(m.get("scalars")).items())[:20]}
    return out


def _play(p) -> dict:
    p = _dict(p)
    sessions = p.get("sessions", 0)
    if isinstance(sessions, bool) or not isinstance(sessions, int) or sessions < 0:
        raise _Bad("sessions")
    changes = []
    for c in _list(p.get("changes"), MAX_CHANGES):
        c = _dict(c)
        what = _str(c.get("what"), 20)
        if what not in ("turned", "moved"):
            raise _Bad("change kind")
        changes.append({"actor": _str(c.get("actor")), "component": _str(c.get("component")), "what": what,
                        "from": _vec(c.get("from")), "to": _vec(c.get("to"))})
    return {"active": p.get("active") is True, "sessions": sessions, "player_start": p.get("player_start") is True,
            "walked": _num(p.get("walked", 0)), "changes": changes}


def _normalize(payload) -> dict:
    if not isinstance(payload, dict) or payload.get("format") != FORMAT:
        raise _Bad("not a miyagi-unreal document")
    actors = payload.get("actors")
    if not isinstance(actors, list) or len(actors) > MAX_ACTORS:
        raise _Bad("actors")
    maps = _dict(payload.get("maps"))
    return {
        "project": _str(payload.get("project")), "engine": _str(payload.get("engine"), 60),
        "level": _str(payload.get("level")), "dirty": payload.get("dirty") is True,
        "maps": {k: _str(maps.get(k)) for k in ("game_default", "editor_startup") if maps.get(k)},
        "selected": [_str(s) for s in _list(payload.get("selected"), 50)],
        "actors": [_actor(a) for a in actors], "truncated": payload.get("truncated") is True,
        "blueprints": [_blueprint(b) for b in _list(payload.get("blueprints"), MAX_ASSETS)],
        "materials": [_material(m) for m in _list(payload.get("materials"), MAX_ASSETS)],
        "play": _play(payload.get("play")),
    }


def record(payload, now: float | None = None) -> bool:
    """Validate and keep one document from the script. False (and nothing kept) when it isn't one."""
    global _doc, received_at
    try:
        doc = _normalize(payload)
    except (_Bad, RecursionError, TypeError, ValueError) as exc:
        log.info("unreal: refused a document (%s)", exc)
        return False
    with _lock:
        _doc = doc
        received_at = time.time() if now is None else now
    return True


# ---------------------------------------------------------------- the text a check reads
def _n(v: float) -> str:
    """200.0 -> "200", 12.345 -> "12.35", -0.0 -> "0": like the Details panel, without its trailing zeros."""
    r = round(v, 2)
    if r == 0:
        return "0"
    return f"{r:.2f}".rstrip("0").rstrip(".")


def _v(v: list[float]) -> str:
    return ", ".join(_n(x) for x in v)


def _actor_lines(a: dict) -> list[str]:
    kind = f"blueprint {a['blueprint']}" if a.get("blueprint") else a["class"]
    head = f"actor {a['label']}: {kind} at ({_v(a['location'])}) rotation ({_v(a['rotation'])}) scale ({_v(a['scale'])})"
    if a.get("folder"):
        head += f", folder {a['folder']}"
    out = [head]
    for c in a["components"]:
        bits = ([f"mesh {c['mesh']}"] if c.get("mesh") else []) + \
               (["material " + ", ".join(c["materials"])] if c.get("materials") else [])
        if c["intensity"] is not None or c.get("color"):
            out.append(f"{a['label']}: light intensity {_n(c['intensity'] or 0)}, color {c.get('color') or '?'}")
        if a.get("blueprint"):  # a Blueprint's own parts by name: "BP_Door: component DoorMesh (StaticMeshComponent)"
            if c["class"] != "SceneComponent":
                out.append(f"{a['label']}: component {c['name']} ({c['class']})" + "".join(", " + b for b in bits))
        elif bits:  # a placed mesh reads short: "Crate: mesh /Engine/BasicShapes/Cube, material /Game/M_Crate"
            out.append(f"{a['label']}: " + ", ".join(bits))
    return out


def _material_lines(m: dict) -> list[str]:
    if m["kind"] == "material":
        bc = m.get("base_color")
        if not bc:
            return [f"material {m['path']}"]
        what = bc["kind"] + (f" {bc['name']}" if bc.get("name") else "") + (f" {bc['hex']}" if bc.get("hex") else "")
        return [f"material {m['path']}: base color {what}"]
    params = [f"{k} {v}" for k, v in m.get("vectors", {}).items() if v] + \
             [f"{k} {_n(v)}" for k, v in m.get("scalars", {}).items()]
    return [f"material instance {m['path']}: parent {m.get('parent') or '?'}" + (", " + ", ".join(params) if params else "")]


def state_text(doc: dict | None = None, now: float | None = None) -> str:
    """The latest document (or `doc`, a normalized one) as the lines in the module doc."""
    doc = _doc if doc is None else doc
    if doc is None:
        return NOT_CONNECTED + "\n"
    now = time.time() if now is None else now
    fresh = received_at is None or doc is not _doc or now - received_at <= STALE_S
    head = f'project "{doc["project"]}", level {doc["level"] or "(unsaved)"} ({len(doc["actors"])} actors)'
    lines = [f"unreal: connected, {head}" if fresh else f"{NOT_CONNECTED}; last seen: {head}"]
    lines.append("unreal: level has unsaved changes" if doc["dirty"] else "unreal: level saved")
    if doc["maps"].get("game_default"):
        lines.append(f"unreal: game default map {doc['maps']['game_default']}")
    if doc["maps"].get("editor_startup"):
        lines.append(f"unreal: editor startup map {doc['maps']['editor_startup']}")
    lines += [f"unreal: selected {s}" for s in doc["selected"] if s]
    if doc.get("truncated"):
        lines.append(f"unreal: truncated at {len(doc['actors'])} actors")
    for a in doc["actors"]:
        lines += _actor_lines(a)
    for b in doc["blueprints"]:
        lines.append(f"blueprint {b['path']}: parent {b['parent'] or '?'}")
        lines += [f"blueprint {b['path']}: component {c['name']} ({c['class']})" for c in b["components"]]
        lines += [f"blueprint {b['path']}: variable {v['name']}" + (f" ({v['type']})" if v["type"] else "")
                  for v in b["variables"]]
    for m in doc["materials"]:
        lines += _material_lines(m)
    p = doc["play"]
    if p["active"]:
        lines.append("play: running" + (", from a Player Start" if p["player_start"] else ""))
    if p["sessions"]:
        times = "1 time" if p["sessions"] == 1 else f"{p['sessions']} times"
        lines.append(f"play: ran {times}" + (", from a Player Start" if p["player_start"] else ""))
        lines.append(f"play: player walked {_n(p['walked'])} cm")
    else:
        lines.append("play: never run")
    for c in p["changes"]:
        lines.append(f"play: {c['actor']} {c['component']} {c['what']} ({_v(c['from'])} -> {_v(c['to'])})")
    return "\n".join(lines) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike) -> bool:
    """Bring <lesson>/unreal-state.txt up to date (at most once a second per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        text = state_text()
        p = Path(key)
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception:  # noqa: BLE001  a check reads whatever is on disk
        log.exception("unreal state refresh failed")
        return False


def handle_post(payload) -> tuple[int, dict]:
    """POST /unreal/state: (status, JSON reply). 200 {ok, actors} or 422 {ok: false, error}."""
    if not record(payload):
        return 422, {"ok": False, "error": "not a miyagi-unreal document"}
    return 200, {"ok": True, "actors": len((_doc or {}).get("actors") or [])}


# ---------------------------------------------------------------- the lesson's checks
# file_contains patterns on unreal-state.txt that pass when each Intro to Unreal lesson's `passes` sentence is true
# (plans/catalog.json intro-unreal). The guide (server/lesson/app_guides.py) shows them to the lesson builder, and
# tests/test_unreal_state.py runs each through the real evaluator on recorded documents.
LESSON_CHECKS: dict[str, list[str]] = {
    "Find your way around the editor": [r"^unreal: connected, .* level /Game/Maps/Intro ", r"^actor Floor: ",
                                        r"^actor \S+: DirectionalLight "],
    "Place and move actors": [r"^actor Crate: StaticMeshActor at \(200, 0, 50\)",
                              r"^actor Pillar: \S+ at .* scale \([\d.]+, [\d.]+, 2\)"],
    "Your first material": [r"^Crate: mesh \S+, material /Game/\S*/M_Crate$",
                            r"^material /Game/\S*/M_Crate: base color (constant|parameter)"],
    "Material instances": [r"^Pillar: mesh \S+, material /Game/\S*/MI_Pillar$",
                           r"^material instance /Game/\S*/MI_Pillar: parent /Game/\S*/M_Crate, .*Color #"],
    "Light the scene": [r"^actor Lamp: PointLight ", r"^Lamp: light intensity [\d.]+, color #(?!FFFFFF)"],
    "Play in Editor": [r"^play: (ran|running).*, from a Player Start"],
    "Your first Blueprint": [r"^blueprint /Game/\S*/BP_Door: parent Actor$",
                             r"^blueprint /Game/\S*/BP_Door: component DoorMesh \(StaticMeshComponent\)$",
                             r"^actor \S+: blueprint /Game/\S*/BP_Door "],
    "A door that opens when you walk up": [r"^blueprint /Game/\S*/BP_Door: component Trigger \(BoxComponent\)$",
                                           r"^play: \S+ DoorMesh (turned|moved) "],
    "Save and set the startup level": [r"^unreal: game default map /Game/Maps/Intro$", r"^unreal: level saved$"],
}

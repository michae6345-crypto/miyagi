"""miyagi for Unreal Engine: tells miyagi on this Mac what the open level holds (MIC-144, Dec 7).

Runs inside the Unreal Editor (5.1 or newer) with the Python Editor Script Plugin on. Start it with
Tools > Execute Python Script... and pick this file, or copy it to <YourProject>/Content/Python/init_unreal.py so it
starts with the project. It draws nothing and never changes the level.

About once a second, on the editor's own thread (Unreal's data may only be read there), it reads:
  - the project's name, the open level's path, whether the level has unsaved changes, and the project's default maps
    (Config/DefaultEngine.ini);
  - each actor in the level: its label, class (or Blueprint), Outliner folder, location, rotation and scale, and its
    components: name, class, static mesh, materials, a light's intensity and color, a component's relative rotation;
  - the Blueprints and materials under /Game: a Blueprint's parent class, components and variables; a material's
    Base Color input; a material instance's parent and its color and number parameters;
  - Play in Editor: whether it runs, how often it ran, whether a Player Start was used, how far the player walked, and
    which components turned or moved compared to the editor's level (a door that opened).

When the level changes (or every 5 s, so miyagi knows it is still connected) it POSTs that as JSON to
http://127.0.0.1:<port>/unreal/state (port 8787, MIYAGI_ENGINE_PORT overrides) with the engine's token from
~/.miyagi/engine-tokens/<port>.json, on a background thread with a 1 s timeout. Nothing else is sent, and nothing
leaves this Mac. Stop it with miyagi_unreal.stop() in the Python console, or close the editor.

server/workspace/unreal_state.py is the engine's side; its tests run this file against a fake `unreal` module.
"""
from __future__ import annotations

import json
import math
import os
import threading
import time
import urllib.request

FORMAT = "miyagi-unreal 1"
PORT = int(os.environ.get("MIYAGI_ENGINE_PORT") or 8787)
EVERY_S = 1.0  # read the level at most this often
HEARTBEAT_S = 5.0  # send even when nothing changed, this often
MAX_ACTORS = 2000
MAX_COMPONENTS = 32
MAX_ASSETS = 300

try:  # inside the editor; the tests install a fake before loading this file
    import unreal
except ImportError:  # pragma: no cover - imported outside Unreal: nothing to read
    unreal = None


# ---------------------------------------------------------------- small readers (each one never raises)
def _safe(fn, default=None):
    try:
        return fn()
    except Exception:  # noqa: BLE001 - an API one engine version lacks is just a fact we don't send
        return default


def _num(v) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0.0
    return round(f, 2) if math.isfinite(f) else 0.0


def _vec(v) -> list[float]:
    return [_num(getattr(v, "x", 0)), _num(getattr(v, "y", 0)), _num(getattr(v, "z", 0))]


def _rot(r) -> list[float]:
    """[pitch, yaw, roll], as the Details panel's Rotation shows them (X roll, Y pitch, Z yaw)."""
    return [_num(getattr(r, "pitch", 0)), _num(getattr(r, "yaw", 0)), _num(getattr(r, "roll", 0))]


def _hex(c) -> str | None:
    """A Color (0-255) or LinearColor (0-1) as #RRGGBB."""
    if c is None:
        return None
    rgb = [getattr(c, k, None) for k in ("r", "g", "b")]
    if any(not isinstance(v, (int, float)) for v in rgb):
        return None
    if all(isinstance(v, float) for v in rgb) and max(rgb) <= 1.0001:
        rgb = [v * 255 for v in rgb]
    return "#" + "".join(f"{max(0, min(255, round(v))):02X}" for v in rgb)


def _path(obj) -> str | None:
    """An asset's package path: /Game/Materials/M_Crate (the object name after the dot dropped)."""
    p = _safe(lambda: obj.get_path_name()) if obj is not None else None
    return str(p).split(".")[0] if p else None


def _cls(obj) -> str:
    return str(_safe(lambda: obj.get_class().get_name(), "") or "")


def _prop(obj, name, default=None):
    return _safe(lambda: obj.get_editor_property(name), default)


# ---------------------------------------------------------------- the level
def _component(c) -> dict:
    out = {"name": str(_safe(c.get_name, "") or ""), "class": _cls(c)}
    mesh = _prop(c, "static_mesh")
    if mesh is not None:
        out["mesh"] = _path(mesh)
    mats = _safe(lambda: c.get_materials(), []) or []
    if mats:
        out["materials"] = [m for m in (_path(m) for m in mats[:8]) if m]
    if "Light" in out["class"]:
        out["intensity"] = _num(_prop(c, "intensity", 0))
        out["color"] = _hex(_prop(c, "light_color"))
    rel = _prop(c, "relative_rotation")
    if rel is not None:
        out["rotation"] = _rot(rel)
    loc = _prop(c, "relative_location")
    if loc is not None:
        out["location"] = _vec(loc)
    return out


def _blueprint_of(actor) -> str | None:
    """/Game/Blueprints/BP_Door for an actor whose class a Blueprint generated, else None."""
    cls = _safe(actor.get_class)
    p = _safe(lambda: cls.get_path_name()) if cls is not None else None
    if p and str(p).startswith("/Game/") and str(p).endswith("_C"):
        return str(p).split(".")[0]
    return None


def _actor(a) -> dict:
    out = {
        "label": str(_safe(a.get_actor_label, "") or _safe(a.get_name, "") or ""),
        "name": str(_safe(a.get_name, "") or ""),
        "class": _cls(a),
        "folder": str(_safe(lambda: a.get_folder_path(), "") or ""),
        "location": _vec(_safe(a.get_actor_location)),
        "rotation": _rot(_safe(a.get_actor_rotation)),
        "scale": _vec(_safe(a.get_actor_scale3d)),
    }
    if bp := _blueprint_of(a):
        out["blueprint"] = bp
    comps = _safe(lambda: a.get_components_by_class(unreal.ActorComponent), []) or []
    out["components"] = [_component(c) for c in comps[:MAX_COMPONENTS]]
    return out


def _editor_world():
    sub = _safe(lambda: unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem))
    return _safe(lambda: sub.get_editor_world()) if sub is not None else None


def _game_world():
    sub = _safe(lambda: unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem))
    return _safe(lambda: sub.get_game_world()) if sub is not None else None


def _level_actors() -> list:
    sub = _safe(lambda: unreal.get_editor_subsystem(unreal.EditorActorSubsystem))
    return (_safe(lambda: sub.get_all_level_actors(), []) or []) if sub is not None else []


def _selected() -> list[str]:
    sub = _safe(lambda: unreal.get_editor_subsystem(unreal.EditorActorSubsystem))
    sel = (_safe(lambda: sub.get_selected_level_actors(), []) or []) if sub is not None else []
    return [str(_safe(a.get_actor_label, "") or "") for a in sel[:50]]


def _dirty(level: str | None) -> bool:
    maps = _safe(lambda: unreal.EditorLoadingAndSavingUtils.get_dirty_map_packages(), []) or []
    if not level:
        return bool(maps)
    names = [str(_safe(lambda m=m: m.get_name(), "") or "") for m in maps]
    return any(n == level or n.rsplit("/", 1)[-1] == level.rsplit("/", 1)[-1] for n in names)


def _maps() -> dict:
    """GameDefaultMap / EditorStartupMap from Config/DefaultEngine.ini, as the project saved them."""
    cfg = _safe(lambda: unreal.Paths.project_config_dir(), "") or ""
    out = {}
    try:
        with open(os.path.join(cfg, "DefaultEngine.ini"), encoding="utf-8", errors="replace") as fh:
            for line in fh:
                k, _, v = line.strip().partition("=")
                if k in ("GameDefaultMap", "EditorStartupMap") and v:
                    out["game_default" if k == "GameDefaultMap" else "editor_startup"] = v.split(".")[0]
    except OSError:
        pass
    return out


# ---------------------------------------------------------------- Blueprints and materials
def _assets(class_names: tuple[str, ...]) -> list:
    reg = _safe(lambda: unreal.AssetRegistryHelpers.get_asset_registry())
    found = (_safe(lambda: reg.get_assets_by_path("/Game", recursive=True), []) or []) if reg is not None else []
    out = []
    for d in found:
        cls = _safe(lambda d=d: str(d.asset_class_path.asset_name)) or _safe(lambda d=d: str(d.asset_class), "")
        if cls in class_names:
            out.append((cls, str(_safe(lambda d=d: d.package_name, "") or ""), d))
        if len(out) >= MAX_ASSETS:
            break
    return out


def _parent_tag(data) -> str:
    """The asset registry's ParentClass tag ("/Script/CoreUObject.Class'/Script/Engine.Actor'") as "Actor"."""
    tag = str(_safe(lambda: data.get_tag_value("ParentClass"), "") or "")
    inner = tag.split("'")[1] if tag.count("'") >= 2 else tag
    return inner.strip('"').rsplit(".", 1)[-1]


def _blueprint(path: str, data=None) -> dict:
    bp = _safe(lambda: unreal.EditorAssetLibrary.load_asset(path))
    out = {"path": path, "components": [], "variables": []}
    parent = _prop(bp, "parent_class")
    out["parent"] = (str(_safe(lambda: parent.get_name(), "") or "") if parent is not None else "") or _parent_tag(data)
    sub = _safe(lambda: unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem))
    handles = (_safe(lambda: sub.k2_gather_subobject_data_for_blueprint(context=bp), []) or []) if sub else []
    lib = getattr(unreal, "SubobjectDataBlueprintFunctionLibrary", None)
    for h in handles[:MAX_COMPONENTS]:
        data = _safe(lambda h=h: lib.get_data(h)) if lib else None
        obj = _safe(lambda d=data: lib.get_object(d)) if data is not None else None
        name = _safe(lambda d=data: str(lib.get_variable_name(d))) if data is not None else None
        cls = _cls(obj) if obj is not None else ""
        if obj is not None and cls and "Actor" != cls and not cls.endswith("_C"):
            out["components"].append({"name": str(name or _safe(obj.get_name, "")).replace("_GEN_VARIABLE", ""),
                                      "class": cls})
    for v in (_prop(bp, "new_variables", []) or [])[:50]:
        vtype = _prop(v, "var_type")
        out["variables"].append({"name": str(_prop(v, "var_name", "") or ""),
                                 "type": str(_prop(vtype, "pin_category", "") or "")})
    return out


def _base_color(mat) -> dict | None:
    lib = getattr(unreal, "MaterialEditingLibrary", None)
    prop = getattr(getattr(unreal, "MaterialProperty", None), "MP_BASE_COLOR", None)
    node = _safe(lambda: lib.get_material_property_input_node(mat, prop)) if lib and prop is not None else None
    if node is None:
        return None
    cls = _cls(node)
    if cls == "MaterialExpressionConstant3Vector":
        return {"kind": "constant", "hex": _hex(_prop(node, "constant"))}
    if cls == "MaterialExpressionVectorParameter":
        return {"kind": "parameter", "name": str(_prop(node, "parameter_name", "") or ""),
                "hex": _hex(_prop(node, "default_value"))}
    if "Texture" in cls:
        return {"kind": "texture"}
    return {"kind": cls.replace("MaterialExpression", "").lower() or "other"}


def _material(kind: str, path: str) -> dict:
    m = _safe(lambda: unreal.EditorAssetLibrary.load_asset(path))
    out = {"path": path, "kind": "instance" if kind == "MaterialInstanceConstant" else "material"}
    lib = getattr(unreal, "MaterialEditingLibrary", None)
    if out["kind"] == "material":
        if (bc := _base_color(m)) is not None:
            out["base_color"] = bc
        return out
    out["parent"] = _path(_prop(m, "parent"))
    vectors, scalars = {}, {}
    for n in (_safe(lambda: lib.get_vector_parameter_names(m), []) or [])[:20]:
        vectors[str(n)] = _hex(_safe(lambda n=n: lib.get_material_instance_vector_parameter_value(m, n)))
    for n in (_safe(lambda: lib.get_scalar_parameter_names(m), []) or [])[:20]:
        scalars[str(n)] = _num(_safe(lambda n=n: lib.get_material_instance_scalar_parameter_value(m, n)))
    out["vectors"], out["scalars"] = vectors, scalars
    return out


# ---------------------------------------------------------------- Play in Editor
class _Play:
    """What Play in Editor did: started N times; the last session's player start, distance walked, and every component
    that turned or moved against the editor level (kept after Stop, so a check can pass once the learner stops)."""

    def __init__(self) -> None:
        self.active = False
        self.sessions = 0
        self.player_start = False
        self.walked = 0.0
        self.changes: dict[tuple[str, str], dict] = {}
        self._first: list[float] | None = None

    def tick(self, editor: dict[str, dict]) -> None:
        world = _game_world()
        if world is None:
            self.active = False
            return
        if not self.active:  # a new session
            self.active, self.sessions, self.walked, self.changes, self._first = True, self.sessions + 1, 0.0, {}, None
            self.player_start = any(a["class"] == "PlayerStart" for a in editor.values())
        pawn = _safe(lambda: unreal.GameplayStatics.get_player_pawn(world, 0))
        if pawn is not None:
            here = _vec(_safe(pawn.get_actor_location))
            if self._first is None:
                self._first = here
            self.walked = max(self.walked, _num(math.dist(self._first, here)))
        actors = _safe(lambda: unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor), []) or []
        for a in actors[:MAX_ACTORS]:
            base = editor.get(str(_safe(a.get_name, "") or ""))
            if base is None:
                continue
            was = {c["name"]: c for c in base.get("components", [])}
            comps = _safe(lambda a=a: a.get_components_by_class(unreal.SceneComponent), []) or []
            for c in comps[:MAX_COMPONENTS]:
                name = str(_safe(c.get_name, "") or "")
                old = was.get(name)
                if not old:
                    continue
                for key, what, limit in (("rotation", "turned", 5.0), ("location", "moved", 5.0)):
                    v = _prop(c, "relative_" + key)
                    if v is None or key not in old:
                        continue
                    now = _rot(v) if key == "rotation" else _vec(v)
                    if max(abs(x - y) for x, y in zip(now, old[key])) >= limit:
                        self.changes[(base["label"], name)] = {"actor": base["label"], "component": name, "what": what,
                                                               "from": old[key], "to": now}

    def doc(self) -> dict:
        return {"active": self.active, "sessions": self.sessions, "player_start": self.player_start,
                "walked": self.walked, "changes": list(self.changes.values())[:50]}


# ---------------------------------------------------------------- the whole document
_play = _Play()
_assets_at = 0.0
_assets_cache: tuple[list, list] = ([], [])
ASSETS_EVERY_S = 3.0  # Blueprints and materials load assets: read them less often than the level


def collect(now: float | None = None) -> dict:
    """The document POSTed to the engine (see the module doc). Call on the editor's thread."""
    global _assets_at, _assets_cache
    now = time.monotonic() if now is None else now
    world = _editor_world()
    level = _path(world)
    actors = [_actor(a) for a in _level_actors()[:MAX_ACTORS]]
    _play.tick({a["name"]: a for a in actors})
    if now - _assets_at >= ASSETS_EVERY_S or not _assets_at:
        _assets_at = now
        bps = [_blueprint(p, d) for _, p, d in _assets(("Blueprint",))]
        mats = [_material(k, p) for k, p, _ in _assets(("Material", "MaterialInstanceConstant"))]
        _assets_cache = (bps, mats)
    return {
        "format": FORMAT,
        "project": str(_safe(lambda: unreal.SystemLibrary.get_game_name(), "") or ""),
        "engine": str(_safe(lambda: unreal.SystemLibrary.get_engine_version(), "") or ""),
        "level": level or "",
        "dirty": _dirty(level),
        "maps": _maps(),
        "selected": _selected(),
        "actors": actors,
        "truncated": len(actors) >= MAX_ACTORS,
        "blueprints": _assets_cache[0],
        "materials": _assets_cache[1],
        "play": _play.doc(),
    }


# ---------------------------------------------------------------- sending
def _token() -> str | None:
    folder = os.environ.get("MIYAGI_ENGINE_TOKEN_DIR") or os.path.join(os.path.expanduser("~"), ".miyagi", "engine-tokens")
    try:
        with open(os.path.join(folder, f"{PORT}.json"), encoding="utf-8") as fh:
            tok = json.load(fh).get("token")
    except (OSError, ValueError, AttributeError):
        return None
    return tok if isinstance(tok, str) and tok else None


def request(doc: dict) -> urllib.request.Request:
    """The POST for one document (no Origin header: this is not a browser)."""
    headers = {"Content-Type": "application/json"}
    if tok := _token():
        headers["X-Miyagi-Token"] = tok
    body = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    return urllib.request.Request(f"http://127.0.0.1:{PORT}/unreal/state", data=body, headers=headers, method="POST")


class Sender:
    """Sends a document when it changed, or every HEARTBEAT_S, one request at a time, off the editor's thread."""

    def __init__(self, opener=None) -> None:
        self.opener = opener or (lambda req: urllib.request.urlopen(req, timeout=1.0).read())
        self.last_text = ""
        self.last_at = -1e9
        self.busy = False
        self.ok: bool | None = None

    def offer(self, doc: dict, now: float, wait: bool = False) -> bool:
        text = json.dumps(doc, sort_keys=True)
        if self.busy or (text == self.last_text and now - self.last_at < HEARTBEAT_S):
            return False
        self.last_text, self.last_at, self.busy = text, now, True
        t = threading.Thread(target=self._send, args=(request(doc),), daemon=True, name="miyagi-unreal")
        t.start()
        if wait:
            t.join()
        return True

    def _send(self, req) -> None:
        try:
            self.opener(req)
            self.ok = True
        except Exception:  # noqa: BLE001 - miyagi not running: try again later, quietly
            self.ok = False
        finally:
            self.busy = False


_sender = Sender()
_handle = None
_last = 0.0


def _tick(_delta: float) -> None:
    global _last
    now = time.monotonic()
    if now - _last < EVERY_S:
        return
    _last = now
    try:
        _sender.offer(collect(now), now)
    except Exception as exc:  # noqa: BLE001 - never break the editor's tick
        msg = f"miyagi: could not read the level ({type(exc).__name__})"
        _safe(lambda: unreal.log_warning(msg))


def start() -> bool:
    """Start reading the level on the editor's tick. True when started (or already running)."""
    global _handle
    if unreal is None:
        return False
    old = getattr(unreal, "_miyagi_tick", None)  # the script run again: one reader, never two
    if old is not None and old is not _handle:
        _safe(lambda: unreal.unregister_slate_post_tick_callback(old))
    if _handle is None:
        _handle = unreal.register_slate_post_tick_callback(_tick)
        _safe(lambda: setattr(unreal, "_miyagi_tick", _handle))
        _safe(lambda: unreal.log("miyagi: reading this level for your lesson (miyagi_unreal.stop() to stop)"))
    return True


def stop() -> None:
    global _handle
    if _handle is not None and unreal is not None:
        _safe(lambda: unreal.unregister_slate_post_tick_callback(_handle))
        _safe(lambda: setattr(unreal, "_miyagi_tick", None))
    _handle = None


if __name__ == "__main__" or (unreal is not None and os.environ.get("MIYAGI_UNREAL_NO_START") != "1"):
    start()

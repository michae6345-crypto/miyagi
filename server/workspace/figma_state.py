"""Figma: the layers of the page the learner has open in the Figma desktop app, sent by miyagi's own development plugin
(figma-plugin/, Dec 6, integrations). No REST API, no token, no OAuth: the plugin runs inside Figma on this Mac and
POSTs the current page to this engine on localhost. Before this, Figma lessons were graded from screen OCR only.

    handle_post(body, origin)  the logic of POST /figma/state (mounted in the app): validate, record, reply
    preflight(origin)          the logic of OPTIONS /figma/state (the CORS preflight, below)
    record(payload)            validate one document and keep it (the latest only, in memory). Never raises.
    state_text()               the latest document as the lines a check reads (below)
    refresh(path)              write state_text to <lesson>/figma-state.txt, at most once a second
                               (the evaluator calls it before a check reads that file; off unless enable())
    received_at                time.time() of the latest accepted document, None before the first

The text, one fact per line, every node named by its path from the top-level frame (layer names joined with "/"):

    figma: file "Landing page", page "Page 1"
    figma: selected Home/Button
    frame Home: 1440 x 1024 at (0, 0), fill #FFFFFF, auto layout vertical, gap 24, padding 32
    Home/Header: frame 1440 x 80 at (0, 0), fill #111111
    Home/Header/Title: text "Welcome" Inter Bold 32, 180 x 38 at (24, 21), fill #FFFFFF
    Home/Button: instance of Button/Primary 120 x 40 at (32, 136), corner radius 8
    Home/Logo: rectangle 40 x 40 at (0, 0), fill #FF5A5F, hidden

A top-level node reads "<type> <name>: ..."; a nested one "<path>: <type> ...". Size and position come right after
the type (position is relative to the parent, as Figma's own X/Y fields show it). Then, only when they apply: fill(s)
(solid "#RRGGBB", "#RRGGBB 50%" below full opacity, "image" / "gradient linear" for other paints), stroke(s) with
weight, corner radius ("8", or "8/8/0/0" per corner), opacity, auto layout (direction, gap, padding "32" or
"t r b l", alignment), sizing (width/height hug or fill), non-default constraints, and "hidden" last. Nothing
arrived yet reads "figma: not connected (run the miyagi plugin in Figma)"; a page cut at the plugin's node cap adds
"figma: truncated at N nodes". A layer name that itself holds "/" stays as is in the path.

What is sent, and only this (the plugin builds it, see figma_plugin/code.js): the open file's name, the current
page's name, and per layer its id, name, type, geometry, visibility, opacity, solid paint colours (other paints by
kind only, never image bytes), stroke weight, corner radius, auto-layout settings, constraints, a text layer's
characters (first 500) and font, an instance's main component name, and the ids of the selected layers. Never other
pages, comments, version history, the file key, or the learner's account.

HTTP, CORS and why the route needs both a POST and an OPTIONS answer:
  The plugin's UI is an iframe Figma loads from a data: URL / sandbox, so its fetch() carries `Origin: null`. A POST
  with `Content-Type: application/json` is not a CORS "simple request", so the browser first sends a preflight
  `OPTIONS /figma/state` and only sends the POST if the answer carries Access-Control-Allow-Origin (here "*", which
  matches "null" for a request without credentials), Access-Control-Allow-Methods including POST and
  Access-Control-Allow-Headers including Content-Type. The POST's answer must carry Access-Control-Allow-Origin too,
  or the plugin can't read it (it then shows "miyagi is not running" although the document arrived). Figma's desktop
  app is Chromium: Private Network Access may also ask the preflight for Access-Control-Allow-Private-Network: true,
  so that is sent as well. Figma itself only lets the iframe reach the hosts in the manifest's networkAccess
  (devAllowedDomains: http://localhost:8787 and http://127.0.0.1:8787).

  Accepted origins: "null" (the plugin iframe), none (curl, tests), and https://figma.com / https://*.figma.com.
  Anything else (a web page in the learner's browser) is refused with 403. "null" is also what any sandboxed iframe
  on any site sends, so a page could in principle overwrite the Figma document the checks read; it can't read
  anything back and can't reach any other route through this one. The worst it can do is make a Figma check pass or
  fail falsely until the plugin sends the real page again.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
import threading
import time
from pathlib import Path

log = logging.getLogger(__name__)

STATE_FILE = "figma-state.txt"
NOT_CONNECTED = "figma: not connected (run the miyagi plugin in Figma)"
EVERY_S = 1.0
MAX_BYTES = 5 * 1024 * 1024  # one POST body / one document as JSON
MAX_NODES = 5000  # the plugin stops at 2000; a hand-made body with more is refused
MAX_DEPTH = 64
MAX_NAME = 200
MAX_TEXT = 500
MAX_PAINTS = 8
MAX_SELECTED = 50

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
}

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}
_doc: dict | None = None
received_at: float | None = None


PLUGIN_SRC = Path(__file__).with_name("figma_plugin")  # shipped with the engine (server/ is in the app bundle)
PLUGIN_FILES = ("manifest.json", "code.js", "ui.html", "README.md")


def plugin_dir() -> Path:
    """Where the learner imports the plugin from in Figma: ~/.miyagi/figma-plugin (MIYAGI_DOT_DIR overrides ~/.miyagi).
    A fixed path, so the import survives app updates (the engine refreshes the files at every start)."""
    return Path(os.environ.get("MIYAGI_DOT_DIR") or Path.home() / ".miyagi").expanduser() / "figma-plugin"


def install_plugin() -> Path | None:
    """Copy the plugin's files to plugin_dir() when they differ. Its manifest path, or None when it can't."""
    try:
        dest = plugin_dir()
        dest.mkdir(parents=True, exist_ok=True)
        for name in PLUGIN_FILES:
            src = (PLUGIN_SRC / name).read_bytes()
            target = dest / name
            if not target.is_file() or target.read_bytes() != src:
                tmp = target.with_suffix(target.suffix + ".tmp")
                tmp.write_bytes(src)
                os.replace(tmp, target)
        return dest / "manifest.json"
    except OSError as exc:
        log.warning("figma: cannot install the plugin in %s: %s", plugin_dir(), exc.strerror)
        return None


def enable(on: bool = True) -> None:
    """The engine turns it on at start, and puts the plugin where Settings tells the learner to import it from."""
    global _on
    _on = bool(on)
    if _on:
        install_plugin()


def enabled() -> bool:
    return _on


def reset() -> None:
    """Off, no document, nothing written yet."""
    global _on, _doc, received_at
    _on = False
    with _lock:
        _last.clear()
        _doc = None
        received_at = None


def document() -> dict | None:
    """The latest accepted document (normalized), or None."""
    return _doc


# ---------------------------------------------------------------- validation
class _Bad(ValueError):
    pass


def _str(v, cap: int = MAX_NAME, default: str | None = None) -> str:
    if v is None and default is not None:
        return default
    if not isinstance(v, str):
        raise _Bad("not a string")
    return v[:cap]


def _num(v, default: float | None = None) -> float | None:
    if v is None:
        return default
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise _Bad("not a number")
    return float(v)


def _opt_num(v) -> float | None:
    """A number, or None for missing / Figma's "mixed" (the plugin sends null)."""
    return _num(v, None) if v is not None else None


_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
_TYPE = re.compile(r"^[A-Z][A-Z_]{0,39}$")


def _paints(v) -> list[dict]:
    if v is None:
        return []
    if not isinstance(v, list):
        raise _Bad("paints not a list")
    out = []
    for p in v[:MAX_PAINTS]:
        if not isinstance(p, dict):
            raise _Bad("paint not an object")
        kind = _str(p.get("type"), 40, "SOLID")
        if not _TYPE.match(kind):
            raise _Bad("paint type")
        hx = p.get("hex")
        if hx is not None and (not isinstance(hx, str) or not _HEX.match(hx)):
            raise _Bad("paint hex")
        op = _num(p.get("opacity"), 1.0)
        out.append({"type": kind, "hex": hx.upper() if hx else None, "opacity": min(max(op, 0.0), 1.0),
                    "visible": p.get("visible") is not False})
    return out


def _node(v, depth: int, count: list[int]) -> dict:
    if not isinstance(v, dict):
        raise _Bad("node not an object")
    if depth > MAX_DEPTH:
        raise _Bad("too deep")
    count[0] += 1
    if count[0] > MAX_NODES:
        raise _Bad("too many nodes")
    kind = _str(v.get("type"), 40)
    if not _TYPE.match(kind):
        raise _Bad("node type")
    n: dict = {
        "id": _str(v.get("id"), 80, ""),
        "name": _str(v.get("name"), MAX_NAME, ""),
        "type": kind,
        "x": _num(v.get("x"), 0.0), "y": _num(v.get("y"), 0.0),
        "width": _num(v.get("width"), 0.0), "height": _num(v.get("height"), 0.0),
        "visible": v.get("visible") is not False,
        "opacity": _num(v.get("opacity"), 1.0),
        "fills": _paints(v.get("fills")),
        "strokes": _paints(v.get("strokes")),
        "strokeWeight": _opt_num(v.get("strokeWeight")),
    }
    cr = v.get("cornerRadius")
    if isinstance(cr, list):
        if len(cr) != 4:
            raise _Bad("corner radii")
        n["cornerRadius"] = [_num(c, 0.0) for c in cr]
    else:
        n["cornerRadius"] = _opt_num(cr)
    lay = v.get("layout")
    if lay is not None:
        if not isinstance(lay, dict):
            raise _Bad("layout")
        pad = lay.get("padding") or [0, 0, 0, 0]
        if not isinstance(pad, list) or len(pad) != 4:
            raise _Bad("padding")
        n["layout"] = {
            "mode": _str(lay.get("mode"), 20, "NONE").upper(),
            "gap": _opt_num(lay.get("gap")),
            "padding": [_num(p, 0.0) for p in pad],
            "primaryAlign": _str(lay.get("primaryAlign"), 20, ""),
            "counterAlign": _str(lay.get("counterAlign"), 20, ""),
            "wrap": lay.get("wrap") is True,
        }
    for key in ("constraints", "sizing"):
        c = v.get(key)
        if c is not None:
            if not isinstance(c, dict):
                raise _Bad(key)
            n[key] = {"h": _str(c.get("h"), 20, ""), "v": _str(c.get("v"), 20, "")}
    t = v.get("text")
    if t is not None:
        if not isinstance(t, dict):
            raise _Bad("text")
        n["text"] = {"characters": _str(t.get("characters"), MAX_TEXT, ""),
                     "family": _str(t.get("family"), 100, "") if t.get("family") is not None else None,
                     "style": _str(t.get("style"), 100, "") if t.get("style") is not None else None,
                     "size": _opt_num(t.get("size"))}
    if v.get("component") is not None:
        n["component"] = _str(v.get("component"), MAX_NAME)
        n["componentId"] = _str(v.get("componentId"), 80, "")
    kids = v.get("children")
    if kids is None:
        kids = []
    if not isinstance(kids, list):
        raise _Bad("children not a list")
    n["children"] = [_node(k, depth + 1, count) for k in kids]
    return n


def _normalize(payload) -> dict:
    if not isinstance(payload, dict):
        raise _Bad("not an object")
    nodes = payload.get("nodes")
    if not isinstance(nodes, list):
        raise _Bad("nodes not a list")
    count = [0]
    sel = payload.get("selection") or []
    if not isinstance(sel, list):
        raise _Bad("selection")
    return {
        "file": _str(payload.get("file"), MAX_NAME, ""),
        "page": _str(payload.get("page"), MAX_NAME, ""),
        "truncated": payload.get("truncated") is True,
        "nodes": [_node(n, 1, count) for n in nodes],
        "selection": [_str(s, 80) for s in sel[:MAX_SELECTED]],
        "count": count[0],
    }


def record(payload: dict) -> bool:
    """Validate one document from the plugin and keep it as the latest. False (the previous one kept) when it is not a
    dict of the plugin's shape, is over MAX_BYTES as JSON, holds more than MAX_NODES nodes or nests deeper than
    MAX_DEPTH, or a field has the wrong type. Never raises."""
    global _doc, received_at
    try:
        if len(json.dumps(payload, separators=(",", ":"))) > MAX_BYTES:
            return False
        doc = _normalize(payload)
    except (_Bad, TypeError, ValueError, RecursionError):
        return False
    except Exception:  # noqa: BLE001  never raises
        log.exception("figma document refused")
        return False
    with _lock:
        _doc = doc
        received_at = time.time()
    return True


# ---------------------------------------------------------------- the text a check reads
def _n(v: float) -> str:
    if v == int(v):
        return str(int(v))
    return f"{round(v, 2):g}"


def _pct(v: float) -> str:
    return f"{_n(round(v * 100, 1))}%"


def _paint_text(paints: list[dict]) -> list[str]:
    out = []
    for p in paints:
        if not p["visible"]:
            continue
        if p["type"] == "SOLID" and p["hex"]:
            out.append(p["hex"] + ("" if p["opacity"] >= 1 else " " + _pct(p["opacity"])))
        else:
            out.append(p["type"].lower().replace("_", " "))
    return out


_KIND = {"BOOLEAN_OPERATION": "boolean", "COMPONENT_SET": "component set", "REGULAR_POLYGON": "polygon"}
_H = {"MIN": "left", "MAX": "right", "CENTER": "center", "STRETCH": "left and right", "SCALE": "scale"}
_V = {"MIN": "top", "MAX": "bottom", "CENTER": "center", "STRETCH": "top and bottom", "SCALE": "scale"}
_ALIGN = {"MIN": "start", "MAX": "end", "CENTER": "center", "SPACE_BETWEEN": "space between", "BASELINE": "baseline"}


def _kind(t: str) -> str:
    return _KIND.get(t, t.lower().replace("_", " "))


def _quote(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("\r", "").replace("\n", "\\n") + '"'


def _facts(n: dict) -> list[str]:
    """Everything after "<type> <size> at (x, y)", in a fixed order."""
    bits = []
    fills = _paint_text(n["fills"])
    if fills:
        bits.append("fill " + ", ".join(fills) if len(fills) == 1 else "fills " + ", ".join(fills))
    strokes = _paint_text(n["strokes"])
    if strokes:
        w = f" weight {_n(n['strokeWeight'])}" if n.get("strokeWeight") else ""
        bits.append(("stroke " if len(strokes) == 1 else "strokes ") + ", ".join(strokes) + w)
    cr = n.get("cornerRadius")
    if isinstance(cr, list):
        if any(cr):
            bits.append("corner radius " + ("/".join(_n(c) for c in cr) if len(set(cr)) > 1 else _n(cr[0])))
    elif cr:
        bits.append(f"corner radius {_n(cr)}")
    if n["opacity"] < 1:
        bits.append(f"opacity {_pct(n['opacity'])}")
    lay = n.get("layout")
    if lay and lay["mode"] not in ("", "NONE"):
        bits.append(f"auto layout {lay['mode'].lower()}")
        if lay["primaryAlign"] == "SPACE_BETWEEN":
            bits.append("gap auto")
        elif lay["gap"] is not None:
            bits.append(f"gap {_n(lay['gap'])}")
        pad = lay["padding"]
        if any(pad):
            bits.append("padding " + (_n(pad[0]) if len(set(pad)) == 1 else " ".join(_n(p) for p in pad)))
        if lay["primaryAlign"] not in ("", "MIN", "SPACE_BETWEEN"):
            bits.append(f"align main {_ALIGN.get(lay['primaryAlign'], lay['primaryAlign'].lower())}")
        if lay["counterAlign"] not in ("", "MIN"):
            bits.append(f"align cross {_ALIGN.get(lay['counterAlign'], lay['counterAlign'].lower())}")
        if lay["wrap"]:
            bits.append("wrap")
    sz = n.get("sizing")
    if sz:
        for axis, key in (("width", "h"), ("height", "v")):
            if sz[key] in ("HUG", "FILL"):
                bits.append(f"{axis} {sz[key].lower()}")
    c = n.get("constraints")
    if c and (c["h"], c["v"]) not in (("MIN", "MIN"), ("", "")):
        bits.append(f"constraints {_H.get(c['h'], c['h'].lower())}, {_V.get(c['v'], c['v'].lower())}")
    if not n["visible"]:
        bits.append("hidden")
    return bits


def _head(n: dict) -> tuple[str, str]:
    """(kind, rest): "frame", "1440 x 80 at (0, 0)" / "text", '"Hi" Inter Bold 32, 40 x 20 at (0, 0)' /
    "instance", "of Button/Primary 120 x 40 at (0, 0)"."""
    size = f"{_n(n['width'])} x {_n(n['height'])} at ({_n(n['x'])}, {_n(n['y'])})"
    t = n.get("text")
    if n["type"] == "TEXT" and t is not None:
        font = " ".join(p for p in (t["family"], t["style"]) if p) or "mixed fonts"
        fs = _n(t["size"]) if t["size"] is not None else "mixed size"
        return "text", f"{_quote(t['characters'])} {font} {fs}, {size}"
    if n["type"] == "INSTANCE" and n.get("component"):
        return "instance", f"of {n['component']} {size}"
    return _kind(n["type"]), size


def _lines(n: dict, path: str, top: bool, out: list[str], ids: dict[str, str]) -> None:
    ids[n["id"]] = path
    kind, rest = _head(n)
    rest = ", ".join([rest, *_facts(n)])
    out.append(f"{kind} {n['name']}: {rest}" if top else f"{path}: {kind} {rest}")
    for k in n["children"]:
        _lines(k, f"{path}/{k['name']}", False, out, ids)


def state_text(doc: dict | None = None) -> str:
    """The latest document (or `doc`, a normalized one) as the lines in the module doc."""
    doc = _doc if doc is None else doc
    if doc is None:
        return NOT_CONNECTED + "\n"
    lines = [f"figma: file {_quote(doc['file'])}, page {_quote(doc['page'])}"]
    body: list[str] = []
    ids: dict[str, str] = {}
    for n in doc["nodes"]:
        _lines(n, n["name"], True, body, ids)
    sel = [ids[i] for i in doc.get("selection") or [] if i in ids]
    lines += [f"figma: selected {p}" for p in sel]
    if doc.get("truncated"):
        lines.append(f"figma: truncated at {doc.get('count', 0)} nodes")
    return "\n".join(lines + body) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike) -> bool:
    """Bring <lesson>/figma-state.txt up to date (at most once a second per file). False when off or not written."""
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
        log.exception("figma state refresh failed")
        return False


# ---------------------------------------------------------------- the HTTP route's logic
_FIGMA_ORIGIN = re.compile(r"^https://([a-z0-9-]+\.)*figma\.com$")


def origin_ok(origin: str | None) -> bool:
    """None / "" (no browser), "null" (the plugin's iframe), https://figma.com and its subdomains."""
    if origin is None or not origin.strip():
        return True
    o = origin.strip().lower().rstrip("/")
    return o == "null" or bool(_FIGMA_ORIGIN.match(o))


def _reply(status: int, body: dict) -> tuple[int, dict]:
    return status, {**body, "headers": dict(CORS_HEADERS)}


def preflight(origin: str | None) -> tuple[int, dict]:
    """OPTIONS /figma/state: 204 with the CORS headers for an accepted origin, else 403 (no CORS headers needed:
    the browser then never sends the POST)."""
    if not origin_ok(origin):
        return 403, {"ok": False, "error": "origin not allowed", "headers": {}}
    return _reply(204, {"ok": True})


def handle_post(body: bytes, origin: str | None) -> tuple[int, dict]:
    """POST /figma/state. Returns (status, reply). Pop reply["headers"] and send it as the response headers; the rest
    is the JSON body.
      403 {ok: false, error: "origin not allowed"}   an Origin other than null / none / *.figma.com (no CORS headers)
      413 {ok: false, error: "too large"}            body over MAX_BYTES
      400 {ok: false, error: "not JSON"}             not UTF-8 JSON, or not a JSON object
      422 {ok: false, error: "not a figma document"} record() refused it (shape, types, node cap)
      200 {ok: true, nodes: N}                       recorded"""
    if not origin_ok(origin):
        return 403, {"ok": False, "error": "origin not allowed", "headers": {}}
    if body is None or len(body) > MAX_BYTES:
        return _reply(413, {"ok": False, "error": "too large"})
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        return _reply(400, {"ok": False, "error": "not JSON"})
    if not isinstance(payload, dict):
        return _reply(400, {"ok": False, "error": "not JSON"})
    if not record(payload):
        return _reply(422, {"ok": False, "error": "not a figma document"})
    return _reply(200, {"ok": True, "nodes": (_doc or {}).get("count", 0)})

"""Onshape: the learner's most recently modified Onshape document (tabs, Part Studio features, parts, mass properties,
variables, assembly instances and mates), read through Onshape's REST API with the learner's own API keys (Dec 6,
integrations). Onshape runs in the browser, so there is no file on this Mac to read: before this, Onshape lessons were
graded from the screen only.

    snapshot(client=None)  {connected, error, document, tabs, studios, assemblies} from cad.onshape.com, at most every
                           3 s (cached in between; the deep read is reused while the document's modifiedAt is unchanged)
    state_text(snap)       the snapshot as the lines a check reads (below)
    refresh(path)          write state_text to <lesson>/onshape-state.txt, at most once a second (the evaluator calls it
                           before a check reads that file; off unless enable()). Never raises.
    status(client=None)    {"connected": bool, "error": str | None, "document": str | None} for Settings

The keys: connections.get("onshape") -> {"access_key", "secret_key"}, created by the learner at
dev-portal.onshape.com/keys (read-only scope is enough) and pasted into miyagi's Settings. They go only to
https://cad.onshape.com, as HTTP Basic auth (Onshape accepts API keys that way), never into a log line or a file.

The API calls (Onshape REST API v6, all GET, no redirects followed, 10 s timeout):

    /documents?sortColumn=modifiedAt&sortOrder=desc&limit=5     the newest document (the one being worked on)
    /documents/d/{did}/w/{wid}/elements                         its tabs
    per Part Studio (first 3):
      /partstudios/d/{did}/w/{wid}/e/{eid}/features             the feature list (+ featureStates: ok / error)
      /parts/d/{did}/w/{wid}/e/{eid}                            parts: name, colour, material
      /partstudios/d/{did}/w/{wid}/e/{eid}/massproperties       best effort: volume, mass when a material is set
      /variables/d/{did}/w/{wid}/e/{eid}/variables              best effort (variables also come from #var features)
    per Assembly (first 2):
      /assemblies/d/{did}/w/{wid}/e/{eid}?includeMateFeatures=true   instances, mates, fixed occurrences

The JSON shapes handled here are modelled on Onshape's API documentation (the "message" wrapped BTMFeature-134 form,
and the flat "btType" form); there is no live test (it would need an Onshape account and keys).

The text, one fact per line:

    onshape: connected
    document "Phone stand" (modified 2026-12-06 10:31)
    tab "Part Studio 1": part studio
    tab "Assembly 1": assembly
    "Part Studio 1" feature 1: sketch "Sketch 1" (newSketch), 4 lines, 1 circle, 6 constraints
    "Part Studio 1" feature 2: extrude "Extrude 1", new, depth 25 mm
    "Part Studio 1" feature 3: fillet "Fillet 1", radius 2 mm, suppressed
    "Part Studio 1" feature 4: extrude "Extrude 2", remove, through all, error
    "Part Studio 1" part "Base" color #A0A0A0, material ABS
    "Part Studio 1" volume 12500 mm^3
    "Part Studio 1" mass 13.1 g
    "Part Studio 1" part "Base" volume 12500 mm^3
    variable #width = 40 mm
    "Assembly 1" instance "Base <1>": part, fixed
    "Assembly 1" instance "Lid <1>": sub-assembly
    "Assembly 1" mate "Fastened 1": fastened

A feature reads "<kind> "<name>"", then "(featureType)" when Onshape's own type name differs from the kind, then its key
parameters as typed (an expression like "#width" adds its value: "depth #width (= 40 mm)"), then ", suppressed" and
", error" / ", warning" when the feature fails to regenerate. Without keys: "onshape: not connected (add your API keys
in miyagi's Settings)". A refused call: "onshape: error the API keys were refused" (also "Onshape is rate limiting",
"cannot reach Onshape", "Onshape answered HTTP 500"). No document: "onshape: no documents yet".

What is read, and only this: the newest document's name and modified time, its tab names and kinds, feature names /
types / key parameters / sketch entity counts, part names / colours / materials, volume and mass, variables, assembly
instance and mate names and types. Never other documents, geometry, comments, sharing, or the learner's account.
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path

import httpx

from server.workspace import connections

log = logging.getLogger(__name__)

STATE_FILE = "onshape-state.txt"
HOST = "cad.onshape.com"
BASE = f"https://{HOST}/api/v6"
EVERY_S = 1.0  # refresh: at most once a second per file
FETCH_EVERY_S = 15.0  # the API: at most every 15 s (Onshape plans cap API calls per year; checks lag at most 15 s)
TIMEOUT_S = 10.0
ACCEPT = "application/json;charset=UTF-8; qs=0.09"
MAX_STUDIOS = 3
MAX_ASSEMBLIES = 2
MAX_ITEMS = 200

NOT_CONNECTED = "onshape: not connected (add your API keys in miyagi's Settings)"

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}
_cache: dict[str, object] = {}  # "at", "who", "snap" (the last snapshot); "deep_key", "deep" (the deep read)


def enable(on: bool = True) -> None:
    global _on
    _on = bool(on)


def enabled() -> bool:
    return _on


def reset() -> None:
    global _on
    _on = False
    with _lock:
        _last.clear()
        _cache.clear()


# ---------------------------------------------------------------- the API
class _Stop(Exception):
    """A failure that ends the whole read (keys refused, rate limited, unreachable, wrong host)."""


def _keys() -> tuple[str, str] | None:
    c = connections.get("onshape") or {}
    a, s = c.get("access_key"), c.get("secret_key")
    if isinstance(a, str) and isinstance(s, str) and a.strip() and s.strip():
        return a.strip(), s.strip()
    return None


def _make_client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT_S, follow_redirects=False)


def _get(client: httpx.Client, auth: httpx.BasicAuth, path: str, required: bool = False) -> object | None:
    """GET BASE+path. JSON on 200; None on another status (best effort), unless ``required``. Raises _Stop on what
    ends the read. Never follows a redirect; never sends the keys to a host other than cad.onshape.com."""
    url = httpx.URL(BASE + path)
    if url.scheme != "https" or url.host != HOST:
        raise _Stop("refused a host other than cad.onshape.com")
    try:
        r = client.get(url, auth=auth, headers={"Accept": ACCEPT}, follow_redirects=False, timeout=TIMEOUT_S)
    except httpx.HTTPError as exc:
        raise _Stop("cannot reach Onshape") from exc
    if r.status_code in (401, 403):
        raise _Stop("the API keys were refused")
    if r.status_code == 429:
        raise _Stop("Onshape is rate limiting (try again in a minute)")
    if r.status_code != 200:
        if required:
            raise _Stop(f"Onshape answered HTTP {r.status_code}")
        return None
    try:
        return r.json()
    except ValueError:
        if required:
            raise _Stop("Onshape answered something that is not JSON") from None
        return None


# ---------------------------------------------------------------- JSON shapes
def _msg(o: object) -> dict:
    """The fields of an Onshape BT object: {"typeName": ..., "message": {...}} or the flat {"btType": ..., ...}."""
    if isinstance(o, dict):
        m = o.get("message")
        return m if isinstance(m, dict) else o
    return {}


def _tn(o: object) -> str:
    if not isinstance(o, dict):
        return ""
    t = o.get("typeName") or o.get("btType") or ""
    return re.sub(r"-\d+$", "", str(t))


def _num(x: float) -> str:
    r = round(float(x), 2)
    return str(int(r)) if r == int(r) else f"{r:.2f}".rstrip("0").rstrip(".")


def _quote(s: object) -> str:
    return '"' + str(s or "").replace("\n", " ").strip() + '"'


_KINDS = {
    "newSketch": "sketch", "extrude": "extrude", "revolve": "revolve", "sweep": "sweep", "loft": "loft",
    "fillet": "fillet", "chamfer": "chamfer", "shell": "shell", "hole": "hole", "draft": "draft", "rib": "rib",
    "thicken": "thicken", "mirror": "mirror", "linearPattern": "linear pattern", "circularPattern": "circular pattern",
    "curvePattern": "curve pattern", "booleanBodies": "boolean", "splitPart": "split", "cPlane": "plane",
    "assignVariable": "variable", "deleteBodies": "delete part", "transform": "transform", "moveFace": "move face",
    "deleteFace": "delete face", "offsetSurface": "offset surface", "importDerived": "derived", "helix": "helix",
    "mateConnector": "mate connector",
}
# enum parameters worth a word, and their default (not shown)
_ENUMS = {"operationType": None, "endBound": "BLIND", "revolveType": "ONE_DIRECTION", "bodyType": "SOLID",
          "style": None, "holeStyle": None, "patternType": "PART"}
# quantity parameters, in the order they're written, and the word for each
_QUANTITIES = (("depth", "depth"), ("radius", "radius"), ("width", "width"), ("thickness", "thickness"),
               ("thickness1", "thickness"), ("angle", "angle"), ("distance", "distance"),
               ("instanceCount", "count"), ("holeDiameter", "diameter"), ("holeDepth", "depth"),
               ("draftAngle", "angle"), ("offsetDistance", "offset"))
_LITERAL = re.compile(r"^\s*-?[\d.]+\s*[A-Za-z°]*\s*$")


def _evaluated(m: dict) -> str:
    """'= 40 mm' for a quantity whose expression is not a plain number (a #variable, arithmetic), when known."""
    v, units = m.get("value"), str(m.get("units") or "").lower()
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        return ""
    if units in ("meter", "m"):
        return f"{_num(v * 1000)} mm"
    if units in ("radian", "rad"):
        return f"{_num(v * 180 / 3.141592653589793)} deg"
    if units in ("degree", "deg"):
        return f"{_num(v)} deg"
    if units in ("millimeter", "mm"):
        return f"{_num(v)} mm"
    if not units:
        return _num(v)
    return ""


def _params(feat: dict) -> tuple[dict[str, dict], list[str]]:
    by_id: dict[str, dict] = {}
    for p in feat.get("parameters") or []:
        m = _msg(p)
        if m.get("parameterId"):
            by_id[str(m["parameterId"])] = {**m, "_type": _tn(p)}
    bits: list[str] = []
    for pid, default in _ENUMS.items():
        m = by_id.get(pid)
        if m and isinstance(m.get("value"), str) and m["value"] and m["value"] != default:
            bits.append(m["value"].lower().replace("_", " "))
    for pid, word in _QUANTITIES:
        m = by_id.get(pid)
        if not m:
            continue
        expr = m.get("expression")
        if isinstance(expr, str) and expr.strip():
            expr = expr.strip()
            ev = "" if _LITERAL.match(expr) else _evaluated(m)
            bits.append(f"{word} {expr}" + (f" (= {ev})" if ev else ""))
        elif isinstance(m.get("value"), (int, float)) and not isinstance(m.get("value"), bool):
            bits.append(f"{word} {_num(m['value'])}")
    return by_id, bits


def _sketch_counts(feat: dict) -> list[str]:
    kinds: dict[str, int] = {}
    construction = 0
    for e in feat.get("entities") or []:
        m, t = _msg(e), _tn(e)
        if m.get("isConstruction"):
            construction += 1
            continue
        g = _tn(m.get("geometry"))
        if "Point" in t:
            k = "point"
        elif "Line" in g:
            k = "line"
        elif "Circle" in g:
            k = "arc" if "Segment" in t else "circle"
        elif "Ellipse" in g:
            k = "elliptical arc" if "Segment" in t else "ellipse"
        elif "Spline" in g or "Interpolated" in g or "Spline" in t:
            k = "spline"
        else:
            k = "entity"
        kinds[k] = kinds.get(k, 0) + 1
    out = [f"{n} {k}" + ("s" if n != 1 else "") for k, n in kinds.items()]
    if construction:
        out.append(f"{construction} construction")
    n = len(feat.get("constraints") or [])
    if n:
        out.append(f"{n} constraint" + ("s" if n != 1 else ""))
    return out


def _features(data: object) -> tuple[list[dict], list[dict]]:
    """(features, variables from #variable features) out of a /features answer."""
    if not isinstance(data, dict):
        return [], []
    states = data.get("featureStates") if isinstance(data.get("featureStates"), dict) else {}
    feats, variables = [], []
    for f in (data.get("features") or [])[:MAX_ITEMS]:
        m = _msg(f)
        ftype = str(m.get("featureType") or "")
        if not ftype and "Sketch" in _tn(f):
            ftype = "newSketch"
        by_id, bits = _params(m)
        if ftype == "newSketch":
            bits = _sketch_counts(m)
        st = _msg(states.get(str(m.get("featureId") or ""))) if states else {}
        status = str(st.get("featureStatus") or "").upper()
        feats.append({"type": ftype, "name": str(m.get("name") or ""), "suppressed": bool(m.get("suppressed")),
                      "bits": bits, "status": status})
        if ftype == "assignVariable":
            name = by_id.get("name", {}).get("value")
            val = next((p.get("expression") for k, p in by_id.items()
                        if k != "name" and isinstance(p.get("expression"), str)), None)
            if isinstance(name, str) and name and val:
                variables.append({"name": name, "expression": str(val).strip()})
    return feats, variables


def _hex(app: object) -> str:
    c = app.get("color") if isinstance(app, dict) else None
    if not isinstance(c, dict):
        return ""
    try:
        return "#{:02X}{:02X}{:02X}".format(*(max(0, min(255, int(c.get(k, 0)))) for k in ("red", "green", "blue")))
    except (TypeError, ValueError):
        return ""


def _parts(data: object) -> list[dict]:
    out = []
    for p in (data if isinstance(data, list) else [])[:MAX_ITEMS]:
        if not isinstance(p, dict):
            continue
        mat = p.get("material") if isinstance(p.get("material"), dict) else {}
        out.append({"name": str(p.get("name") or ""), "id": str(p.get("partId") or ""),
                    "color": _hex(p.get("appearance")),
                    "material": str(mat.get("displayName") or mat.get("id") or ""),
                    "hidden": bool(p.get("isHidden"))})
    return out


def _first(v: object) -> float | None:
    if isinstance(v, list) and v:
        v = v[0]
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _mass(data: object) -> dict:
    """{"volume": mm^3, "mass": g, "parts": {partId: mm^3}} from a /massproperties answer (m^3 and kg)."""
    bodies = data.get("bodies") if isinstance(data, dict) else None
    if not isinstance(bodies, dict):
        return {}
    out: dict = {"parts": {}}
    for key, b in bodies.items():
        if not isinstance(b, dict):
            continue
        vol = _first(b.get("volume"))
        if key == "-all-":
            if vol is not None:
                out["volume"] = vol * 1e9
            m = _first(b.get("mass"))
            if m is not None and b.get("hasMass", True) and m > 0:
                out["mass"] = m * 1000
        elif vol is not None:
            out["parts"][str(key)] = vol * 1e9
    return out


def _variables(data: object) -> list[dict]:
    """The /variables answer: [{"variables": [{"name", "expression", ...}]}] (or a bare list of variables)."""
    rows = data if isinstance(data, list) else [data] if isinstance(data, dict) else []
    out = []
    for r in rows:
        vs = r.get("variables") if isinstance(r, dict) and "variables" in r else [r]
        for v in vs or []:
            if isinstance(v, dict) and v.get("name") and (v.get("expression") or v.get("value")):
                out.append({"name": str(v["name"]), "expression": str(v.get("expression") or v.get("value")).strip()})
    return out


def _assembly(data: object) -> dict:
    root = data.get("rootAssembly") if isinstance(data, dict) else None
    if not isinstance(root, dict):
        return {"instances": [], "mates": []}
    fixed = {tuple(o.get("path") or ()) for o in root.get("occurrences") or []
             if isinstance(o, dict) and o.get("fixed")}
    inst = [{"name": str(i.get("name") or ""),
             "kind": "sub-assembly" if str(i.get("type") or "").lower() == "assembly" else "part",
             "suppressed": bool(i.get("suppressed")), "fixed": (str(i.get("id")),) in fixed}
            for i in (root.get("instances") or [])[:MAX_ITEMS] if isinstance(i, dict)]
    mates = []
    for f in (root.get("features") or [])[:MAX_ITEMS]:
        if not isinstance(f, dict) or str(f.get("featureType") or "") != "mate":
            continue
        fd = f.get("featureData") if isinstance(f.get("featureData"), dict) else {}
        mates.append({"name": str(fd.get("name") or ""), "type": str(fd.get("mateType") or "").lower().replace("_", " "),
                      "suppressed": bool(f.get("suppressed"))})
    return {"instances": inst, "mates": mates}


_ELEMENT_KINDS = {"PARTSTUDIO": "part studio", "ASSEMBLY": "assembly", "BLOB": "file", "FEATURESTUDIO": "feature studio",
                  "VARIABLESTUDIO": "variable studio", "BILLOFMATERIALS": "bill of materials"}


def _kind(el: dict) -> str:
    t = str(el.get("elementType") or "").upper()
    if t == "APPLICATION":
        return "drawing" if "drawing" in str(el.get("dataType") or "").lower() else "application"
    return _ELEMENT_KINDS.get(t, t.lower().replace("_", " ") or "tab")


def _when(s: object) -> str:
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        return ""


# ---------------------------------------------------------------- the snapshot
def _read(client: httpx.Client, auth: httpx.BasicAuth) -> dict:
    docs = _get(client, auth, "/documents?sortColumn=modifiedAt&sortOrder=desc&limit=5", required=True)
    items = [d for d in (docs.get("items") if isinstance(docs, dict) else docs) or []
             if isinstance(d, dict) and not d.get("trash") and isinstance(d.get("defaultWorkspace"), dict)]
    if not items:
        return {"connected": True, "error": None, "document": None}
    d = items[0]
    did, wid = str(d.get("id") or ""), str(d["defaultWorkspace"].get("id") or "")
    if not re.fullmatch(r"[0-9a-fA-F]{24}", did) or not re.fullmatch(r"[0-9a-fA-F]{24}", wid):
        return {"connected": True, "error": "the newest document has no readable workspace", "document": None}
    doc = {"name": str(d.get("name") or ""), "modified": _when(d.get("modifiedAt"))}
    deep_key = (did, wid, str(d.get("modifiedAt") or ""))
    with _lock:
        if _cache.get("deep_key") == deep_key and isinstance(_cache.get("deep"), dict):
            return {"connected": True, "error": None, "document": doc, **_cache["deep"]}  # type: ignore[dict-item]
    base = f"/d/{did}/w/{wid}"
    els = _get(client, auth, f"/documents{base}/elements", required=True)
    els = [e for e in (els if isinstance(els, list) else []) if isinstance(e, dict)][:MAX_ITEMS]
    tabs = [{"name": str(e.get("name") or ""), "kind": _kind(e)} for e in els]
    studios, assemblies = [], []
    misses: list[str] = []  # a feature / part / assembly read that failed: don't keep this deep read

    def must(path: str) -> object | None:
        got = _get(client, auth, path)
        if got is None:
            misses.append(path)
        return got

    for e in [e for e in els if str(e.get("elementType")).upper() == "PARTSTUDIO"][:MAX_STUDIOS]:
        eid = str(e.get("id") or "")
        if not re.fullmatch(r"[0-9a-fA-F]{24}", eid):
            continue
        feats, fvars = _features(must(f"/partstudios{base}/e/{eid}/features"))
        vars_ = _variables(_get(client, auth, f"/variables{base}/e/{eid}/variables"))
        seen = {v["name"] for v in vars_}
        vars_ += [v for v in fvars if v["name"] not in seen]
        studios.append({"name": str(e.get("name") or ""), "features": feats,
                        "parts": _parts(must(f"/parts{base}/e/{eid}")),
                        "mass": _mass(_get(client, auth, f"/partstudios{base}/e/{eid}/massproperties")),
                        "variables": vars_})
    for e in [e for e in els if str(e.get("elementType")).upper() == "ASSEMBLY"][:MAX_ASSEMBLIES]:
        eid = str(e.get("id") or "")
        if not re.fullmatch(r"[0-9a-fA-F]{24}", eid):
            continue
        a = _assembly(must(f"/assemblies{base}/e/{eid}?includeMateFeatures=true"))
        assemblies.append({"name": str(e.get("name") or ""), **a})
    deep = {"tabs": tabs, "studios": studios, "assemblies": assemblies}
    if not misses:
        with _lock:
            _cache["deep_key"], _cache["deep"] = deep_key, deep
    return {"connected": True, "error": None, "document": doc, **deep}


def snapshot(client: httpx.Client | None = None) -> dict:
    """The learner's newest Onshape document (see the module doc), at most one API read every 3 s. Never raises."""
    keys = _keys()
    if keys is None:
        return {"connected": False, "error": None, "document": None}
    who = hashlib.sha256(keys[0].encode()).hexdigest()
    now = time.monotonic()
    with _lock:
        if _cache.get("who") == who and now - float(_cache.get("at", -1e9)) < FETCH_EVERY_S:  # type: ignore[arg-type]
            return _cache["snap"]  # type: ignore[return-value]
        _cache["at"], _cache["who"] = now, who
        if _cache.get("deep_who") != who:
            _cache.pop("deep_key", None)
            _cache.pop("deep", None)
            _cache["deep_who"] = who
    own = client is None
    try:
        c = client or _make_client()
        try:
            snap = _read(c, httpx.BasicAuth(*keys))
        finally:
            if own:
                c.close()
    except _Stop as exc:
        snap = {"connected": False, "error": str(exc), "document": None}
    except Exception as exc:  # noqa: BLE001  never the keys: only the exception's type
        log.warning("onshape read failed: %s", type(exc).__name__)
        snap = {"connected": False, "error": "could not read the document", "document": None}
    with _lock:
        _cache["snap"] = snap
    return snap


def status(client: httpx.Client | None = None) -> dict:
    s = snapshot(client)
    doc = s.get("document")
    return {"connected": bool(s.get("connected")), "error": s.get("error"),
            "document": doc.get("name") if isinstance(doc, dict) else None}


# ---------------------------------------------------------------- the text a check reads
def state_text(snap: dict | None) -> str:
    if not snap or (not snap.get("connected") and not snap.get("error")):
        return NOT_CONNECTED + "\n"
    if snap.get("error") and not snap.get("connected"):
        return f"onshape: error {snap['error']}\n"
    lines = ["onshape: connected"]
    if snap.get("error"):
        lines.append(f"onshape: error {snap['error']}")
    doc = snap.get("document")
    if not isinstance(doc, dict):
        if not snap.get("error"):
            lines.append("onshape: no documents yet")
        return "\n".join(lines) + "\n"
    lines.append(f"document {_quote(doc.get('name'))}" + (f" (modified {doc['modified']})" if doc.get("modified") else ""))
    lines += [f"tab {_quote(t['name'])}: {t['kind']}" for t in snap.get("tabs") or []]
    variables: dict[str, str] = {}
    for s in snap.get("studios") or []:
        q = _quote(s["name"])
        for i, f in enumerate(s.get("features") or [], 1):
            kind = _KINDS.get(f["type"], f["type"] or "feature")
            head = f"{q} feature {i}: {kind} {_quote(f['name'])}"
            if f["type"] and f["type"] != kind:
                head += f" ({f['type']})"
            bits = list(f.get("bits") or [])
            if f.get("suppressed"):
                bits.append("suppressed")
            if f.get("status") in ("ERROR", "WARNING"):
                bits.append(f["status"].lower())
            lines.append(", ".join([head, *bits]))
        for p in s.get("parts") or []:
            bits = [f"color {p['color']}"] if p.get("color") else []
            if p.get("material"):
                bits.append(f"material {p['material']}")
            if p.get("hidden"):
                bits.append("hidden")
            lines.append(f"{q} part {_quote(p['name'])}" + (" " + ", ".join(bits) if bits else ""))
        mass = s.get("mass") or {}
        if "volume" in mass:
            lines.append(f"{q} volume {_num(mass['volume'])} mm^3")
        if "mass" in mass:
            lines.append(f"{q} mass {_num(mass['mass'])} g")
        names = {p["id"]: p["name"] for p in s.get("parts") or []}
        for pid, vol in (mass.get("parts") or {}).items():
            if pid in names:
                lines.append(f"{q} part {_quote(names[pid])} volume {_num(vol)} mm^3")
        for v in s.get("variables") or []:
            variables.setdefault(v["name"], v["expression"])
    lines += [f"variable #{n} = {e}" for n, e in variables.items()]
    for a in snap.get("assemblies") or []:
        q = _quote(a["name"])
        for i in a.get("instances") or []:
            bits = [i["kind"]] + (["fixed"] if i.get("fixed") else []) + (["suppressed"] if i.get("suppressed") else [])
            lines.append(f"{q} instance {_quote(i['name'])}: " + ", ".join(bits))
        for m in a.get("mates") or []:
            lines.append(f"{q} mate {_quote(m['name'])}: {m['type'] or 'mate'}" + (", suppressed" if m.get("suppressed") else ""))
    return "\n".join(lines) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike, client: httpx.Client | None = None) -> bool:
    """Bring <lesson>/onshape-state.txt up to date (at most once a second per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        text = state_text(snapshot(client))
        p = Path(key)
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception as exc:  # noqa: BLE001  a check reads whatever is on disk
        log.warning("onshape state refresh failed: %s", type(exc).__name__)
        return False

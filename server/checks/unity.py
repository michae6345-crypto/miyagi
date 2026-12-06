"""Unity projects as the checks read them (Dec 6, integrations). Unity saves scenes (.unity), prefabs (.prefab) and
assets (.asset .mat .controller .anim ...) as text YAML when Asset Serialization is Force Text (the default), one
`--- !u!<classID> &<fileID>` document per object, so a lesson done in the Unity editor is graded on what the learner
saved: the hierarchy, each object's components, the script on an object and its fields. No add-on, nothing running.

A pattern could already search the raw file, but the raw file names a parent, a component and a script only by ids
(`m_Father: {fileID: 1534}`, `m_Script: {fileID: 11500000, guid: 6f2a..., type: 3}`). scene_view() writes the same
scene out once more, resolved (scripts and prefabs by their path under Assets/, from the project's .meta files):

    scene Main.unity
    gameobject Main Camera (path Main Camera)
    Main Camera: tag MainCamera
    Main Camera: Transform position (0, 1, -10) scale (1, 1, 1)
    Main Camera: rotation (0, 0, 0)
    Main Camera: component Camera
    Main Camera: Camera.field of view = 60
    gameobject Player (path Player)
    Player: Transform position (0, 1, 0) scale (1, 1, 1)
    Player: component Rigidbody
    Player: Rigidbody.m_Mass = 1
    Player: component PlayerController
    Player: script Assets/Scripts/PlayerController.cs
    Player: script field speed = 5
    Player: PlayerController.speed = 5
    gameobject Body (path Player/Body)
    Player/Body: Transform position (0, 0.5, 0) scale (1, 1, 1)
    prefab instance of Assets/Prefabs/Coin.prefab at (2, 0, 0)
    gameobject Coin (path Coin)
    Coin: prefab Assets/Prefabs/Coin.prefab

An object's lines start with its hierarchy path (its name when it is at the root), so `^Player: component Rigidbody$`
asks for the root Player and `Player/Body: ` for the child; `gameobject \\w+ \\(path Player/Body\\)` asks for the
nesting. Project settings read the same way: ProjectSettings/ProjectVersion.txt (`unity version: 2022.3.10f1`),
EditorBuildSettings.asset (`build scene: Assets/Scenes/Main.unity (enabled)`), ProjectSettings.asset
(`product name: Roll a Ball`, `company name: DefaultCompany`), TagManager.asset (`tag: Enemy`, `layer 6: Ground`).
A material reads as `material Red: _Color = (1, 0, 0, 1)`; any other asset as `asset <Class> <name>` and its fields.

read_view(path) is what the evaluator appends after the raw text (with_view): the raw file first, then
"# miyagi view", then the view. A binary-serialized asset (or anything not Unity YAML) has no view. Pure, stdlib only
(no YAML library: Unity's YAML is a small fixed subset), never raises.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

SCENE_EXTS = (".unity", ".prefab")
ASSET_EXTS = (".asset", ".mat", ".controller", ".anim", ".overridecontroller", ".physicmaterial",
              ".physicsmaterial2d", ".mask", ".playable", ".lighting", ".terrainlayer", ".mixer", ".guiskin",
              ".flare", ".rendertexture", ".cubemap", ".brush", ".fontsettings", ".signal", ".spriteatlas")
VERSION_FILE = "ProjectVersion.txt"
MAX_BYTES = 8 * 1024 * 1024  # a file over this has no view (the raw text is still scanned)
MAX_DOCS = 20000  # objects read from one file
MAX_DEPTH = 48  # YAML nesting
MAX_METAS = 5000  # .meta files read to resolve guids
MAX_VIEW_CHARS = 512 * 1024  # the view is cut here (the evaluator scans 1 MB, newest first)
MAX_FIELD_LINES = 80  # lines per component / script / asset object
MAX_VALUE_CHARS = 200
VIEW_MARK = "# miyagi view"

_DOC = re.compile(r"^--- !u!(\d+) &(-?\d+)(.*)$")
_KEY = re.compile(r"^((?:[^\s:'\"{}\[\]#-]|-(?! ))[^:]*?|'[^']*'|\"[^\"]*\"):(?:\s+(.*))?$")
_GUID = re.compile(r"^guid:\s*([0-9a-fA-F]{32})\s*$", re.M)
_BOILER = frozenset({"m_ObjectHideFlags", "m_CorrespondingSourceObject", "m_PrefabInstance", "m_PrefabAsset",
                     "m_GameObject", "m_EditorHideFlags", "m_Script", "m_Name", "m_EditorClassIdentifier",
                     "serializedVersion", "m_Enabled"})
_TRANSFORMS = ("Transform", "RectTransform")
_BUILTIN_GUIDS = ("0000000000000000e000000000000000", "0000000000000000f000000000000000",
                  "0000000000000000d000000000000000")
# Unity's built-in assets (guid 0000000000000000e/f000000000000000) by fileID: the meshes of GameObject > 3D Object.
BUILTIN_ASSETS = {"10202": "Cube", "10206": "Cylinder", "10207": "Sphere", "10208": "Capsule", "10209": "Plane",
                  "10210": "Quad", "10303": "Default-Material", "10304": "Default-Skybox", "10754": "Sprites-Default"}
# Scripts that live in packages (Library/PackageCache, never scanned): their fixed guids, as every Unity version has them.
PACKAGE_SCRIPTS = {
    "fe87c0e1cc204ed48ad3b37840f39efc": "Image",
    "4e29b1a8efbd4b44bb3f3716e73f07ff": "Button",
    "5f7201a12d95ffc409449d95f23cf332": "Text",
    "0cd44c1031e13a943bb63640046fad76": "CanvasScaler",
    "dc42784cf147c0c48a680349fa168899": "GraphicRaycaster",
    "76c392e42b5098c458856cdf6ecaaaa1": "EventSystem",
    "4f231c4fb786f3946a6b90b886c48677": "StandaloneInputModule",
    "f4688fdb7df04437aeb418b961361dc5": "TextMeshProUGUI",
    "9541d86e2fd84c1d9990edf0852d74ab": "TextMeshPro",
}


def is_unity(path: str | os.PathLike) -> bool:
    p = os.fspath(path)
    return p.lower().endswith(SCENE_EXTS + ASSET_EXTS) or os.path.basename(p) == VERSION_FILE


def looks_unity(text: str) -> bool:
    """Unity's text serialization: `%YAML 1.1` + `%TAG !u! tag:unity3d.com,2011:`, or bare `--- !u!` documents."""
    head = text[:512]
    return "tag:unity3d.com" in head or bool(re.search(r"^--- !u!\d+ &", head, re.M))


# --- the YAML subset Unity writes -------------------------------------------------------------------------------------

class Doc:
    __slots__ = ("class_id", "file_id", "stripped", "cls", "data")

    def __init__(self, class_id: int, file_id: str, stripped: bool, cls: str, data: dict):
        self.class_id, self.file_id, self.stripped, self.cls, self.data = class_id, file_id, stripped, cls, data

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return f"Doc({self.cls} &{self.file_id}{' stripped' if self.stripped else ''})"


def documents(text: str) -> list[Doc]:
    """Every `--- !u!N &ID` document in file order: its class name (the first key) and its fields as nested
    dicts / lists / strings. Numbers stay the text Unity wrote ("0.5", "-10")."""
    raw: list[tuple[int, str, bool, list[str]]] = []
    cur: list[str] | None = None
    for line in text.splitlines():
        if line.startswith("---"):
            m = _DOC.match(line)
            if m and len(raw) < MAX_DOCS:
                cur = []
                raw.append((int(m.group(1)), m.group(2), "stripped" in m.group(3), cur))
            else:
                cur = None
            continue
        if cur is not None and not line.startswith("%"):
            cur.append(line)
    out = []
    for cid, fid, stripped, lines in raw:
        cls, data = _parse_doc(lines)
        out.append(Doc(cid, fid, stripped, cls, data))
    return out


def parse_fields(text: str) -> dict:
    """A block of `key: value` lines (a ProjectVersion.txt, one document's body) as nested dicts / lists."""
    lines = _logical(text.splitlines())
    if not lines:
        return {}
    return _map(lines, 0, lines[0][0], 0)[0]


def _parse_doc(lines: list[str]) -> tuple[str, dict]:
    log = _logical(lines)
    if not log:
        return "", {}
    ind, first = log[0]
    m = _KEY.match(first)
    if not m or (m.group(2) or "").strip():
        return "", _map(log, 0, ind, 0)[0]
    cls = _unq(m.group(1))
    if len(log) < 2:
        return cls, {}
    return cls, _map(log, 1, log[1][0], 0)[0]


def _value_part(s: str) -> str:
    if s == "-" or s.startswith("- "):
        s = s[1:].strip()
        if s[:1] in ("{", "[", "'", '"'):
            return s
    m = _KEY.match(s)
    return (m.group(2) or "") if m else s


def _open(v: str) -> bool:
    """A value that goes on past its line: an unclosed quote or flow bracket."""
    v = v.strip()
    if not v:
        return False
    if v[0] == "'":
        return len(v) < 2 or not v.replace("''", "").endswith("'") or v.replace("''", "") == "'"
    if v[0] == '"':
        body = re.sub(r"\\.", "", v[1:])
        return '"' not in body
    if v[0] in "{[":
        bare = re.sub(r"'(?:[^']|'')*'|\"(?:[^\"\\]|\\.)*\"", "", v)
        return bare.count("{") > bare.count("}") or bare.count("[") > bare.count("]")
    return False


def _logical(lines: list[str]) -> list[tuple[int, str]]:
    """(indent, text) lines with a value's continuation lines joined to it (a long string Unity wrapped)."""
    out: list[tuple[int, str]] = []
    for raw in lines:
        s = raw.strip()
        if not s or s.startswith("#"):
            if out and _open(_value_part(out[-1][1])):
                out[-1] = (out[-1][0], out[-1][1] + "\n")
            continue
        ind = len(raw) - len(raw.lstrip(" "))
        if out:
            pind, ptext = out[-1]
            pv = _value_part(ptext)
            lim = pind + 2 if ptext.startswith("- ") else pind
            if _open(pv) or (pv.strip() and ind > lim):
                if ptext.endswith("\\"):
                    out[-1] = (pind, ptext[:-1] + s)
                elif ptext.endswith("\n"):
                    out[-1] = (pind, ptext + s)
                else:
                    out[-1] = (pind, ptext + " " + s)
                continue
        out.append((ind, s))
    return out


def _is_item(s: str) -> bool:
    return s == "-" or s.startswith("- ")


def _block(L: list[tuple[int, str]], i: int, ind: int, depth: int):
    if _is_item(L[i][1]):
        return _seq(L, i, ind, depth)
    return _map(L, i, ind, depth)


def _map(L: list[tuple[int, str]], i: int, ind: int, depth: int) -> tuple[dict, int]:
    d: dict = {}
    n = len(L)
    while i < n:
        li, s = L[i]
        if li < ind:
            break
        if li > ind or _is_item(s):
            i += 1  # a stray line (or nesting past MAX_DEPTH): skipped
            continue
        m = _KEY.match(s)
        i += 1
        if not m:
            continue
        k, v = _unq(m.group(1)), m.group(2)
        if v is not None and v.strip():
            d[k] = _scalar(v)
        elif i < n and L[i][0] > ind and depth < MAX_DEPTH:
            d[k], i = _block(L, i, L[i][0], depth + 1)
        elif i < n and L[i][0] == ind and _is_item(L[i][1]) and depth < MAX_DEPTH:
            d[k], i = _seq(L, i, ind, depth + 1)
        else:
            d[k] = ""
    return d, i


def _seq(L: list[tuple[int, str]], i: int, ind: int, depth: int) -> tuple[list, int]:
    out: list = []
    n = len(L)
    while i < n:
        li, s = L[i]
        if li < ind or (li == ind and not _is_item(s)):
            break
        if li > ind:
            i += 1
            continue
        rest = s[1:].strip()
        if not rest:
            i += 1
            if i < n and L[i][0] > ind and depth < MAX_DEPTH:
                v, i = _block(L, i, L[i][0], depth + 1)
                out.append(v)
            else:
                out.append("")
            continue
        if rest[0] not in "{['\"" and _KEY.match(rest) and depth < MAX_DEPTH:
            L[i] = (ind + 2, rest)  # `- key: v` opens a mapping whose keys sit at ind + 2
            v, i = _map(L, i, ind + 2, depth + 1)
            out.append(v)
            continue
        out.append(_scalar(rest))
        i += 1
    return out, i


def _unq(v: str) -> str:
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] == "'":
        return v[1:-1].replace("''", "'")
    if len(v) >= 2 and v[0] == v[-1] == '"':
        return _unescape(v[1:-1])
    return v


_ESC = {"n": "\n", "t": "\t", "r": "\r", "0": "\0", '"': '"', "\\": "\\", "/": "/", " ": " ", "a": "\a", "b": "\b"}


def _unescape(s: str) -> str:
    def rep(m: re.Match[str]) -> str:
        e = m.group(1)
        if e[0] in "xuU":
            try:
                return chr(int(e[1:], 16))
            except ValueError:
                return m.group(0)
        return _ESC.get(e, e)
    return re.sub(r"\\(x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)", rep, s, flags=re.S)


def _scalar(v: str):
    v = v.strip()
    if v[:1] in ("{", "["):
        try:
            val, j = _flow(v, 0, 0)
            if not v[j:].strip():
                return val
        except (IndexError, ValueError):
            pass
        return v
    return _unq(v)


def _ws(s: str, i: int) -> int:
    while i < len(s) and s[i] in " \t\n":
        i += 1
    return i


def _flow(s: str, i: int, depth: int):
    if depth > MAX_DEPTH:
        raise ValueError("too deep")
    i = _ws(s, i)
    c = s[i]
    if c == "{":
        d: dict = {}
        i = _ws(s, i + 1)
        while s[i] != "}":
            j = i
            if s[i] in "'\"":
                k, i = _quoted(s, i)
            else:
                while s[i] != ":" and s[i] not in ",}":
                    i += 1
                k = s[j:i].strip()
            i = _ws(s, i)
            if s[i] == ":":
                v, i = _flow(s, i + 1, depth + 1)
            else:
                v = ""
            d[k] = v
            i = _ws(s, i)
            if s[i] == ",":
                i = _ws(s, i + 1)
        return d, i + 1
    if c == "[":
        lst: list = []
        i = _ws(s, i + 1)
        while s[i] != "]":
            v, i = _flow(s, i, depth + 1)
            lst.append(v)
            i = _ws(s, i)
            if s[i] == ",":
                i = _ws(s, i + 1)
        return lst, i + 1
    if c in "'\"":
        return _quoted(s, i)
    j = i
    while i < len(s) and s[i] not in ",}]":
        i += 1
    return s[j:i].strip(), i


def _quoted(s: str, i: int) -> tuple[str, int]:
    q = s[i]
    j = i + 1
    while True:
        if s[j] == "\\" and q == '"':
            j += 2
            continue
        if s[j] == q:
            if q == "'" and j + 1 < len(s) and s[j + 1] == "'":
                j += 2
                continue
            break
        j += 1
    return _unq(s[i:j + 1]), j + 1


# --- resolving guids (.meta files) ------------------------------------------------------------------------------------

def project_root(path: str | os.PathLike) -> Path | None:
    """The nearest folder above `path` that holds both Assets/ and ProjectSettings/ (a Unity project)."""
    try:
        p = Path(os.path.abspath(os.fspath(path)))
    except (OSError, ValueError):
        return None
    for d in [p, *p.parents]:
        try:
            if (d / "Assets").is_dir() and (d / "ProjectSettings").is_dir():
                return d
        except OSError:
            continue
    return None


def resolve_guids(root: str | os.PathLike | None, wanted: set[str]) -> dict[str, str]:
    """{guid: "Assets/..."} for the wanted guids, read from the .meta files under Assets/ and Packages/ (at most
    MAX_METAS of them; the walk stops once every guid is found)."""
    out: dict[str, str] = {}
    want = {g.lower() for g in wanted if g and g.lower() not in _BUILTIN_GUIDS}
    if not root or not want:
        return out
    root = Path(root)
    seen = 0
    for top in ("Assets", "Packages"):
        base = root / top
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames.sort()
            for fn in sorted(filenames):
                if not fn.endswith(".meta"):
                    continue
                seen += 1
                if seen > MAX_METAS:
                    return out
                try:
                    with open(os.path.join(dirpath, fn), encoding="utf-8", errors="replace") as fh:
                        head = fh.read(4096)
                except OSError:
                    continue
                m = _GUID.search(head)
                if m and m.group(1).lower() in want:
                    rel = os.path.relpath(os.path.join(dirpath, fn[:-5]), root).replace(os.sep, "/")
                    out[m.group(1).lower()] = rel
                    if len(out) == len(want):
                        return out
    return out


def _guids(v, acc: set[str], depth: int = 0) -> None:
    if depth > MAX_DEPTH or len(acc) > 2000:
        return
    if isinstance(v, dict):
        g = v.get("guid")
        if isinstance(g, str) and re.fullmatch(r"[0-9a-fA-F]{32}", g):
            acc.add(g.lower())
        for x in v.values():
            _guids(x, acc, depth + 1)
    elif isinstance(v, list):
        for x in v:
            _guids(x, acc, depth + 1)


# --- the view ---------------------------------------------------------------------------------------------------------

def _ref(v) -> tuple[str, str] | None:
    if isinstance(v, dict) and "fileID" in v:
        return str(v.get("fileID") or "0"), str(v.get("guid") or "").lower()
    return None


class _Scene:
    def __init__(self, docs: list[Doc], assets: dict[str, str]):
        self.docs = docs
        self.by_id = {d.file_id: d for d in docs}
        self.assets = assets
        self.node_of_go: dict[str, tuple[str, str]] = {}  # GameObject fileID -> node
        self.node_of_tr: dict[str, tuple[str, str]] = {}  # Transform fileID -> node
        self.tr_of_node: dict[tuple[str, str], Doc] = {}
        self.name: dict[tuple[str, str], str] = {}
        self.parent_tr: dict[tuple[str, str], str] = {}
        self.order: list[tuple[str, str]] = []
        for d in docs:
            if d.cls == "GameObject" and not d.stripped:
                node = ("go", d.file_id)
                self.node_of_go[d.file_id] = node
                self.name[node] = str(d.data.get("m_Name") or "")
                self.order.append(node)
            elif d.cls == "PrefabInstance":
                node = ("pi", d.file_id)
                self.name[node] = self.prefab_name(d)
                mod = d.data.get("m_Modification") if isinstance(d.data.get("m_Modification"), dict) else {}
                if (r := _ref(mod.get("m_TransformParent"))) and r[0] != "0":
                    self.parent_tr[node] = r[0]
                self.order.append(node)
        for d in docs:
            pi = _ref(d.data.get("m_PrefabInstance"))
            if d.stripped and pi and pi[0] in self.by_id:
                pnode = ("pi", pi[0])
                if d.cls == "GameObject":
                    self.node_of_go[d.file_id] = pnode
                elif d.cls in _TRANSFORMS:
                    self.node_of_tr[d.file_id] = pnode
                    self.tr_of_node.setdefault(pnode, d)
        for d in docs:
            if d.cls in _TRANSFORMS and not d.stripped:
                go = _ref(d.data.get("m_GameObject"))
                node = self.node_of_go.get(go[0]) if go else None
                if node:
                    self.node_of_tr[d.file_id] = node
                    self.tr_of_node.setdefault(node, d)
                    if (f := _ref(d.data.get("m_Father"))) and f[0] != "0":
                        self.parent_tr[node] = f[0]
        self.paths: dict[tuple[str, str], str] = {}

    def prefab_name(self, d: Doc) -> str:
        for mod in self.mods(d):
            if mod.get("propertyPath") == "m_Name":
                return str(mod.get("value") or "")
        src = _ref(d.data.get("m_SourcePrefab"))
        path = self.assets.get(src[1], "") if src else ""
        return Path(path).stem if path else "prefab"

    @staticmethod
    def mods(d: Doc) -> list[dict]:
        mod = d.data.get("m_Modification")
        lst = mod.get("m_Modifications") if isinstance(mod, dict) else None
        return [m for m in lst if isinstance(m, dict)] if isinstance(lst, list) else []

    def parent(self, node: tuple[str, str]) -> tuple[str, str] | None:
        t = self.parent_tr.get(node)
        return self.node_of_tr.get(t) if t else None

    def path(self, node: tuple[str, str]) -> str:
        if node in self.paths:
            return self.paths[node]
        parts, seen, cur = [], set(), node
        while cur is not None and cur not in seen and len(parts) < 200:
            seen.add(cur)
            parts.append(self.name.get(cur, "?"))
            cur = self.parent(cur)
        self.paths[node] = p = "/".join(reversed(parts))
        return p

    def asset(self, guid: str, fid: str = "") -> str:
        if guid in _BUILTIN_GUIDS:
            return f"builtin {BUILTIN_ASSETS.get(fid, fid)}".strip()
        return self.assets.get(guid) or PACKAGE_SCRIPTS.get(guid) or f"guid {guid}"

    def ref_name(self, v: dict) -> str:
        fid, guid = _ref(v) or ("0", "")
        if guid:
            return self.asset(guid, fid)
        if fid == "0":
            return "None"
        if fid in self.node_of_go:
            return self.path(self.node_of_go[fid])
        d = self.by_id.get(fid)
        if d is None:
            return f"fileID {fid}"
        go = _ref(d.data.get("m_GameObject"))
        if go and go[0] in self.node_of_go:
            return f"{self.path(self.node_of_go[go[0]])} ({self.component_name(d)})"
        if d.cls == "PrefabInstance":
            return self.path(("pi", fid))
        return f"{d.cls} {d.data.get('m_Name') or fid}".strip()

    def script(self, d: Doc) -> tuple[str, str]:
        """(class name, script path) of a MonoBehaviour."""
        r = _ref(d.data.get("m_Script"))
        if not r or not r[1]:
            return "MonoBehaviour", ""
        if r[1] in self.assets:
            p = self.assets[r[1]]
            return Path(p).stem, p
        if r[1] in PACKAGE_SCRIPTS:
            return PACKAGE_SCRIPTS[r[1]], ""
        return "MonoBehaviour", f"guid {r[1]}"

    def component_name(self, d: Doc) -> str:
        return self.script(d)[0] if d.cls == "MonoBehaviour" else d.cls

    def fmt(self, v, depth: int = 0) -> str:
        s = self._fmt(v, depth)
        return s if len(s) <= MAX_VALUE_CHARS else s[:MAX_VALUE_CHARS] + "..."

    def _fmt(self, v, depth: int = 0) -> str:
        if depth > 6:
            return "..."
        if isinstance(v, dict):
            if "fileID" in v:
                return self.ref_name(v)
            keys = list(v)
            if keys in (["x", "y"], ["x", "y", "z"], ["x", "y", "z", "w"], ["r", "g", "b", "a"]):
                return "(" + ", ".join(self._fmt(v[k], depth + 1) for k in keys) + ")"
            return "{" + ", ".join(f"{k}: {self._fmt(x, depth + 1)}" for k, x in v.items()) + "}"
        if isinstance(v, list):
            items = [self._fmt(x, depth + 1) for x in v[:20]]
            return "[" + ", ".join(items) + (", ..." if len(v) > 20 else "") + "]"
        return str(v)

    def fields(self, data: dict, prefix: str, skip=_BOILER) -> list[str]:
        out: list[str] = []
        self._flatten(data, prefix, "", out, skip, 0)
        return out[:MAX_FIELD_LINES]

    def _flatten(self, data: dict, prefix: str, key: str, out: list[str], skip, depth: int) -> None:
        for k, v in data.items():
            if len(out) >= MAX_FIELD_LINES:
                return
            if depth == 0 and k in skip:
                continue
            name = f"{key}.{k}" if key else str(k)
            nested = isinstance(v, dict) and "fileID" not in v and any(isinstance(x, (dict, list)) for x in v.values())
            if nested and depth < 2:
                self._flatten(v, prefix, name, out, (), depth + 1)
            else:
                out.append(f"{prefix}{name} = {self.fmt(v)}")


def _vec(t: dict, key: str, sc: _Scene) -> str:
    v = t.get(key)
    return sc.fmt(v) if isinstance(v, dict) else "?"


def scene_view(text: str, name: str = "", assets: dict[str, str] | None = None) -> str:
    """A .unity / .prefab written out resolved (see the module doc). `assets`: {guid: "Assets/..."} (resolve_guids).
    "" when it holds no Unity objects."""
    docs = documents(text)
    if not docs:
        return ""
    sc = _Scene(docs, assets or {})
    if not sc.order:
        return asset_view(text, name, assets)
    kind = "prefab" if name.lower().endswith(".prefab") else "scene"
    lines = [f"{kind} {name}".rstrip()]
    # children in the order their parent lists them, roots in SceneRoots order (2022.2+), else file order
    rank: dict[str, int] = {}
    for d in docs:
        if d.cls in _TRANSFORMS and isinstance(d.data.get("m_Children"), list):
            for n, c in enumerate(d.data["m_Children"]):
                if r := _ref(c):
                    rank.setdefault(r[0], n)
        if d.cls == "SceneRoots" and isinstance(d.data.get("m_Roots"), list):
            for n, c in enumerate(d.data["m_Roots"]):
                if r := _ref(c):
                    rank.setdefault(r[0], n)
    kids: dict[tuple[str, str] | None, list[tuple[str, str]]] = {}
    for node in sc.order:
        kids.setdefault(sc.parent(node), []).append(node)

    def key(node: tuple[str, str]) -> int:
        t = sc.tr_of_node.get(node)
        for fid in ((t.file_id,) if t else ()) + (node[1],):
            if fid in rank:
                return rank[fid]
        return 1 << 30
    for lst in kids.values():
        lst.sort(key=key)  # stable: file order within the same rank
    comps_of: dict[tuple[str, str], list[Doc]] = {}
    for d in docs:
        go = _ref(d.data.get("m_GameObject"))
        if go and d.cls != "GameObject" and (node := sc.node_of_go.get(go[0])) and not d.stripped:
            comps_of.setdefault(node, []).append(d)
    for node, lst in comps_of.items():  # the order the Inspector shows: m_Component
        go = sc.by_id.get(node[1]) if node[0] == "go" else None
        order = [r[0] for c in (go.data.get("m_Component") or []) if isinstance(c, dict)
                 for r in [_ref(c.get("component"))] if r] if go and isinstance(go.data.get("m_Component"), list) else []
        lst.sort(key=lambda d: order.index(d.file_id) if d.file_id in order else len(order))

    seen: set[tuple[str, str]] = set()
    size = [len(lines[0])]

    def emit(s: str) -> bool:
        if size[0] > MAX_VIEW_CHARS:
            return False
        lines.append(s)
        size[0] += len(s) + 1
        return True

    def walk(node: tuple[str, str], depth: int) -> None:
        if node in seen or depth > 200 or size[0] > MAX_VIEW_CHARS:
            return
        seen.add(node)
        p = sc.path(node)
        if node[0] == "pi":
            d = sc.by_id[node[1]]
            src = _ref(d.data.get("m_SourcePrefab"))
            asset = sc.asset(src[1], src[0]) if src and src[1] else "?"
            pos = {m.get("propertyPath", "")[-1:]: str(m.get("value") or "0") for m in sc.mods(d)
                   if str(m.get("propertyPath") or "") in ("m_LocalPosition.x", "m_LocalPosition.y", "m_LocalPosition.z")}
            emit(f"prefab instance of {asset} at ({pos.get('x', '?')}, {pos.get('y', '?')}, {pos.get('z', '?')})")
            emit(f"gameobject {sc.name[node]} (path {p})")
            emit(f"{p}: prefab {asset}")
            rot = {m.get("propertyPath", "")[-1:]: str(m.get("value") or "0") for m in sc.mods(d)
                   if str(m.get("propertyPath") or "").startswith("m_LocalEulerAnglesHint.")}
            if rot:
                emit(f"{p}: rotation ({rot.get('x', '0')}, {rot.get('y', '0')}, {rot.get('z', '0')})")
            for m in sc.mods(d)[:MAX_FIELD_LINES]:
                pp = str(m.get("propertyPath") or "")
                if pp == "m_Name" or pp.startswith(("m_LocalRotation.", "m_LocalEulerAnglesHint.")):
                    continue
                ref = _ref(m.get("objectReference"))
                val = sc.ref_name(m["objectReference"]) if ref and ref != ("0", "") else str(m.get("value") or "")
                emit(f"{p}: prefab override {pp} = {val}")
        else:
            d = sc.by_id[node[1]]
            emit(f"gameobject {sc.name[node]} (path {p})")
            tag = str(d.data.get("m_TagString") or "Untagged")
            if tag != "Untagged":
                emit(f"{p}: tag {tag}")
            if str(d.data.get("m_Layer") or "0") != "0":
                emit(f"{p}: layer {d.data.get('m_Layer')}")
            if str(d.data.get("m_IsActive") or "1") == "0":
                emit(f"{p}: inactive")
        for c in comps_of.get(node, []):
            if c.cls in _TRANSFORMS:
                t = c.data
                emit(f"{p}: {c.cls} position {_vec(t, 'm_LocalPosition', sc)} scale {_vec(t, 'm_LocalScale', sc)}")
                hint = t.get("m_LocalEulerAnglesHint")
                emit(f"{p}: rotation {sc.fmt(hint) if isinstance(hint, dict) else _vec(t, 'm_LocalRotation', sc)}")
                if c.cls == "RectTransform":
                    emit(f"{p}: RectTransform anchored {_vec(t, 'm_AnchoredPosition', sc)} "
                         f"size {_vec(t, 'm_SizeDelta', sc)}")
                continue
            cname = sc.component_name(c)
            emit(f"{p}: component {cname}")
            if str(c.data.get("m_Enabled") or "1") == "0":
                emit(f"{p}: {cname} disabled")
            if c.cls == "MonoBehaviour":
                _cls, spath = sc.script(c)
                if spath:
                    emit(f"{p}: script {spath}")
                for f in sc.fields(c.data, ""):
                    emit(f"{p}: script field {f}")
                    emit(f"{p}: {cname}.{f}")
            else:
                for f in sc.fields(c.data, f"{p}: {cname}."):
                    emit(f)
        for k in kids.get(node, []):
            walk(k, depth + 1)

    for root in kids.get(None, []):
        walk(root, 0)
    for node in sc.order:  # an object whose parent never resolved (a cycle, a missing transform)
        walk(node, 0)
    return "\n".join(lines)


def asset_view(text: str, name: str = "", assets: dict[str, str] | None = None) -> str:
    """Any other Unity YAML (.mat .asset .controller .anim ...): `asset <Class> <name>` per object and its fields."""
    docs = documents(text)
    if not docs:
        return ""
    sc = _Scene(docs, assets or {})
    lines: list[str] = []
    for d in docs:
        nm = str(d.data.get("m_Name") or "") or d.cls
        lines.append(f"asset {d.cls} {nm}".rstrip())
        if d.cls == "Material":
            lines += _material(d, nm, sc)
        lines += sc.fields(d.data, f"{nm}: ")
        if sum(len(x) + 1 for x in lines) > MAX_VIEW_CHARS:
            break
    return "\n".join(lines)


def _material(d: Doc, nm: str, sc: _Scene) -> list[str]:
    out = []
    sh = d.data.get("m_Shader")
    if isinstance(sh, dict):
        out.append(f"material {nm}: shader {sc.ref_name(sh)}")
    props = d.data.get("m_SavedProperties")
    if not isinstance(props, dict):
        return out
    for group in ("m_TexEnvs", "m_Floats", "m_Ints", "m_Colors"):
        for item in props.get(group) or []:
            if not isinstance(item, dict):
                continue
            for k, v in item.items():
                if group == "m_TexEnvs" and isinstance(v, dict):
                    tex = v.get("m_Texture")
                    out.append(f"material {nm}: texture {k} = {sc.fmt(tex) if tex is not None else 'None'}")
                else:
                    out.append(f"material {nm}: {k} = {sc.fmt(v)}")
    return out[:MAX_FIELD_LINES]


def version_view(text: str) -> str:
    """ProjectSettings/ProjectVersion.txt: `unity version: 2022.3.10f1`."""
    f = parse_fields(text)
    out = []
    if f.get("m_EditorVersion"):
        out.append(f"unity version: {f['m_EditorVersion']}")
    if f.get("m_EditorVersionWithRevision"):
        out.append(f"unity version with revision: {f['m_EditorVersionWithRevision']}")
    return "\n".join(out)


def settings_view(text: str, name: str) -> str:
    """ProjectSettings/*.asset in plain words; "" for a settings file this does not know (it reads as an asset)."""
    docs = documents(text)
    out: list[str] = []
    for d in docs:
        if d.cls == "EditorBuildSettings":
            for s in d.data.get("m_Scenes") or []:
                if isinstance(s, dict):
                    state = "enabled" if str(s.get("enabled") or "0") == "1" else "disabled"
                    out.append(f"build scene: {s.get('path') or s.get('guid') or '?'} ({state})")
        elif d.cls == "PlayerSettings":
            for k, label in (("productName", "product name"), ("companyName", "company name"),
                             ("bundleVersion", "bundle version")):
                if k in d.data:
                    out.append(f"{label}: {d.data[k]}")
            ids = d.data.get("applicationIdentifier")
            if isinstance(ids, dict):
                out += [f"application identifier {k}: {v}" for k, v in ids.items() if not isinstance(v, (dict, list))]
            out.append(f"default screen width: {d.data.get('defaultScreenWidth')}" if "defaultScreenWidth" in d.data
                       else "")
            out.append(f"default screen height: {d.data.get('defaultScreenHeight')}" if "defaultScreenHeight" in d.data
                       else "")
        elif d.cls == "TagManager":
            out += [f"tag: {t}" for t in d.data.get("tags") or [] if isinstance(t, str) and t]
            for n, layer in enumerate(d.data.get("layers") or []):
                if isinstance(layer, str) and layer:
                    out.append(f"layer {n}: {layer}")
            for s in d.data.get("m_SortingLayers") or []:
                if isinstance(s, dict) and s.get("name"):
                    out.append(f"sorting layer: {s['name']}")
    return "\n".join(x for x in out if x)


def view_of(text: str, name: str = "", root: str | os.PathLike | None = None) -> str:
    """The view of one Unity file's text (name: its file name, root: its project folder for .meta lookups)."""
    if name == VERSION_FILE:
        return version_view(text)
    if not looks_unity(text):
        return ""
    if name in ("EditorBuildSettings.asset", "ProjectSettings.asset", "TagManager.asset"):
        return settings_view(text, name)
    wanted: set[str] = set()
    for d in documents(text):
        _guids(d.data, wanted)
    assets = resolve_guids(root, wanted) if root else {}
    if name.lower().endswith(SCENE_EXTS):
        return scene_view(text, name, assets)
    return asset_view(text, name, assets)


def read_view(path: str | os.PathLike) -> str:
    """The resolved view of a Unity file, "" when it is not one or can't be read."""
    try:
        p = Path(path)
        if not is_unity(p) or not p.is_file() or p.stat().st_size > MAX_BYTES:
            return ""
        text = p.read_text(encoding="utf-8", errors="replace")
        view = view_of(text, p.name, project_root(p))
        return view[:MAX_VIEW_CHARS]
    except Exception:  # noqa: BLE001 - a check never fails on a file it could not read
        return ""


def with_view(path: str | os.PathLike, raw: str) -> str:
    """The text a check scans: the raw file, then the view (when there is one)."""
    view = read_view(path) if is_unity(path) else ""
    return f"{raw}\n\n{VIEW_MARK}\n{view}\n" if view else raw

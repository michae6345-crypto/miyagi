"""Godot projects as the checks read them (Dec 6, integrations, docs/INTEGRATIONS.md #4). Godot saves its scenes
(.tscn), resources (.tres) and project settings (project.godot) as text, and scripts (.gd) are code, so a lesson
done in the Godot editor is graded on what the learner saved: the scene tree, each node's type and properties, the
script on a node, the signals wired up. No add-on, nothing running.

A pattern could already search the raw file, but the raw file names a node's parent by a relative path and its
script by an id (`script = ExtResource("1_x7k2p")`). scene_view() writes the same scene out once more, resolved:

    scene main.tscn (root Main: Node2D)
    node Main: Node2D
    node Main/Player: CharacterBody2D
    Main/Player.position = Vector2(100, 200)
    Main/Player.script = res://player.gd
    node Main/Player/Sprite2D: Sprite2D
    Main/Player/Sprite2D.texture = res://icon.svg
    node Main/Enemy: instance of res://enemy.tscn
    connection Main/Button.pressed -> Main._on_button_pressed

so a check can say `node Main/Player: CharacterBody2D`, `Player\\.script = res://player\\.gd` or
`connection .*pressed -> .*_on_button_pressed`. project_view() does the same for project.godot (`project name: Pong`,
`main scene: res://main.tscn`, `input action: jump`, `autoload Global: res://global.gd`).

read_view(path) is what the evaluator appends after the raw text of a .tscn / .tres / .escn / project.godot
(evaluator.read_for_scan): the raw file first, then "# miyagi view", then the view. Both Godot 4 (format=3, string
ids) and Godot 3 (format=2, number ids) are read. Pure, stdlib only, never raises.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

SCENE_EXTS = (".tscn", ".tres", ".escn")
PROJECT_FILE = "project.godot"
MAX_BYTES = 8 * 1024 * 1024
VIEW_MARK = "# miyagi view"

_HEADER = re.compile(r"^\[([A-Za-z_]\w*)((?:\s+.*)?)\]\s*$")
_ATTR = re.compile(r"([\w/]+)=(\"(?:[^\"\\]|\\.)*\"|\[[^\]]*\]|\w+\([^)]*\)|[^\s\]]+)")
_PROP = re.compile(r"^([\w/:.\-]+)\s*=\s*(.*)$")
_EXT_REF = re.compile(r"ExtResource\(\s*\"?([^\")\s]+)\"?\s*\)")
_SUB_REF = re.compile(r"SubResource\(\s*\"?([^\")\s]+)\"?\s*\)")


def is_godot(path: str | os.PathLike) -> bool:
    p = os.fspath(path).lower()
    return p.endswith(SCENE_EXTS) or os.path.basename(p) == PROJECT_FILE


def _unq(v: str) -> str:
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] == '"':
        return v[1:-1].replace('\\"', '"').replace("\\\\", "\\")
    return v


def _attrs(text: str) -> dict[str, str]:
    return {k: _unq(v) for k, v in _ATTR.findall(text or "")}


def sections(text: str) -> list[tuple[str, dict[str, str], list[tuple[str, str]]]]:
    """[(kind, header attrs, [(prop, value)])] in file order. A value may span lines (an array, a dictionary, a
    multi-line string): its lines are joined until the brackets / quotes close."""
    out: list[tuple[str, dict[str, str], list[tuple[str, str]]]] = []
    pending: list[str] | None = None
    key = ""
    for line in text.splitlines():
        if pending is not None:
            pending.append(line)
            joined = "\n".join(pending)
            if _balanced(joined):
                out[-1][2].append((key, joined.strip()))
                pending = None
            continue
        s = line.strip()
        if not s or s.startswith(";"):
            continue
        if s.startswith("[") and s.endswith("]") and (m := _HEADER.match(s)):
            out.append((m.group(1), _attrs(m.group(2)), []))
            continue
        if not out:
            out.append(("", {}, []))
        if m := _PROP.match(s):
            key, val = m.group(1), m.group(2)
            if _balanced(val):
                out[-1][2].append((key, val.strip()))
            else:
                pending = [val]
    return out


def _balanced(v: str) -> bool:
    unquoted = re.sub(r'"(?:[^"\\]|\\.)*"', "", v)
    if unquoted.count('"') % 2:
        return False
    return all(unquoted.count(a) <= unquoted.count(b) for a, b in ("()", "[]", "{}"))


def _resolve(val: str, ext: dict[str, str], sub: dict[str, str]) -> str:
    val = _EXT_REF.sub(lambda m: ext.get(m.group(1), m.group(0)), val)
    return _SUB_REF.sub(lambda m: sub.get(m.group(1), m.group(0)), val)


def scene_view(text: str, name: str = "") -> str:
    """A .tscn / .tres written out resolved (see the module doc). "" when it holds no Godot sections."""
    secs = sections(text)
    if not any(k in ("gd_scene", "gd_resource", "node", "resource", "ext_resource") for k, _, _ in secs):
        return ""
    ext: dict[str, str] = {}
    sub: dict[str, str] = {}
    for kind, a, _props in secs:
        if kind == "ext_resource" and a.get("id"):
            ext[a["id"]] = a.get("path") or a.get("uid") or a["id"]
        elif kind == "sub_resource" and a.get("id"):
            sub[a["id"]] = f"{a.get('type') or 'Resource'} {a['id']}"
    lines: list[str] = []
    root = ""
    for kind, a, props in secs:
        if kind == "node":
            n = a.get("name") or "?"
            parent = a.get("parent")
            if parent is None:
                path = root = n
                lines.insert(0, f"scene {name} (root {n}: {a.get('type') or 'instance'})".replace("scene  ", "scene "))
            elif parent == ".":
                path = f"{root}/{n}" if root else n
            else:
                path = f"{root}/{parent}/{n}" if root else f"{parent}/{n}"
            if a.get("instance"):
                lines.append(f"node {path}: instance of {_resolve(a['instance'], ext, sub)}")
            else:
                lines.append(f"node {path}: {a.get('type') or '?'}")
            if a.get("groups"):
                lines.append(f"{path}.groups = {a['groups']}")
            lines += [f"{path}.{k} = {_resolve(v, ext, sub)}" for k, v in props]
        elif kind == "connection":
            def full(p: str) -> str:
                return root if p in (".", "") else f"{root}/{p}" if root else p
            lines.append(f"connection {full(a.get('from', ''))}.{a.get('signal', '?')} -> "
                         f"{full(a.get('to', ''))}.{a.get('method', '?')}")
        elif kind == "sub_resource":
            rid = a.get("id") or "?"
            lines.append(f"resource {rid}: {a.get('type') or '?'}")
            lines += [f"{rid}.{k} = {_resolve(v, ext, sub)}" for k, v in props]
        elif kind == "resource":  # a .tres's own properties
            lines += [f"resource.{k} = {_resolve(v, ext, sub)}" for k, v in props]
        elif kind == "gd_resource":
            lines.append(f"resource {name}: {a.get('type') or a.get('script_class') or '?'}".replace("resource :", "resource:"))
        elif kind == "ext_resource":
            lines.append(f"uses {a.get('type') or '?'} {a.get('path') or a.get('uid') or ''}".rstrip())
    return "\n".join(lines)


def project_view(text: str) -> str:
    """project.godot written out in plain words (see the module doc)."""
    out: list[str] = []
    for kind, _a, props in sections(text):
        for k, v in props:
            val = _unq(v)
            if kind == "application" and k == "config/name":
                out.append(f"project name: {val}")
            elif kind == "application" and k == "run/main_scene":
                out.append(f"main scene: {val}")
            elif kind == "input":
                out.append(f"input action: {k}")
                out += [f"input {k}: key {m}" for m in re.findall(r'"(?:physical_)?keycode"\s*:\s*(\d+)', v) if m != "0"]
            elif kind == "autoload":
                out.append(f"autoload {k}: {val.lstrip('*')}")
            elif kind == "display" and k.startswith("window/size/"):
                out.append(f"window {k.rsplit('/', 1)[-1]} = {val}")
            out.append(f"{kind}/{k} = {val}" if kind else f"{k} = {val}")
    return "\n".join(out)


def read_view(path: str | os.PathLike) -> str:
    """The resolved view of a Godot file, "" when it is not one or can't be read."""
    p = Path(path)
    try:
        if not p.is_file() or p.stat().st_size > MAX_BYTES:
            return ""
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    if p.name.lower() == PROJECT_FILE:
        return project_view(text)
    if p.name.lower().endswith(SCENE_EXTS):
        return scene_view(text, p.name)
    return ""


def with_view(path: str | os.PathLike, raw: str) -> str:
    """The text a check scans: the raw file, then the view (when there is one)."""
    view = read_view(path) if is_godot(path) else ""
    return f"{raw}\n\n{VIEW_MARK}\n{view}\n" if view else raw


# A minimal Godot 4 project, for Open in Godot on a lesson folder that has none: Godot opens a folder as a project
# only when project.godot is in it.
def new_project(folder: str | os.PathLike, name: str) -> Path | None:
    """<folder>/project.godot when it is missing (never overwritten); its path, or None when it can't be written."""
    p = Path(folder) / PROJECT_FILE
    if p.exists():
        return p
    safe = re.sub(r'["\\\n\r]', "", name).strip()[:80] or "miyagi lesson"
    text = ('; Engine configuration file.\n; Made by miyagi for this lesson. Godot rewrites it as you work.\n\n'
            'config_version=5\n\n[application]\n\n'
            f'config/name="{safe}"\nconfig/features=PackedStringArray("4.3")\n')
    try:
        Path(folder).mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return p
    except OSError:
        return None

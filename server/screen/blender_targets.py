"""What to circle for a Blender step, whatever its wording (Dec 14, Michael: "why does it tell me to press Numpad?
have bon go and circle it, all of it").

app_target.resolve asks this module for a Blender lesson, with the bridge's placed shape and the frame's OCR:

  menu_hit       "Click View, then Viewpoint, then Front." (or "View > Viewpoint > Front"): the menu in its header, then,
                 once that menu is open, the next item in it, and so on. The words beside the circle say only that click.
  nav_hit        orbit / pan / zoom: Blender's own on-screen buttons at the top right of the 3D Viewport (the colored
                 balls, the hand, the magnifier), so no middle mouse button is needed.
  shortcut       a keyboard-only step ("Press Numpad 1", "Press Shift+A", "Press Tab"): the menu that does the same.
  active_object  a key with no menu (G, S, E: the mouse must be over the view): the object it acts on.

Pure geometry and OCR matching: no model call, no Blender call. Anything unsure returns None and resolve goes on.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from .types import OVERLAY_ROLES, Rect

# Menus by the header they live in. The top bar is above every area, so it has no region of its own in /ui.
VIEW_MENUS = frozenset({"view", "select", "add", "object", "mesh", "vertex", "edge", "face", "uv", "curve"})
# The viewport header's menus, left to right after the mode menu. The order never changes, so a name OCR misreads (the
# text is small: "vew", "beleci") is still found by its place.
MENU_ORDER = {"object": ("view", "select", "add", "object"),
              "edit": ("view", "select", "add", "mesh", "vertex", "edge", "face", "uv")}
TOP_ORDER = ("file", "edit", "render", "window", "help")
MIN_FUZZY = 80.0             # a header menu read almost right
MIN_FUZZY_ITEM = 88.0        # an open menu's item: "Light" (the Outliner) must never pass for "Right"
MENU_W = 340.0               # an open menu's item sits this close to the click before it (screen points)
TOP_MENUS = frozenset({"file", "edit", "render", "window", "help"})
# one menu item's name; "to" / "as" only inside one ("Align Active Camera to View", "Set Active Object as Camera")
_ITEM = r"[A-Z0-9][\w&/.-]*(?:[ \t]+(?:(?:to|as)[ \t]+)?[A-Z0-9][\w&/.-]*){0,5}"
_ARROW = re.compile(rf"(?<![\w>])({_ITEM})((?:[ \t]*(?:>|→|›|»)[ \t]*{_ITEM})+)")
_THEN = re.compile(rf"\b(?i:click|choose|open|pick|select)[ \t]+(?i:the[ \t]+)?({_ITEM})(?:[ \t]+(?i:menu))?"
                   rf"((?:,?[ \t]+(?i:then|and then)[ \t]+(?:(?i:click|choose|pick|select)[ \t]+)?{_ITEM})*)")
_NEXT = re.compile(rf"(?:>|→|›|»|\b(?i:then))[ \t]*(?:(?i:click|choose|pick|select)[ \t]+)?({_ITEM})")

# a shortcut -> the menu path that does the same
KEY_PATHS: dict[str, tuple[str, ...]] = {
    "numpad 1": ("View", "Viewpoint", "Front"), "numpad 3": ("View", "Viewpoint", "Right"),
    "numpad 7": ("View", "Viewpoint", "Top"), "numpad 0": ("View", "Viewpoint", "Camera"),
    "numpad .": ("View", "Frame Selected"), "home": ("View", "Frame All"),
    "shift+a": ("Add",), "shift+d": ("Object", "Duplicate Objects"), "ctrl+j": ("Object", "Join"),
    "ctrl+a": ("Object", "Apply"), "x": ("Object", "Delete"), "delete": ("Object", "Delete"),
    "f12": ("Render", "Render Image"), "n": ("View", "Sidebar"), "t": ("View", "Toolbar"),
}
_CHORD = re.compile(r"\b(?:(shift|ctrl|control)\s*\+\s*([a-z])|(numpad)\s*(period|[0-9.])|(f12|home)|"
                    r"(?:press|hit|tap)\s+(x|n|t|delete|tab)(?![\w+]))", re.I)
_PRESS = re.compile(r"\b(?:press|hit|tap|hold)\b", re.I)

_PART = re.compile(r"\b(?:corner|vertex|edge|face|rim|side|top|loop)s?\b", re.I)  # a part of the mesh to click

_ORBIT = re.compile(r"\borbit|\b(?:colou?red|axis)\s+balls?\b|\bnavigation\s+gizmo\b|"
                    r"\brotate\s+(?:the\s+|your\s+)?view", re.I)
_PAN = re.compile(r"\bhand\s+icon\b|\bpan\b|\bslide\s+the\s+view\b", re.I)
_ZOOM = re.compile(r"\bmagnifier\b|\bmagnifying\s+glass\b|\bzoom\b", re.I)

# The viewport's navigation buttons, in Blender pixels at UI scale 1 from the right edge of the view / the bottom of its
# header rows: (centre x, centre y, size). Measured Dec 14 on Blender 5.3 (UI scale 2, two header rows).
NAV = {"orbit": (50.5, 50.0, 92.0), "zoom": (23.0, 110.0, 30.0), "pan": (23.0, 140.0, 30.0)}
NAV_LABEL = {"orbit": "Orbit", "zoom": "Zoom", "pan": "Pan"}
_SHORTCUT_TAIL = re.compile(r"^(?:[\s>▸►›,.⌃⌥⇧⌘^]|numpad|ctrl|shift|alt|cmd|home|tab|f\d{1,2}|\b[a-z0-9]\b)*$", re.I)


@dataclass(frozen=True)
class Hit:
    rect: Rect
    label: str
    text: str | None = None   # the words for this click alone ("Click Viewpoint"); None: the step's own words
    via: str = "bridge"


def _words(step: dict) -> str:
    return " ".join(str(step.get("instructions") or step.get("title") or "").split())


_VERB = re.compile(r"\b(?i:choose|click|open|pick|use|go to)[ \t]+(?i:the[ \t]+)?(?=[A-Z][\w ]*(?:>|→|›|»))")
_MODE_MENU = re.compile(r"\bmode menu\b.*?\b(edit|object|sculpt) mode\b", re.I)
_SELECT_BTN = re.compile(r"\b(vert(?:ex|ices)|edge|face)[ -]select\b|\bselect[ -](vert(?:ex|ices)|edge|face) mode\b", re.I)


def menu_path(text: str) -> tuple[str, ...]:
    """("View", "Viewpoint", "Front") for "Click View, then Viewpoint, then Front." or "View > Viewpoint > Front"; ()
    when the first name is no Blender menu ("Click the Material tab", "Click New")."""
    if (m := _MODE_MENU.search(text)) is not None:
        return ("Mode", f"{m.group(1).title()} Mode")
    text = _VERB.sub("", text)  # "Choose View > Viewpoint": the menu is View
    for rx in (_ARROW, _THEN):
        for m in rx.finditer(text):
            path = (m.group(1), *(x.group(1) for x in _NEXT.finditer(m.group(2) or "")))
            path = tuple(re.sub(r"\s+(?:menu)$", "", p, flags=re.I).strip(" .,") for p in path)
            if path[0].lower() in VIEW_MENUS | TOP_MENUS and (len(path) > 1 or re.match(
                    r"\s+menu\b", text[m.end(1):], re.I)):
                return path
    return ()


def key_path(text: str) -> tuple[str, ...]:
    """The menu path that does what the step's shortcut does; Shift+A keeps the names after it ("Press Shift+A, then
    Mesh, then Torus" -> Add, Mesh, Torus). ("Tab",) for Edit Mode's Tab. () without a known shortcut."""
    m = _CHORD.search(text)
    if m is None:
        return ()
    mod, letter, pad, digit, named, plain = m.groups()
    if mod:
        key = f"{'shift' if mod.lower() == 'shift' else 'ctrl'}+{letter.lower()}"
    elif pad:
        key = f"numpad {'.' if digit.lower() == 'period' else digit}"
    else:
        key = (named or plain).lower()
    if key == "tab":
        return ("Tab",)
    path = KEY_PATHS.get(key, ())
    if key == "shift+a":
        rest = re.sub(r"\b(?:and|,)\s+(?=(?:choose|pick|click|select|add)\b)", "then ", text[m.end():], flags=re.I)
        rest = re.sub(r"\bthen\s+(?:choose|pick|click|select|add)\s+(?:a\s+|the\s+)?", "then ", rest, flags=re.I)
        path += tuple(x.group(1).strip(" .,") for x in _NEXT.finditer(rest))
    return path


def path_of(step: dict) -> tuple[str, ...]:
    """The menu clicks of a step, from its own menu path, else from its shortcut."""
    text = _words(step)
    path = menu_path(text) or key_path(text)
    return () if path == ("Tab",) else path


def follows(step: dict) -> bool:
    """More than one thing to circle in this step: a menu path, or a select button and then the mesh."""
    return len(path_of(step)) > 1 or _SELECT_BTN.search(_words(step)) is not None


# ------------------------------------------------------------------ places

def _region(shape: dict, area: str, region: str) -> Rect | None:
    hits = [r for a, t, r in shape.get("regions") or [] if a == area and t == region]
    return max(hits, key=lambda r: r.w * r.h) if hits else None


def _header(shape: dict, head: str) -> Rect | None:
    """The strip a menu's name sits in: the 3D Viewport's header, or the top bar (the strip above every area)."""
    if head.lower() in VIEW_MENUS:
        return _region(shape, "VIEW_3D", "HEADER")
    win, areas = shape.get("window"), [r for _, _, r in shape.get("areas") or []]
    if win is None or not areas:
        return None
    top = min(r.y for r in areas)
    return Rect(win.x, win.y, win.w * 0.4, top - win.y) if top - win.y >= 12 else None


def _inside(r: Rect, box: Rect, slack: float = 3.0) -> bool:
    cy, cx = r.y + r.h / 2, r.x + r.w / 2
    return box.x - slack <= cx <= box.x + box.w + slack and box.y - slack <= cy <= box.y + box.h + slack


def _norm(s: str) -> str:
    return " ".join(str(s or "").replace("…", "").replace("...", "").split()).strip(" .:;,").lower()


def _blocks(obs, window: Rect):
    for b in getattr(obs, "blocks", None) or []:
        if getattr(b, "role", "") in OVERLAY_ROLES or float(getattr(b, "confidence", 0.0)) < 0.3:
            continue
        r = getattr(b, "rect", None)
        if r is not None and _inside(r, window):
            yield _norm(b.text), str(b.text), r


def _head_rect(obs, name: str, strip: Rect, window: Rect) -> Rect | None:
    """The menu's name inside its header strip: a block that is it, or the word inside a longer block ("View Select Add
    Object" read as one line): its share of the block by character count."""
    want = _norm(name)
    row = sorted(((got, raw, r) for got, raw, r in _blocks(obs, window) if _inside(r, strip)), key=lambda e: e[2].x)
    for got, _, r in row:
        if got == want:
            return r
    for _, raw, r in row:
        line = " ".join(raw.split())
        m = re.search(rf"(?<!\w){re.escape(name)}(?!\w)", line, re.I)
        if m is not None and line and not re.match(r"\s*mode\b", line[m.end():], re.I):
            n = len(line)
            return Rect(r.x + r.w * m.start() / n, r.y, max(8.0, r.w * (m.end() - m.start()) / n), r.h)
    return _by_order(want, row)


def _like(a: str, b: str, least: float = MIN_FUZZY) -> bool:
    from rapidfuzz import fuzz

    return float(fuzz.ratio(a, b)) >= least


def _one_off(got: str, want: str) -> bool:
    """One letter misread: Blender underlines a letter of every menu item, and OCR reads "Iop", "Eront", "Bạck" for
    Top, Front, Back."""
    plain = "".join(c for c in unicodedata.normalize("NFD", got) if not unicodedata.combining(c))
    return len(want) >= 3 and len(plain) == len(want) and sum(a != b for a, b in zip(plain, want)) <= 1


_ICON = re.compile(r"^(?:[^a-z]{1,4}|[a-z0-9]{1,2}[^a-z0-9 ]?)\s+(?=[a-z])")
# submenus with no separator lines, so an item OCR missed sits one row from its neighbour
SIBLINGS = (("point", "sun", "spot", "area"),)


def _bare(got: str, want: str) -> str:
    """The row without its icon's misread mark, only when that leaves the name looked for."""
    if got.startswith(want):
        return got
    rest = _ICON.sub("", got)
    return rest if rest.startswith(want) else got


def _by_siblings(want: str, rows: list[tuple[str, Rect]]) -> Rect | None:
    """An item OCR did not read, placed by two of its neighbours in a menu whose rows are evenly spaced."""
    for order in SIBLINGS:
        if want not in order:
            continue
        seen = [(order.index(n), r) for n in order for got, r in rows if n in (got, _bare(got, n))]
        if len(seen) < 2 or len({i for i, _ in seen}) != len(seen):
            return None
        (i, a), (j, b) = seen[0], seen[-1]
        pitch = (b.y - a.y) / (j - i)
        if not 14.0 <= pitch <= 40.0:
            return None
        return Rect(a.x, a.y + (order.index(want) - i) * pitch, max(a.w, 40.0), a.h)
    return None


def _by_order(want: str, row: list) -> Rect | None:
    """A misread menu name by its place in the row: only when some other menu was read at its own place, so the count
    is right; else a close reading of the name itself, when just one block is."""
    at = next((i for i, (got, _, _) in enumerate(row) if re.search(r"\bmode\b", got)), None)
    if at is not None:
        order = MENU_ORDER["object" if "object" in row[at][0] else "edit"]
        menus = row[at + 1:]
    else:
        first = next((i for i, (got, _, _) in enumerate(row) if got in TOP_ORDER), None)
        order = TOP_ORDER
        menus = row[first - TOP_ORDER.index(row[first][0]):] if first is not None \
            and first >= TOP_ORDER.index(row[first][0]) else []
    if want in order:
        i = order.index(want)
        anchored = any(k != i and k < len(menus) and menus[k][0] == name for k, name in enumerate(order))
        if i < len(menus) and anchored:
            return menus[i][2]
    close = [r for got, _, r in row if _like(got, want)]
    return close[0] if len(close) == 1 else None


def _item_rect(obs, name: str, window: Rect, strip: Rect, near: Rect, *, sub: bool) -> Rect | None:
    """An open menu's item: a block that is the name, alone or followed by its shortcut ("Front Numpad 1"), outside
    every header strip. Several: the one nearest its parent (a submenu opens beside it)."""
    want = _norm(name)
    hits = []
    open_rows = []
    for got, _, r in _blocks(obs, window):
        if _inside(r, strip) or not (near.x + 20 if sub else near.x - 12) <= r.x <= near.x + MENU_W:
            continue  # a menu drops under its name; a submenu opens to the right of its item
        if not sub and r.y < strip.y + strip.h:
            continue
        open_rows.append((got, r))
        got = _bare(got, want)  # an item's icon reads as a stray mark before its name: "• Torus", "O Circle"
        tail = got[len(want):] if got.startswith(want) else None
        if tail is not None and (tail == "" or (not tail[0].isalnum() and _SHORTCUT_TAIL.match(tail))):
            hits.append(r)
    if not hits:
        near_reads = [r for got, r in open_rows if _one_off(got, want) or (
            len(want) >= 5 and _like(got, want, MIN_FUZZY_ITEM))]
        hits = near_reads if len(near_reads) == 1 else []
    if not hits and sub and (r := _by_siblings(want, open_rows)) is not None:
        hits = [r]
    if not hits:
        return None
    return min(hits, key=lambda r: abs(r.x - near.x) + abs(r.y - near.y))


def _pad(r: Rect, by: float = 4.0) -> Rect:
    return Rect(r.x - by, r.y - by, r.w + 2 * by, r.h + 2 * by)


def menu_hit(path: tuple[str, ...], shape: dict, obs) -> Hit | None:
    """The next click of a menu path: the deepest item on screen whose parents are on screen too, else the menu."""
    window = shape.get("window")
    mode = bool(path) and path[0] == "Mode"
    strip = _header(shape, "View" if mode else path[0]) if path else None
    if window is None or strip is None or obs is None:
        return None
    head = _mode_rect(strip, window, obs) if mode else _head_rect(obs, path[0], strip, window)
    if head is None:
        return None
    best, name = head, "the mode menu" if mode else path[0]
    for i, item in enumerate(path[1:]):
        r = _item_rect(obs, item, window, strip, best, sub=i > 0)
        if r is None:
            break
        best, name = r, item
    return Hit(_pad(best), name, f"Click {name}", "ocr")


def nav_kind(text: str) -> str | None:
    """"orbit" / "pan" / "zoom": the one way of looking around a step is about, else None."""
    kinds = [k for k, rx in (("orbit", _ORBIT), ("pan", _PAN), ("zoom", _ZOOM)) if rx.search(text)]
    return kinds[0] if len(kinds) == 1 else None


def nav_hit(text: str, shape: dict) -> Hit | None:
    """The on-screen orbit / pan / zoom button a step is about. None when it names none, or more than one."""
    kind = nav_kind(text)
    if kind is None:
        return None
    view, unit = _region(shape, "VIEW_3D", "WINDOW"), float(shape.get("unit") or 0.0)
    if view is None or unit <= 0:
        return None
    rows = [r for t in ("HEADER", "TOOL_HEADER") if (r := _region(shape, "VIEW_3D", t)) is not None]
    top = max([view.y, *(r.y + r.h for r in rows if r.y < view.y + view.h / 2)])
    side = _region(shape, "VIEW_3D", "UI")  # an open sidebar pushes the buttons left
    right = side.x if side is not None and side.w >= 40 and side.x > view.x else view.x + view.w
    cx, cy, size = (v * unit for v in NAV[kind])
    r = Rect(right - cx - size / 2, top + cy - size / 2, size, size)
    if r.x < view.x or r.y + r.h > view.y + view.h:
        return None
    return Hit(r, NAV_LABEL[kind])


def _mode_rect(strip: Rect, window: Rect, obs) -> Rect | None:
    return next((r for got, _, r in _blocks(obs, window)
                 if _inside(r, strip) and re.search(r"\b(?:object|edit|sculpt) mode\b", got)), None)


def mode_hit(shape: dict, obs) -> Hit | None:
    """The Object Mode / Edit Mode menu in the viewport's header (Tab switches it)."""
    strip, window = _region(shape, "VIEW_3D", "HEADER"), shape.get("window")
    r = _mode_rect(strip, window, obs) if strip is not None and window is not None else None
    return Hit(_pad(r), "Mode menu") if r is not None else None


# Edit Mode's vertex / edge / face buttons, right of the mode menu: their centres from the header's left edge, in
# Blender pixels at UI scale 1 (measured Dec 14 on Blender 5.3)
SELECT_X = {"VERT": 155.0, "EDGE": 174.5, "FACE": 194.0}
SELECT_W = 22.0


def select_hit(text: str, shape: dict) -> Hit | None:
    """Edit Mode's vertex / edge / face select button, until that is what is on; then the mesh to click."""
    m = _SELECT_BTN.search(text)
    strip, unit = _region(shape, "VIEW_3D", "HEADER"), float(shape.get("unit") or 0.0)
    if m is None or strip is None or unit <= 0 or not str(shape.get("mode") or "").startswith("EDIT"):
        return None
    word = (m.group(1) or m.group(2)).lower()
    kind = "VERT" if word.startswith("vert") else word.upper()
    if shape.get("select_mode") == [kind]:
        return None
    w = SELECT_W * unit
    return Hit(Rect(strip.x + SELECT_X[kind] * unit - w / 2, strip.y + (strip.h - w) / 2, w, w),
               f"{'Vertex' if kind == 'VERT' else kind.title()} select")


def first(step: dict, shape: dict, obs) -> Hit | None:
    """Before anything else: the step's own menu path, then the viewport's navigation buttons."""
    text = _words(step)
    if (path := menu_path(text)) and (hit := menu_hit(path, shape, obs)) is not None:
        return hit
    return select_hit(text, shape) or nav_hit(text, shape)


def shortcut(step: dict, shape: dict, obs) -> Hit | None:
    """A keyboard-only step: the menu, or the mode switch, that does what its key does."""
    path = key_path(_words(step))
    if path == ("Tab",):
        return mode_hit(shape, obs)
    return menu_hit(path, shape, obs) if path else None


def active_object(step: dict, shape: dict, obs) -> Hit | None:
    """The last resort of a step that only presses keys ("Press G, then Z, type 1"): the object they act on, where the
    mouse has to be anyway."""
    text = _words(step)
    inside = str(shape.get("mode") or "").startswith("EDIT") and _PART.search(text)
    if not (_PRESS.search(text) or inside):
        return None
    active = shape.get("active")
    hits = [r for name, r in shape.get("objects") or [] if name == active]
    return Hit(hits[0], str(active)) if len(hits) == 1 else None

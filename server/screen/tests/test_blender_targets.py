"""Blender's menus, navigation buttons and shortcuts, on frames recorded from a real Blender 5.3 (Dec 14): its own /ui
reply and what Vision read in its window, misreads included ("vew", "Iop", "Eront", "• Torus")."""
from __future__ import annotations

import json
import time
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

from server.screen import app_target as T
from server.screen import blender_targets as B
from server.screen.types import Block, Rect

FRAMES = json.loads((Path(__file__).parent / "fixtures" / "blender_menus.json").read_text(encoding="utf-8"))
WIN = Rect(0, 33, 1728, 1084)
APP = {"tool": "blender", "label": "Blender"}


def look(name: str, instructions: str, **kw):
    f = FRAMES[name]
    blocks = [Block(t, Rect(x, y, w, h), c, "Blender") for t, x, y, w, h, c in f["blocks"]]
    obs = NS(t=time.time(), app="Blender", blocks=blocks, windows=[NS(app="Blender", rect=WIN)],
             screen=Rect(0, 0, 1728, 1117))
    return T.resolve({"id": "s1", "instructions": instructions}, APP, obs, front="Blender",
                     bridge=lambda: f["ui"], ax_fn=lambda *a, **k: None, **kw)


def centre(t) -> tuple[float, float]:
    return t.rect.x + t.rect.w / 2, t.rect.y + t.rect.h / 2


@pytest.mark.parametrize("frame, label", [("start", "View"), ("view_1", "Viewpoint"), ("view_2", "Front")])
@pytest.mark.parametrize("words", ["Click View, then Viewpoint, then Front.", "Press Numpad 1.",
                                   "Choose View > Viewpoint > Front.", "Press Numpad 1, or choose View > Viewpoint > Front."])
def test_a_menu_path_is_circled_one_click_at_a_time(frame, label, words):
    t = look(frame, words)
    assert (t.label, t.text, t.via) == (label, f"Click {label}", "ocr")


@pytest.mark.parametrize("side, y", [("Top", 388.9), ("Bottom", 409.0), ("Front", 436.6), ("Back", 456.7),
                                     ("Right", 481.8), ("Left", 501.9)])
def test_every_viewpoint_lands_on_its_own_row(side, y):
    t = look("view_2", f"Click View, then Viewpoint, then {side}.")
    assert t.label == side and abs(t.rect.y + 4 - y) < 6


def test_icons_and_unread_items():
    assert look("add_mesh_2", "Click Add, then Mesh, then Torus.").label == "Torus"
    assert look("add_mesh_2", "Press Shift+A, then Mesh, then Cylinder.").label == "Cylinder"
    assert look("add_light_2", "Click Add, then Light, then Area.").label == "Area"


def test_an_item_that_is_not_there_keeps_the_circle_on_its_parent():
    assert look("view_2", "Click View, then Viewpoint, then Sideways.").label == "Viewpoint"
    # "Light" in the Outliner, far from the open menu, is never "Right"
    assert look("view_1", "Click View, then Viewpoint, then Right.").label == "Viewpoint"


@pytest.mark.parametrize("words, label, at", [
    ("Drag the colored balls to orbit.", "Orbit", (1367.5, 193.5)),
    ("Drag the magnifier icon to zoom.", "Zoom", (1395.0, 253.5)),
    ("Drag the hand icon to pan.", "Pan", (1395.0, 283.5))])
def test_the_views_own_buttons(words, label, at):
    t = look("start", words)
    assert t.label == label and all(abs(a - b) < 3 for a, b in zip(centre(t), at))


def test_keys():
    assert look("start", "Press Tab to enter Edit Mode.").label == "Mode menu"
    assert look("start", "Press G, then Z, type 1, press Return.").label == "Cube"
    assert look("start", "Press Shift+A, then Mesh, then Torus.").label == "Add"


def test_a_where_question_is_not_taken_over():
    t = look("start", "Click View, then Viewpoint, then Front.", phrase_list=[T.Phrase("VIEW_3D", "area")])
    assert t.label == "3D Viewport"


@pytest.mark.parametrize("words, path", [
    ("Click Object, then Shade Smooth.", ("Object", "Shade Smooth")),
    ("Click the Add menu, then choose Mesh, then UV Sphere.", ("Add", "Mesh", "UV Sphere")),
    ("Open View and look around.", ()), ("Click the Material tab.", ()), ("Click New, then Base Color.", ()),
    ("Click View, then Align View, then Align Active Camera to View.",
     ("View", "Align View", "Align Active Camera to View")),
    ("Click the mode menu, then choose Edit Mode.", ("Mode", "Edit Mode")),
    ("Click Render, then Render Image.", ("Render", "Render Image"))])
def test_menu_path(words, path):
    assert B.menu_path(words) == path

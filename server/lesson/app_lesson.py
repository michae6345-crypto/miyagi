"""App-based (no-code) lessons: AutoCAD, Blender, Photoshop, Tinkercad... The steps talk about the app, the checks look
at the app.

Michael, Nov 22 ("AutoCAD - Toy Car Creation for 3D Printer"): the drawer said "type along in your editor" for a lesson
done entirely in AutoCAD. A lesson whose title names a desktop or web app (server.workspace.apps.app_in_text) and has
no code (no code file, no run command) is an app lesson:

  - lesson.app = {tool, label}: additive, for the app and the coach
  - "in your editor" / "in VS Code" in a step's title or instructions reads "in AutoCAD"
  - checks look at the screen and the app, never at files: file_* / command_* / output_contains checks go (there is
    no lesson folder or terminal to read; they would gate forever), and a screen check or target with no app gets the
    app's window name ("AutoCAD" matches "AutoCAD 2025")
  - Blender is the one exception (Nov 24): a file_contains on "<name>.scene.json" stays. That file is the scene as the
    engine reads it (blender-addon/dump_scene.py, or the live miyagi bridge), written next to the learner's .blend by
    server/checks/scene_refresh.py, so a check on it grades the model itself, not a file the learner types
  - Spreadsheets are the other (Dec 6): in an Excel or LibreOffice lesson a file_contains on the saved workbook
    ("budget.xlsx", ".xlsm", ".ods") stays. The checks read it cell by cell (server/checks/sheets.py), so it grades
    the cells and formulas themselves; miyagi makes the workbook in the lesson folder and opens it in the app
    (server/orchestrator/open_in_app.py)

Code lessons are never touched, even when their title names an app ("Read Excel files with pandas").
"""
from __future__ import annotations

import re
from pathlib import Path

# code-like apps that app_in_text spots in titles keep their gating checks: Arduino (.ino), Processing (.pde),
# Godot (.gd, .gdshader), OpenSCAD (.scad), shaders, HDL, Flutter, Vue / Svelte...
CODE_FILE = re.compile(r"\.(?:py|ipynb|js|mjs|cjs|ts|tsx|jsx|rs|go|java|kt|kts|c|cc|cpp|h|hpp|cs|rb|php|swift|sh|r|jl|m|"
                       r"html|css|scss|sql|toml|ya?ml|json|ino|pde|gd|gdshader|scad|lua|glsl|hlsl|shader|frag|vert|"
                       r"v|sv|vhdl?|dart|scala|vue|svelte|zig|ex|exs|hs|ml|clj|pl|ps1|bat)$", re.I)
# what an app saves (a drawing, a model, a document): a file_contains check on one doesn't make the lesson a code lesson
APP_DOC = re.compile(r"\.(?:dwg|dxf|blend|psd|ai|indd|fig|sketch|skp|f3d|fcstd|stl|obj|3mf|step|stp|xlsx?|xlsm|ods|docx?|pptx?|key|"
                     r"numbers|pages|pdf|png|jpe?g|gif|svg|mp4|mov|wav|mp3|als|logicx|band|prproj|aep|kra|xcf)$", re.I)
# the scene dump the engine writes next to a .blend (mug.blend -> mug.scene.json): app state, never code the learner types
SCENE_DUMP = re.compile(r"\.scene\.json$", re.I)
# a workbook the checks read cell by cell (server/checks/sheets.py): app state too, in the apps that save one
SHEET_FILE = re.compile(r"\.(?:xlsx|xlsm|ods)$", re.I)
SHEET_APPS = frozenset({"excel", "libreoffice"})
FILE_CHECKS = frozenset({"file_exists", "file_contains", "command_exit_ok", "output_contains"})
_EDITOR = re.compile(r"\b(?:in|into|inside)\s+(?:your|the)\s+(?:code\s+)?editor\b|\b(?:in|into)\s+VS\s*Code\b", re.I)
_TYPE_ALONG = re.compile(r"\btype along\b", re.I)
# a title that is about code even when it names an app ("Automate Excel with Python openpyxl"): used where there are no
# steps yet to read (builder.provisional_graph's placeholder, before preflight's style is known)
CODE_TITLE = re.compile(r"\b(?:python|javascript|typescript|java|rust|golang|vba|pandas|openpyxl|numpy|"
                        r"script(?:s|ing)?|cod(?:e|ing)|program(?:ming)?|api|sdk|macro(?:s)?)\b", re.I)


def _apps():
    from server.workspace import apps

    return apps


def work_app(graph: dict) -> str | None:
    """The app the lesson's (or its video's) title names, else None. A text lesson ("Just teach me", mode "lesson",
    no video) is built from its goal, so the goal counts too (Dec 6: the catalog's "Teach a complete beginner Excel on
    a Mac..." builds a lesson titled "Enter a budget in cells and ranges"). A video lesson's goal never counts: it is
    what the learner typed, not what the video does."""
    les = graph.get("lesson") or {}
    titles = [str(les.get("title") or "")] + [str(s.get("title") or "") for s in graph.get("sources") or [] if isinstance(s, dict)]
    if les.get("mode") == "lesson":
        titles.append(str(les.get("goal") or ""))
    for t in titles:
        if app := _apps().app_in_text(t):
            return app
    return None


def app_state_file(f) -> bool:
    """Dec 6: a file whose check reads an app's state, not code the learner types: a live state file the engine writes
    (docker-state.txt, arduino-build.txt, browser-state.txt, figma-state.txt) or a saved app file a reader turns into
    a view (a .psd's layers, a video project's timeline, an exported .mp4, a Unity / Godot scene, an Xcode project:
    server/checks/app_files.py). Kept in app lessons like Blender's scene dump."""
    f = str(f or "").strip()
    if not f:
        return False
    try:
        from server.checks import app_files

        return app_files.is_state_file(f) or (app_files.reader_for(f) is not None and not CODE_FILE.search(f))
    except Exception:  # noqa: BLE001
        return False


def _code_file(f) -> bool:
    """A file the learner writes code in (app.py, settings.json), never a scene dump (mug.scene.json)."""
    f = str(f or "").strip()
    return bool(CODE_FILE.search(f)) and not SCENE_DUMP.search(f)


def has_code(graph: dict) -> bool:
    """Does any step write or run code (a code file anywhere, a run command, a file a file_contains check reads)?
    A check on a scene dump (mug.scene.json) reads the app's scene, so it is no code."""
    for st in graph.get("steps") or []:
        if not isinstance(st, dict):
            continue
        if str(st.get("run_command") or "").strip():
            return True
        files = [st.get("file")] + [x.get("file") for x in (st.get("checks") or []) + (st.get("targets") or [])
                                    + (st.get("precision_checks") or []) if isinstance(x, dict)]
        if any(_code_file(f) for f in files):
            return True
        # a file whose text a check reads is one the learner edits (notes.txt, a G-code file...): never stripped
        for c in (st.get("checks") or []) + (st.get("precision_checks") or []):
            f = str((c.get("file") or st.get("file") or "") if isinstance(c, dict) else "").strip()
            if f and c.get("type") == "file_contains" and not APP_DOC.search(f) and not SCENE_DUMP.search(f) \
                    and not app_state_file(f):
                return True
    return False


def app_words(text: str, label: str) -> str:
    """'Type along in your editor' -> 'Follow along in AutoCAD'."""
    out = _EDITOR.sub(lambda m: ("In " if m.group(0)[0].isupper() else "in ") + label, text or "")
    return _TYPE_ALONG.sub(lambda m: "Follow along" if m.group(0)[0].isupper() else "follow along", out)


def _kept(c, app: str) -> bool:
    """Does an app lesson keep this check? Everything but file / command / output checks, and in Blender a
    file_contains on the scene dump too (the engine keeps mug.scene.json fresh, see the module doc), unless it can never
    match a real dump (scene_check_problem)."""
    if not isinstance(c, dict) or c.get("type") not in FILE_CHECKS:
        return True
    f = str(c.get("file") or "").strip()
    if c.get("type") != "file_contains":
        return False
    if app == "blender" and SCENE_DUMP.search(f):
        return scene_check_problem(c) is None
    return (app in SHEET_APPS and bool(SHEET_FILE.search(f))) \
        or app_state_file(f)  # Dec 6: a PSD's layers, a video timeline, figma-state.txt ... (app_state_file)


# Dec 14 (first real Blender text-lesson build, "Make a donut in Blender"): 2 of its 13 scene checks could never pass.
# "material_slots":\s*[1-9] (material_slots is a list of slots) and "faces":\s*512 (a default torus has 576 faces; the
# guide now says never to pin a count, but an exact count is a fair check after an edit, so only the guide says it).
# The value shape of each key the dump writes ("dump_scene.py 1", blender-addon/miyagi_bridge/scene_dump.py), so a
# pattern that compares a key to the wrong kind of value is dropped; keys not listed here (camera, world, parent: a name
# or null) are never judged.
DUMP_SHAPES: dict[str, str] = {
    **dict.fromkeys(("objects", "modifiers", "materials", "material_slots", "constraints", "uv_layers", "location",
                     "rotation_deg", "scale", "dimensions", "base_color", "emission_color", "keyframes", "fcurves",
                     "interpolation", "nodes", "links", "lights", "cameras", "images", "resolution", "users",
                     "in_view", "selected", "select_mode"), "list"),
    **dict.fromkeys(("verts", "edges", "faces", "islands", "seams", "levels", "render_levels", "width", "segments",
                     "thickness", "count", "energy", "lens", "fps", "fps_base", "frame_start", "frame_end",
                     "frame_current", "roughness", "metallic", "ior", "transmission_weight", "emission_strength",
                     "coverage", "overlapping_islands", "slot", "index"), "number"),
    **dict.fromkeys(("smooth", "use_nodes", "hide_viewport", "show_viewport", "show_render", "is_dirty",
                     "orbited", "panned", "zoomed", "framed"), "bool"),
    **dict.fromkeys(("name", "type", "unit_system", "engine", "file_format", "data_path", "from_socket",
                     "to_socket", "perspective", "mode"), "str"),
}
_KEY_VALUE = re.compile(r'"(\w+)"(?:\\s[*+?]?|\s)*:(?:\\s[*+?]?|\s)*')
_SHAPE_START = (("list", re.compile(r"\\\[")), ("obj", re.compile(r"\\\{")), ("str", re.compile(r'\\?"')),
                ("bool", re.compile(r"\(?(?:\?:)?(?:true|false)\b")),
                ("number", re.compile(r"\(?(?:\?:)?(?:-|\\-|\\d|\[\^?(?:\\d|\d)|\d)")))  # 2, \d, [1-9], [\d.]


def _value_shape(rest: str) -> str | None:
    """The kind of JSON value a pattern expects at its start ("list", "obj", "str", "bool", "number"), else None."""
    return next((shape for shape, rx in _SHAPE_START if rx.match(rest)), None)


def scene_check_problem(c) -> str | None:
    """Why a file_contains on a Blender scene dump can never pass for any learner, else None: it compares a key to the
    wrong kind of value ("material_slots" is a list, never a number)."""
    pattern = str((c or {}).get("pattern") or "") if isinstance(c, dict) else ""
    for m in _KEY_VALUE.finditer(pattern):
        key, want = m.group(1), DUMP_SHAPES.get(m.group(1))
        got = _value_shape(pattern[m.end():])
        if want is None or got is None:
            continue
        if got != want:
            return f'"{key}" is a {want} in the scene dump, never a {got}'
    return None


# Apps whose lessons are written in code (a sketch, a script, a model file): a text lesson in one of them keeps the code
# builder (code in every step). Every other app app_in_text finds is a GUI app (Blender, Excel, Figma, FreeCAD...).
CODE_APPS = frozenset({"arduino-ide", "godot", "openscad", "matlab", "unity"})


def gui_app(text: str) -> str | None:
    """Dec 6 (Michael's "Blender viewport" text lesson failed with "no code"): the GUI app a "Just teach me" goal is
    done in, else None. The goal names the app ("Teach a complete beginner the Blender viewport"), it is not a code
    app (CODE_APPS) and the goal is not about code ("Automate Excel with Python openpyxl" stays a code lesson)."""
    t = str(text or "")
    app = work_app({"lesson": {"title": "", "goal": t, "mode": "lesson"}})
    if not app or app in CODE_APPS or CODE_TITLE.search(t):
        return None
    return app


def gradable(c, app: str) -> bool:
    """Can a check in an app lesson grade the step? It says what passes (a pattern), and adapt keeps it: a screen
    check, or a file_contains on the app's own state (a Blender scene dump, a workbook, an app state file)."""
    return isinstance(c, dict) and bool(str(c.get("pattern") or "").strip()) and _kept(c, app)


def adapt(graph: dict, *, force: bool = False) -> dict:
    """In place for an app lesson (see the module doc); any other lesson is returned untouched. force: the lesson was
    already judged an app lesson (its step 1 went out as one, builder first-step path): its code check is not redone."""
    app = work_app(graph)
    if not app or (has_code(graph) and not force):
        return graph
    apps = _apps()
    label = apps.label(app)
    window = (apps.process_names(app) or [label])[0]
    web = app in apps.WEB_APPS
    graph.setdefault("lesson", {})["app"] = {"tool": app, "label": label}
    for st in graph.get("steps") or []:
        if not isinstance(st, dict):
            continue
        for k in ("title", "instructions"):
            if isinstance(st.get(k), str):
                st[k] = app_words(st[k], label)
        for key in ("checks", "precision_checks"):
            if isinstance(st.get(key), list):
                st[key] = [c for c in st[key] if _kept(c, app)]
        if app == "blender" or app in SHEET_APPS:
            simplify_blender_step(st)
        if web:
            continue  # a web app runs in whichever browser the learner has: no window name to pin
        for x in (st.get("checks") or []) + (st.get("targets") or []):
            if isinstance(x, dict) and str(x.get("type") or "screen").startswith("screen") and not x.get("app"):
                x["app"] = window
    return graph


# How to grade a Blender step from the scene (Nov 24). The engine keeps "<name>.scene.json" next to the learner's
# "<name>.blend" (server/checks/scene_refresh.py: the live miyagi bridge, else a headless Blender dump after a save),
# written by blender-addon/dump_scene.py as JSON with indent 1 and a fixed key order (format "dump_scene.py 1"). It
# starts with a newline: it follows STACK_GUIDE in the step prompt (claude.STEP_HEAD).
SCENE_GUIDE = r"""
Blender lessons: grade the model itself from its scene dump. The engine writes "<name>.scene.json" next to the
learner's "<name>.blend" whenever the scene changes or is saved (JSON, indent 1, keys always in this order):
  scene {name, unit_system, frame_start, frame_end, fps, render {engine, resolution, file_format, filepath, ffmpeg},
  fps_base, frame_current, camera}; objects[] {name, type, location, rotation_deg, scale, dimensions, parent,
  hide_viewport, mesh {verts, edges, faces, smooth, islands, seams, uv_layers}, modifiers[] {name, type, then levels /
  render_levels / width / segments / thickness / count by type, show_viewport, show_render}, materials,
  material_slots[] {slot, name, material, faces}, constraints, animation {action, fcurves[] {data_path, index,
  keyframes, interpolation}}};
  materials[] {name, users, principled {base_color, roughness, metallic, ior, transmission_weight, emission_color,
  emission_strength}, use_nodes, nodes[] {name, type, inputs}, links[] {from, from_socket, to, to_socket}};
  lights[] {name, type, energy}; camera {name, lens, in_view}; cameras; world; images.
  mode ("OBJECT", "EDIT_MESH"); active: the active object's name; selected: names; select_mode: "VERT" / "EDGE" /
  "FACE"; picked {verts, edges, faces} (how many are selected, only in Edit Mode); view {axis ("FRONT", "RIGHT", "TOP", "BACK", "LEFT", "BOTTOM", "CAMERA", "USER"), perspective ("ORTHO",
  "PERSP", "CAMERA"), orbited, panned, zoomed, framed (true once the learner did it)}.
  rotation_deg is in degrees; fcurve keyframes are [frame, value] pairs with raw values (radians for
  rotation_euler); floats carry up to 6 decimals; colours are [r, g, b, a].
- One scene file per lesson: miyagi opens "<stem>.blend" from the lesson folder in the learner's Blender and reads
  the live scene, so no check waits on a save. Pick one stem (e.g. "donut") and use it in every step. Never make
  saving a step of its own and never ask for File > Save As somewhere else.
- A step that changes the scene: set the step's "file" to the learner's .blend (e.g. "donut.blend") and add one
  file_contains check per scene fact on "<stem of that .blend>.scene.json" (e.g. "donut.scene.json"). These go in
  the step's `checks`, NOT precision_checks: the engine refreshes the dump from the live scene, so they grade in any
  setup like a screen check. Every other file / command check stays out of `checks`.
- Looking around is graded on `view`, never on the screen: "orbited":\s*true, "panned":\s*true, "zoomed":\s*true,
  "axis":\s*"FRONT", "framed":\s*true. Edit Mode is "mode":\s*"EDIT_MESH", leaving it "mode":\s*"OBJECT", face select
  "select_mode":\s*\[\s*"FACE". Clicking one corner / edge / face is "picked":\s*\{\s*"verts":\s*1\b /
  "edges":\s*1\b / "faces":\s*1\b (Edit Mode starts with everything picked). "framed" is View > Frame Selected only;
  nothing records Frame All, so it is never a step.
- A check must FAIL until the learner does the step. The scene starts with a selected Cube, a Camera, a Light and a
  material, in Object Mode, so "type":\s*"MESH", "name":\s*"Cube", "type":\s*"CAMERA" or "Edit Mode" on a step
  inside Edit Mode pass before they start. Check what is new: the new object's name, a changed number.
- Short regexes with \s* that pass for ANY learner's names: "type":\s*"SUBSURF", "levels":\s*2\b,
  "smooth":\s*true, "type":\s*"SOLIDIFY", "frame_end":\s*96\b, "to_socket":\s*"Base Color". Names only the demo
  uses (its object and material names, exact colours) go in precision_checks.
- Render engine: match BLENDER_EEVEE\w* or CYCLES, never a longer engine name.
- Never pin a mesh's verts / edges / faces count (it depends on the primitive's options): check the object's type,
  name or a modifier. A list key (materials, material_slots, modifiers, scale...) is never compared to a number: to
  ask for a material on an object, match "materials":\s*\[\s*" (a list holding a name).
- A step with a scene check gets no screen_contains check: the scene already proves it (the engine drops them).
- Opening a menu is part of the step that uses it ("Shift+A > Mesh > Torus" is one step, graded by the torus).
- A UI-only step (a tab or panel shown, nothing in the scene changes) keeps screen_contains with app "Blender" on
  text that stays on screen once it is open (a tab's own panel titles, not a menu that closes)."""


# The words of a Blender step (Dec 14, Michael: "this is extremely confusing, why does it tell me to press Numpad?").
# miyagi circles each thing named, in order (server/screen/blender_targets.py reads exactly these forms).
BLENDER_WORDS = """Write every Blender step for a laptop with a trackpad: no number pad, no middle mouse button, no
mouse wheel. Never write "Numpad", "middle mouse" or "scroll wheel" anywhere, hints included.
- A step that has a menu says the clicks in order, by their exact names: "Click View, then Viewpoint, then Front.",
  "Click Add, then Mesh, then Torus.", "Click Object, then Shade Smooth.", "Click View, then Frame Selected." Never
  give the shortcut instead; a hint may name it.
- Looking around uses Blender's own buttons at the top right of the view: "Drag the colored balls to orbit.", "Drag the
  hand icon to pan.", "Drag the magnifier icon to zoom."
- A button or tab: "Click the Material tab.", "Click Add Modifier."
- A key only when Blender has no menu for it (moving, scaling or extruding by a number): one key idea per step, said
  plainly: "Press G, then Z, type 1, press Return."
- Blender opens with a cube already selected, a camera and a light. Never ask for what is already true, and never
  make "select the cube" a step of its own."""


# A default Blender scene's live dump: what is already true before step 1 (recorded from Blender 5.3).
_FACTORY = Path(__file__).with_name("blender_factory_scene.json")
_NO_SUCH_KEY = re.compile(r"\bnum\s?pad\b|\bmiddle[\s-]+mouse\b|\bmiddle[\s-]+button\b|\bscroll\s+wheel\b|"
                          r"\bmouse\s+wheel\b|\bwheel\b|\bMMB\b", re.I)
_RESTS = re.compile(r'"mode\\?":')  # back to Object Mode is the factory state, and a fair last step


def factory_scene() -> str:
    try:
        return _FACTORY.read_text(encoding="utf-8")
    except OSError:
        return ""


def already_true(checks) -> bool:
    """Every check of a Blender step passes on the scene Blender opens with: the step would pass untouched."""
    cs = [c for c in checks or [] if isinstance(c, dict)]
    scene = factory_scene()
    if not cs or not scene or not all(is_scene_check(c) for c in cs) or any(
            _RESTS.search(str(c.get("pattern"))) for c in cs):
        return False
    try:
        return all(re.search(str(c.get("pattern") or ""), scene) for c in cs)
    except re.error:
        return False


def blender_draft_problem(step: dict) -> str | None:
    """What to tell the writer about a Blender step's draft, once: keys a laptop does not have, or checks that pass
    before the learner does anything. None: fine."""
    if already_true(step.get("checks")):
        return ("every check already passes on the scene Blender opens with (a selected Cube, a Camera, a Light, a "
                "material, Object Mode): check what is NEW after this step")
    words = " ".join(str(x) for k in ("hints", "common_mistakes") for x in step.get(k) or [])
    if _NO_SUCH_KEY.search(words):
        return "it mentions the number pad, the middle mouse button or a wheel: name the menu or on-screen button"
    return None


def plain_blender_step(st: dict) -> dict:
    """In place: a Blender step's action in clicks miyagi can circle. "Press Numpad 1" -> "Click View, then Viewpoint,
    then Front."; a hint or mistake that needs a key or button a laptop does not have goes."""
    from server.screen import blender_targets

    text = str(st.get("instructions") or "")
    if _NO_SUCH_KEY.search(text):
        path = blender_targets.menu_path(text) or blender_targets.key_path(text)
        nav = blender_targets.nav_kind(text + " " + str(st.get("title") or ""))
        if len(path) > 1:
            st["instructions"] = "Click " + ", then ".join(path) + "."
        elif nav:
            st["instructions"] = {"orbit": "Drag the colored balls at the top right to orbit.",
                                  "pan": "Drag the hand icon at the top right to pan.",
                                  "zoom": "Drag the magnifier icon at the top right to zoom."}[nav]
    for k in ("hints", "common_mistakes"):
        if isinstance(st.get(k), list):
            st[k] = [h for h in st[k] if not _NO_SUCH_KEY.search(str(h))]
    return st


def is_scene_check(c) -> bool:
    """A file_contains check on app state the engine reads for itself: a Blender scene dump ("donut.scene.json") or a
    saved workbook ("budget.xlsx", read cell by cell). Such a check grades in any setup, so it may gate (`checks`)."""
    if not isinstance(c, dict) or c.get("type") != "file_contains":
        return False
    f = str(c.get("file") or "").strip()
    return bool(SCENE_DUMP.search(f) or SHEET_FILE.search(f))


def is_sheet_check(c) -> bool:
    """A file_contains check on a saved workbook ("budget.xlsx", ".xlsm", ".ods")."""
    return isinstance(c, dict) and c.get("type") == "file_contains" and bool(SHEET_FILE.search(str(c.get("file") or "").strip()))


def _check_key(c: dict) -> str:
    """Two checks are the same when everything but their id and label is (type, file, app, pattern, metric, ...)."""
    import json

    return json.dumps({k: v for k, v in c.items() if k not in ("id", "label")}, sort_keys=True, default=str)


def simplify_blender_step(st: dict) -> dict:
    """Michael, Nov 28 ("remove unnecessary checks"): a Blender step's gate keeps only what proves the learner did it.

      - a step with a scene check (file_contains on "<stem>.scene.json") loses its screen_* checks: the scene from the
        bridge already proves the step, and OCR on Blender's small UI text (a collapsed panel, a scrolled modifier
        stack, a menu closed once used) only blocks a learner who did the work. All gate checks must pass, so a
        screen check there can only hold the step back, never pass it alone.
      - the same check twice (everything but its id and label) counts once.
      - a UI-only step (no scene check: "Open the Modifier tab") keeps its screen checks: they are its only proof.
      - precision_checks are untouched: in screen mode they are never evaluated, in precision mode they are an extra
        route to green (evaluator.evaluate_gate), so they never block.

    In place, idempotent (adapt runs on every lesson load); -> the step."""
    for key in ("checks", "precision_checks"):
        cs = st.get(key)
        if not isinstance(cs, list):
            continue
        seen: set = set()
        out = []
        for c in cs:
            if isinstance(c, dict):
                k = _check_key(c)
                if k in seen:
                    continue
                seen.add(k)
            out.append(c)
        st[key] = out
    checks = st.get("checks")
    if isinstance(checks, list) and any(is_scene_check(c) for c in checks):
        st["checks"] = [c for c in checks if not (isinstance(c, dict) and str(c.get("type") or "").startswith("screen"))]
    return st


# How to grade a spreadsheet step from the saved workbook (Dec 6). It starts with a newline, like SCENE_GUIDE.
SHEET_GUIDE = r"""
Spreadsheet lessons (Excel, LibreOffice Calc): grade the workbook itself. miyagi makes "<name>.xlsx" in the lesson
folder and opens it in the learner's app; the checks read the SAVED file cell by cell as this text:
  # sheet Budget (A1:E14)
  row 1: Item | Category | Planned | Actual
  A1: Item
  C2: 1200
  E2: =C2-D2 -> 0
  E14: =SUM(E2:E13) -> 35.5
  One "# sheet <name> (<range>)" line per sheet, one "row <n>:" line per non-empty row (cells joined by " | "), one
  "<ref>: <value>" line per non-empty cell. A formula cell reads "<ref>: =<FORMULA> -> <value>", in Excel's spelling
  with its "=" and upper-case function names. Numbers are short (1200, 0.25, never 1200.0). Dates read as ISO
  dates ("2024-01-31", or "2024-01-31 09:30" with a time), however the cell formats them. A formula filled down
  reads in every cell it fills.
- One workbook per lesson: pick one name (e.g. "budget.xlsx") and use it in every step. Set the step's "file" to it.
- Each step that changes cells ends its instructions with "Save the workbook." (the checks read the saved file).
  Never make saving a step of its own and never ask for Save As somewhere else.
- A step that changes cells: one file_contains check per fact on that workbook, in the step's `checks` (NOT
  precision_checks). Short regexes with \s* that pass for ANY learner's data: "^A1:\s*Item$", "^row 1: Item \|
  Category", "^E\d+:\s*=C\d+-D\d+", "=SUM\(E2:E1[0-9]\)", "^# sheet Summary\b", "=VLOOKUP\(". Never a value only the
  video's data has (put those in precision_checks).
- A step with a workbook check gets no screen_contains check: the saved cells already prove it (the engine drops them).
- A UI-only step (a ribbon tab or a dialog, nothing in the cells changes) keeps screen_contains with app "Excel"
  on text that stays on screen once it is open."""


# How to grade a Godot step from the saved project (Dec 6, server/checks/godot.py). Starts with a newline too.
GODOT_GUIDE = r"""
Godot lessons: grade the saved project. miyagi opens the lesson folder in Godot as the project (project.godot), so the
learner's scenes (.tscn), resources (.tres) and scripts (.gd) are files in the lesson folder. A check on a .tscn or
project.godot reads the raw file AND a resolved view of it:
  node Main/Player: CharacterBody2D            (every node: its full path from the root, and its type)
  Main/Player.script = res://player.gd         (a node's properties, ExtResource ids resolved to paths)
  Main/Player.position = Vector2(100, 200)
  node Main/Enemy: instance of res://enemy.tscn
  connection Main/Button.pressed -> Main._on_button_pressed
  main scene: res://main.tscn                  (project.godot; also "project name: <name>", "input action: jump",
                                                "autoload Global: res://global.gd")
- A step that adds or changes nodes ends with "Save the scene (Ctrl+S / Cmd+S)." and gets file_contains checks on
  the scene, in `checks`: "^node \S*Player: CharacterBody2D$", "Player\.script = res://player\.gd",
  "connection .*\.pressed -> .*_on_.*_pressed". A script step checks the .gd file's code as usual.
- Node paths start at the scene's root node; match the end of the path ("\S*/Sprite2D: Sprite2D") when the root's
  name is the learner's choice. Never a position or value only the video's layout has (precision_checks)."""

# How to grade a Docker step from the engine's real state (Dec 6, server/workspace/docker_state.py).
DOCKER_GUIDE = r"""
Docker lessons: grade Docker's real state. A file_contains check on "docker-state.txt" reads what the local Docker
Engine has now (miyagi writes the file fresh before the check reads it):
  docker: running (engine 27.3.1)               ("docker: not running" when Docker Desktop is closed)
  container web: running, image nginx:latest, Up 3 minutes, ports 8080->80/tcp
  container job: exited (1), image alpine:3.20, Exited (1) 2 minutes ago
  compose shop: service db (container shop-db-1, running), service web (container shop-web-1, running)
  image nginx:latest
  volume pgdata
  network shop_default (bridge)
- A step that starts, builds, stops or removes something gets one file_contains check on "docker-state.txt" per fact,
  in `checks`: "^docker: running", "^container \S+: running, image nginx", "ports 8080->80/tcp",
  "^image my-app:latest$", "^compose \S+: .*service web \(.*running\)", "^volume pgdata$". A removed container:
  screen_absent is wrong here; use a pattern on what remains. Container names are the learner's unless the step
  sets one with --name; match the image or the port instead."""


ARDUINO_GUIDE = r"""
Arduino lessons: the sketch is code (checks read "<Name>.ino" as usual; miyagi keeps it in "<Name>/<Name>.ino", Arduino's
rule, and a check may name it bare). Whether it builds: a file_contains check on "arduino-build.txt" reads arduino-cli's
compile of the lesson's sketch, fresh before the check reads it:
  arduino-cli: 1.1.1
  sketch Blink: Blink/Blink.ino
  board: arduino:avr:uno
  build: ok                                     ("build: failed", then "error: Blink.ino:5:3: error: ...")
  program storage: 924 bytes (2%)
- A step that changes the sketch gets its code checks on the .ino AND "^build: ok$" on arduino-build.txt, in `checks`.
  Nothing is uploaded to a board: a step about the LED blinking on the board stays a screen / learner-confirmed step."""

FIGMA_GUIDE = r"""
Figma lessons: grade the design itself. The learner runs the miyagi plugin in Figma (Plugins > Development > miyagi);
a file_contains check on "figma-state.txt" reads the current page, fresh:
  figma: file "Landing page", page "Page 1"     ("figma: not connected ..." until the plugin runs)
  frame Home: 1440 x 1024 at (0, 0), fill #FFFFFF, auto layout vertical, gap 24, padding 32
  Home/Header/Title: text "Welcome" Inter Bold 32, 180 x 38 at (24, 21), fill #FFFFFF
  Home/Button: instance of Button/Primary 120 x 40 at (32, 136), corner radius 8
  Home/Logo: rectangle 40 x 40 at (0, 0), fill #FF5A5F, hidden
- Step 1 of every Figma lesson asks the learner to run the miyagi plugin; its check is "^figma: file ".
- A step that changes the design: file_contains checks on figma-state.txt in `checks`, short regexes on what any
  learner's version has: "^frame \S+: .*auto layout vertical", ": text \"[^\"]+\" Inter", "instance of Button",
  "corner radius 8". Layer names are the learner's unless the step names them."""

BROWSER_GUIDE = r"""
Web pages: a file_contains check on "browser-state.txt" reads the learner's page in miyagi's own Chrome (localhost and
file pages only), fresh: "page 1: http://localhost:5173/ \"My App\" (complete)", "page 1 element: button#save.primary
\"Save\"", "page 1 text: ...", "page 1 console error: Uncaught TypeError: ... (app.js:12)", "page 1 errors: none". Use it
for what the page shows and its console: "^page \d+ element: h1 \"Welcome\"", "^page \d+ errors: none$". These go in
`precision_checks`, never `checks`: they read only miyagi's own Chrome (the setup card's Open in Chrome), and a learner
using their usual browser must never be blocked by them."""

_WEB = re.compile(r"\b(html|css|javascript|react|vue|svelte|web ?page|website|front.?end|dom)\b", re.I)

# Readers built and tested but not live for learners yet: a lesson is only told to write checks against them once
# what feeds them ships (MIYAGI_LIVE_READERS="name,..." turns one on for development). Dec 6: Figma (the plugin ships
# with the engine and installs to ~/.miyagi/figma-plugin) and the browser (Open in Chrome) are live; none is held back.
NOT_LIVE_YET: frozenset[str] = frozenset()


def live_reader(name: str) -> bool:
    import os

    on = {x.strip() for x in os.environ.get("MIYAGI_LIVE_READERS", "").split(",") if x.strip()}
    return name not in NOT_LIVE_YET or name in on


_DOCKER = re.compile(r"\bdocker\b", re.I)
_FIGMA = re.compile(r"\bfigma\b", re.I)
_ARDUINO = re.compile(r"\barduino\b", re.I)


def scene_guide(title: str) -> str:
    """The check-writing block for the step prompt: Blender's when the lesson title names Blender, the spreadsheet one
    when it names Excel or LibreOffice, Godot's for Godot, Docker's for Docker, else ""."""
    app = work_app({"lesson": {"title": str(title or "")}})
    if app == "blender":
        return SCENE_GUIDE
    if app in SHEET_APPS:
        return SHEET_GUIDE
    if app == "godot":
        return GODOT_GUIDE
    t = str(title or "")
    if app in ("arduino-ide", "arduino") or _ARDUINO.search(t):
        return ARDUINO_GUIDE
    if (app == "figma" or _FIGMA.search(t)) and live_reader("figma"):
        return FIGMA_GUIDE
    if (g := extra_guide(t) or (DOCKER_GUIDE if _DOCKER.search(t) else "")):
        return g
    return BROWSER_GUIDE if _WEB.search(t) and live_reader("browser") else ""


def extra_guide(title: str) -> str:
    """Guides for the saved-file readers (Unity, Xcode, Photoshop, video editors): app_guides.guide_for(title)."""
    try:
        from server.lesson import app_guides

        return app_guides.guide_for(title)
    except Exception:  # noqa: BLE001
        return ""


def _blender_step(st) -> bool:
    """A step that works in Blender: its file is a .blend, or a check reads a scene dump, or a check or target is
    scoped to the Blender window."""
    if not isinstance(st, dict):
        return False
    if str(st.get("file") or "").strip().lower().endswith(".blend"):
        return True
    for x in (st.get("checks") or []) + (st.get("precision_checks") or []) + (st.get("targets") or []):
        if not isinstance(x, dict):
            continue
        if SCENE_DUMP.search(str(x.get("file") or "").strip()) or str(x.get("app") or "").strip().lower().startswith("blender"):
            return True
    return False


def _sheet_step(st) -> bool:
    """A step that works in a spreadsheet app: its file is a workbook, or a check reads one, or a check or target is
    scoped to the Excel / LibreOffice window."""
    if not isinstance(st, dict):
        return False
    if SHEET_FILE.search(str(st.get("file") or "").strip()):
        return True
    for x in (st.get("checks") or []) + (st.get("precision_checks") or []) + (st.get("targets") or []):
        if not isinstance(x, dict):
            continue
        if is_sheet_check(x) or str(x.get("app") or "").strip().lower().startswith(("excel", "microsoft excel", "libreoffice")):
            return True
    return False


def state_lesson(text: str, steps=()) -> str | None:
    """"blender" / "sheet" when the lesson is graded from app state the engine reads (see scene_lesson), else None."""
    app = work_app({"lesson": {"title": str(text or "")}})
    if app == "blender" or any(_blender_step(st) for st in steps or []):
        return "blender"
    if app in SHEET_APPS or any(_sheet_step(st) for st in steps or []):
        return "sheet"
    return None


def scene_lesson(text: str, steps=()) -> bool:
    """Is this a Blender lesson? Its title (or the learner's goal) names Blender, or one of its steps works in
    Blender (see _blender_step). Used where only the goal and the draft steps are at hand (the adapt pass)."""
    return state_lesson(text, steps) == "blender"


def _app_phrase(names: list[str]) -> re.Pattern:
    """"in AutoCAD" / "open Autodesk AutoCAD 2025" for any of the app's names (the verb or preposition is kept)."""
    alts = "|".join(re.escape(n) for n in sorted(names, key=len, reverse=True))
    return re.compile(rf"\b(in|into|inside|within|open|launch|start|switch to)\s+(?:Autodesk\s+|Adobe\s+|Microsoft\s+)?"
                      rf"(?:{alts})(?:\s+(?:LT|20\d\d))?\b", re.I)


def repin(graph: dict, tool: str, window: str | None, label: str | None) -> bool:
    """The learner works in another app than the one the lesson names (Nov 22: FreeCAD for AutoCAD), or said "I have
    it" while this Mac shows no such app (a VM, a school machine). Screen checks and targets that adapt (or the model)
    pinned to the lesson's app ("AutoCAD") would wait forever, so they move to `window` ("FreeCAD"), or lose the pin
    when there is no window name to give (a web alternative, an unfound "I have it"): the judge and "Can I move on?"
    decide. With `label`, step copy "in AutoCAD" reads "in FreeCAD". In place, idempotent; -> True when anything
    changed. Code lessons are never touched."""
    if not tool or has_code(graph):
        return False
    apps = _apps()
    names = [n for n in dict.fromkeys([apps.label(tool), *apps.process_names(tool)]) if len(n) >= 3]
    if not names:
        return False
    low = [n.lower() for n in names]
    phrase = _app_phrase(names) if label else None
    changed = False
    for st in graph.get("steps") or []:
        if not isinstance(st, dict):
            continue
        for x in (st.get("checks") or []) + (st.get("precision_checks") or []) + (st.get("targets") or []):
            a = x.get("app") if isinstance(x, dict) else None
            if not isinstance(a, str) or not any(n in a.lower() for n in low):
                continue
            if window:
                x["app"] = window
            else:
                x.pop("app")
            changed = True
        if phrase is not None:
            for k in ("title", "instructions"):
                if isinstance(st.get(k), str) and (new := phrase.sub(lambda m: f"{m.group(1)} {label}", st[k])) != st[k]:
                    st[k] = new
                    changed = True
    les = graph.get("lesson") or {}
    if isinstance(les.get("app"), dict) and les["app"].get("tool") == tool and label and les["app"].get("using") != label:
        les["app"]["using"] = label  # additive: the coach sees which app the learner really uses
        changed = True
    return changed


def alternative_window(alt_tool: str) -> str | None:
    """The window name a free desktop alternative shows ("FreeCAD", "Blender"); None for a web app or an app whose
    window name we don't know (its checks then go unpinned)."""
    apps = _apps()
    if alt_tool in apps.FREE_APPS:
        return (apps.process_names(alt_tool) or [None])[0]
    from server.workspace import setup as S

    cat = S.CATALOG.get(alt_tool) or {}
    return cat.get("app") if cat.get("kind") == "app" else None

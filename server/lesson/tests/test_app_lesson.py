"""App-based (no-code) lessons talk about the app and check the app (Nov 22, Michael's AutoCAD lesson: the drawer said
"Watch 0:00-5:00 and type along in your editor" for a lesson done entirely in AutoCAD)."""

from __future__ import annotations

import copy
import json
from pathlib import Path

from server.lesson import app_lesson, builder

FIX = Path(__file__).resolve().parents[2] / "workspace" / "tests" / "fixtures"


def autocad() -> dict:
    return json.loads((FIX / "autocad_toy_car.json").read_text(encoding="utf-8"))


def test_autocad_steps_talk_about_autocad_and_check_the_app_not_files():
    g = app_lesson.adapt(autocad())
    assert g["lesson"]["app"] == {"tool": "autocad", "label": "AutoCAD"}
    s1, s2, s3 = g["steps"]
    assert s1["instructions"] == "Follow along in AutoCAD: draw the side profile of the car with LINE and ARC."
    assert s2["title"] == "Extrude the body in AutoCAD" and s2["instructions"].startswith("In AutoCAD, extrude")
    text = json.dumps(g["steps"]).lower()
    assert "editor" not in text and "vs code" not in text
    types = [c["type"] for s in g["steps"] for c in s["checks"]]
    assert types == ["screen_contains", "screen_contains", "screen_contains"]  # file / command checks gone
    assert all(c["app"] == "AutoCAD" for s in g["steps"] for c in s["checks"])
    assert s1["targets"][0]["app"] == "AutoCAD"


def test_normalize_checks_adapts_app_lessons():
    g = builder.normalize_checks(autocad(), set())
    assert g["lesson"]["app"]["tool"] == "autocad" and not any(c["type"] == "file_exists" for c in g["steps"][0]["checks"])


def test_code_lessons_are_never_touched_even_when_the_title_names_an_app():
    g = autocad()
    g["lesson"]["title"] = g["sources"][0]["title"] = "Read Excel files with pandas"
    g["steps"][0]["file"] = "read_excel.py"
    before = copy.deepcopy(g)
    assert app_lesson.adapt(g) == before
    plain = autocad()
    plain["lesson"]["title"] = plain["sources"][0]["title"] = "Build a calculator"
    assert app_lesson.adapt(copy.deepcopy(plain)) == plain


def test_web_app_lessons_keep_checks_unpinned():
    g = autocad()
    g["lesson"]["title"] = g["sources"][0]["title"] = "Tinkercad toy car for 3D printing"
    g = app_lesson.adapt(g)
    assert g["lesson"]["app"]["tool"] == "tinkercad" and g["steps"][0]["instructions"].startswith("Follow along in Tinkercad")
    assert "app" not in g["steps"][2]["checks"][0]  # any browser


CHAPTERS = [{"t": 0, "title": "Intro"}, {"t": 30, "title": "Car profile"}, {"t": 300, "title": "Wheels"}]


def test_placeholder_step_follows_along_in_the_app():
    g = builder.provisional_graph({"title": "AutoCAD - Toy Car Creation for 3D Printer", "length_s": 1056, "chapters": CHAPTERS},
                                  "AcadToyCar1", "https://www.youtube.com/watch?v=AcadToyCar1", "toy car", "/tmp/w")
    s1 = g["steps"][0]
    assert s1["instructions"] == "Watch 0:30-5:00 (Car profile) and follow along in AutoCAD; detailed steps are on the way."
    assert "editor" not in s1["instructions"]


def test_placeholder_step_wording_by_style():
    meta = {"title": "Design thinking basics", "length_s": 600, "chapters": CHAPTERS}
    no_code = builder.provisional_graph({**meta, "style": "no-code"}, "x" * 11, "https://youtu.be/xxxxxxxxxxx", "", "/tmp/w")
    assert no_code["steps"][0]["instructions"].endswith(" and follow along; detailed steps are on the way.")
    coding = builder.provisional_graph({**meta, "title": "Python calculator"}, "x" * 11, "https://youtu.be/xxxxxxxxxxx", "", "/tmp/w")
    assert coding["steps"][0]["instructions"].endswith("type along in your editor; detailed steps are on the way.")
    assert builder.normalize_video_meta({"title": "t", "style": "no-code"})["style"] == "no-code"


def test_repin_moves_app_checks_and_copy_and_is_idempotent():
    g = app_lesson.adapt(autocad())
    assert app_lesson.repin(g, "autocad", "FreeCAD", "FreeCAD") is True
    assert all(x["app"] == "FreeCAD" for s in g["steps"] for x in s["checks"] + s["targets"])
    assert g["steps"][1]["title"] == "Extrude the body in FreeCAD"
    assert g["steps"][1]["instructions"].startswith("In FreeCAD, extrude")
    assert app_lesson.repin(g, "autocad", "FreeCAD", "FreeCAD") is False
    web = app_lesson.adapt(autocad())
    assert app_lesson.repin(web, "autocad", None, "Tinkercad") is True
    assert not any("app" in x for s in web["steps"] for x in s["checks"] + s["targets"])
    assert web["steps"][0]["instructions"].startswith("Follow along in Tinkercad")


def test_repin_never_touches_a_code_lesson():
    g = autocad()
    g["steps"][0]["file"] = "car.py"
    before = copy.deepcopy(g)
    assert app_lesson.repin(g, "autocad", "FreeCAD", "FreeCAD") is False and g == before


def test_alternative_window():
    assert app_lesson.alternative_window("freecad") == "FreeCAD"
    assert app_lesson.alternative_window("blender") == "Blender"
    assert app_lesson.alternative_window("tinkercad") is None and app_lesson.alternative_window("google-sheets") is None


def test_placeholder_step_of_a_coding_video_about_an_app_types_along_in_the_editor():
    """Fix round 1: "Automate Excel with Python openpyxl" is a code lesson: never "follow along in Microsoft Excel"."""
    meta = {"title": "Automate Excel with Python openpyxl", "length_s": 600, "chapters": CHAPTERS}
    for m in ({**meta, "style": "coding"}, meta):
        s1 = builder.provisional_graph(m, "x" * 11, "https://youtu.be/xxxxxxxxxxx", "", "/tmp/w")["steps"][0]
        assert s1["instructions"].endswith("type along in your editor; detailed steps are on the way."), m
    excel = builder.provisional_graph({**meta, "title": "Excel pivot tables for beginners", "style": "no-code"},
                                      "x" * 11, "https://youtu.be/xxxxxxxxxxx", "", "/tmp/w")["steps"][0]
    assert "follow along in" in excel["instructions"] and "Excel" in excel["instructions"]


def _code_app_lesson(title: str, file: str, needle: str) -> dict:
    return {"lesson": {"title": title}, "sources": [{"title": title}],
            "steps": [{"id": "s1", "title": "Write the sketch", "instructions": "Type along in your editor.", "file": file,
                       "checks": [{"type": "file_exists", "file": file}, {"type": "file_contains", "file": file, "needle": needle}]}]}


def test_code_like_app_lessons_keep_their_file_checks():
    # review of the smart-setup merge: Arduino / Godot / OpenSCAD lessons lost every gating check and read "in Arduino IDE"
    for title, file, needle in [("Arduino Blink LED for beginners", "Blink.ino", "digitalWrite"),
                                ("Godot 4 platformer", "player.gd", "move_and_slide"),
                                ("OpenSCAD parametric box", "box.scad", "cube(")]:
        g = _code_app_lesson(title, file, needle)
        before = copy.deepcopy(g)
        assert app_lesson.has_code(g), title
        assert app_lesson.adapt(g) == before, title  # checks kept, copy untouched, no lesson.app


def test_a_text_file_a_check_reads_is_never_stripped():
    g = _code_app_lesson("Blender donut tutorial", "notes.txt", "donut")  # .txt is no code file, but a check reads it
    before = copy.deepcopy(g)
    assert app_lesson.adapt(g) == before
    g = autocad()  # a check reading the app's own drawing doesn't make AutoCAD a code lesson
    g["steps"][0]["checks"].append({"type": "file_contains", "file": "toy_car.dwg", "needle": "wheel"})
    assert app_lesson.adapt(g)["lesson"]["app"]["tool"] == "autocad"
    assert not any(c["type"].startswith("file_") for s in g["steps"] for c in s["checks"])


# ------------------------------------------------------------------ Blender scene checks (Nov 24)

def blender_donut() -> dict:
    return json.loads((FIX / "blender_donut.json").read_text(encoding="utf-8"))


def _with_scene_checks(g: dict) -> dict:
    """The donut lesson with step 3 graded from the scene dump, plus file / command / output checks to strip."""
    s3 = g["steps"][2]
    s3["file"] = "donut.blend"
    s3["checks"] += [{"id": "s3c2", "type": "file_contains", "label": "Subsurf added", "file": "donut.scene.json",
                      "pattern": r'"type":\s*"SUBSURF"'},
                     {"id": "s3c3", "type": "file_exists", "label": "Dump saved", "file": "donut.scene.json"},
                     {"id": "s3c4", "type": "command_exit_ok", "label": "Runs", "command": "python3 x.py"},
                     {"id": "s3c5", "type": "output_contains", "label": "Prints", "pattern": "done"}]
    s3["precision_checks"] = [{"id": "s3p1", "type": "file_contains", "label": "Demo name", "file": "donut.scene.json",
                               "pattern": r'"name":\s*"Donut"'},
                              {"id": "s3p2", "type": "file_contains", "label": "Blend", "file": "donut.blend",
                               "pattern": "x"}]
    return g


def test_blender_lessons_keep_scene_dump_checks_and_strip_other_file_checks():
    g = app_lesson.adapt(_with_scene_checks(blender_donut()))
    assert g["lesson"]["app"] == {"tool": "blender", "label": "Blender"}
    s3 = g["steps"][2]
    # the scene dump check stays; file_exists / command / output go, and (Nov 28) the screen check s3c1 goes too: the
    # scene proves the modifier, OCR on the stack could only hold the step back
    assert [c["id"] for c in s3["checks"]] == ["s3c2"]
    assert [c["id"] for c in s3["precision_checks"]] == ["s3p1"]
    assert "app" not in s3["checks"][0]  # a file check is never pinned to a window
    assert all(c["app"] == "Blender" for s in g["steps"] for c in s["checks"] if c["type"] == "screen_contains")
    # the UI-only steps keep their screen checks: they are their only proof
    assert [c["id"] for c in g["steps"][1]["checks"]] == ["s2c1"]


def test_simplify_blender_step_dedupes_and_is_idempotent():
    scene = {"type": "file_contains", "label": "Subsurf", "file": "donut.scene.json", "pattern": r'"type":\s*"SUBSURF"'}
    screen = {"type": "screen_contains", "label": "Panel", "app": "Blender", "pattern": "Subdivision"}
    st = {"checks": [dict(scene), dict(scene, label="Again"), dict(screen)],
          "precision_checks": [dict(scene), dict(scene)], "targets": [dict(screen)]}
    app_lesson.simplify_blender_step(st)
    assert st["checks"] == [scene] and st["precision_checks"] == [scene]
    assert st["targets"] == [screen]  # targets point, they never gate: untouched
    before = copy.deepcopy(st)
    assert app_lesson.simplify_blender_step(st) == before
    ui_only = {"checks": [dict(screen), dict(screen)]}
    assert app_lesson.simplify_blender_step(ui_only)["checks"] == [screen]
    # checks that differ in anything but id / label are different checks (another window, another metric)
    other_window = dict(screen, app="Blender 2")
    both = {"checks": [dict(screen, id="a"), dict(other_window, id="b"), dict(screen, id="c", label="x")]}
    assert [c["id"] for c in app_lesson.simplify_blender_step(both)["checks"]] == ["a", "b"]


def test_simplify_only_runs_for_blender():
    plain = app_lesson.adapt(autocad())
    g = autocad()
    g["steps"][0]["checks"].append(dict(g["steps"][0]["checks"][0]))  # a screen check, twice
    g = app_lesson.adapt(g)
    assert len(g["steps"][0]["checks"]) == len(plain["steps"][0]["checks"]) + 1  # AutoCAD's are not deduped


def test_blender_donut_screen_checks_still_get_the_blender_window():
    g = app_lesson.adapt(blender_donut())
    assert g["lesson"]["app"]["tool"] == "blender"
    assert [c["app"] for s in g["steps"] for c in s["checks"]] == ["Blender"] * 4


def test_other_apps_strip_dump_like_checks_as_before():
    g = autocad()
    g["steps"][0]["checks"] += [{"type": "file_contains", "file": "toy_car.dxf", "pattern": "WHEEL"},
                                {"type": "file_contains", "file": "toy_car.scene.json", "pattern": "x"}]
    g = app_lesson.adapt(g)
    assert g["lesson"]["app"]["tool"] == "autocad"
    assert not any(c["type"].startswith("file_") for s in g["steps"] for c in s["checks"])


def test_a_scene_dump_check_is_no_code():
    g = _with_scene_checks(blender_donut())
    for s in g["steps"]:  # only the screen and scene dump checks are left
        s["checks"] = [c for c in s["checks"] if c["type"] in ("screen_contains", "file_contains")]
        s.pop("precision_checks", None)
    assert app_lesson.has_code(g) is False
    py = copy.deepcopy(g)
    py["steps"][0]["file"] = "make_donut.py"
    assert app_lesson.has_code(py) is True
    run = copy.deepcopy(g)
    run["steps"][1]["run_command"] = "python3 make_donut.py"
    assert app_lesson.has_code(run) is True
    js = copy.deepcopy(g)  # a real JSON file the learner edits is still code
    js["steps"][0]["checks"].append({"type": "file_contains", "file": "settings.json", "pattern": "x"})
    assert app_lesson.has_code(js) is True


def test_scene_guide_only_for_blender_titles():
    text = app_lesson.scene_guide("Beginner Blender 4.0 Tutorial")
    assert ".scene.json" in text and r'"type":\s*"SUBSURF"' in text and "screen_contains" in text
    assert "precision_checks" in text and r"BLENDER_EEVEE\w*" in text and "radians" in text
    assert "EEVEE_NEXT" not in text
    # miyagi opens <stem>.blend and reads the live scene: one stem per lesson, no save chore (Nov 28)
    assert '"<stem>.blend" from the lesson folder' in text and "Never make" in text and "saving a step" in text
    assert "FIRST step that" not in text
    # a scene-checked step carries no screen check; a menu is part of the step that uses it
    assert "gets no screen_contains" in text and "Opening a menu is part of the step" in text
    assert app_lesson.scene_guide("Python pandas basics") == ""
    assert app_lesson.scene_guide("") == ""


# ------------------------------------------------------------------ spreadsheets (Dec 6, integrations)

def _excel_lesson() -> dict:
    return {
        "lesson": {"id": "x1", "title": "Excel for beginners: a monthly budget"},
        "sources": [],
        "steps": [
            {"id": "s1", "index": 1, "title": "Type the headers", "file": "budget.xlsx",
             "instructions": "Type the four headers in your editor. Save the workbook.",
             "checks": [
                 {"id": "c1", "type": "screen_contains", "label": "headers on screen", "pattern": "Planned"},
                 {"id": "c2", "type": "file_contains", "label": "headers saved", "file": "budget.xlsx",
                  "pattern": r"^row 1: Item \| Category"},
                 {"id": "c3", "type": "file_exists", "label": "notes", "file": "notes.txt"},
             ], "precision_checks": [], "targets": []},
            {"id": "s2", "index": 2, "title": "Open the Formulas tab", "instructions": "Click Formulas.",
             "checks": [{"id": "c1", "type": "screen_contains", "label": "tab", "pattern": "Insert Function"}],
             "targets": []},
        ],
    }


def test_excel_lesson_keeps_its_workbook_checks_and_drops_screen_ones():
    g = app_lesson.adapt(_excel_lesson())
    assert g["lesson"]["app"]["tool"] == "excel"
    s1, s2 = g["steps"]
    assert [c["id"] for c in s1["checks"]] == ["c2"]  # the saved cells prove it; OCR and the stray file check go
    assert s1["instructions"].startswith("Type the four headers in Microsoft Excel")
    assert [c["type"] for c in s2["checks"]] == ["screen_contains"]  # a UI-only step keeps its screen check
    assert not app_lesson.has_code(g)


def test_workbook_checks_count_as_app_state():
    c = {"type": "file_contains", "file": "budget.xlsx", "pattern": "x"}
    assert app_lesson.is_scene_check(c) and app_lesson.is_sheet_check(c)
    assert app_lesson.is_scene_check({**c, "file": "b.ods"})
    assert not app_lesson.is_scene_check({**c, "file": "data.csv"})  # CSV is text a code lesson may write
    assert not app_lesson.is_sheet_check({**c, "type": "file_exists"})
    # AutoCAD still strips file checks: only Excel / LibreOffice keep a workbook check
    assert not app_lesson._kept(c, "autocad") and app_lesson._kept(c, "excel") and app_lesson._kept(c, "libreoffice")


def test_spreadsheet_guide_reaches_the_step_and_adapt_prompts():
    from server.lesson import claude

    assert app_lesson.scene_guide("Excel for beginners") == app_lesson.SHEET_GUIDE
    assert app_lesson.scene_guide("Blender donut") == app_lesson.SCENE_GUIDE
    assert app_lesson.scene_guide("Python lists") == ""
    assert app_lesson.state_lesson("budget basics", _excel_lesson()["steps"]) == "sheet"
    assert not app_lesson.scene_lesson("Excel for beginners")
    block = claude.adapt_scene_block("Excel for beginners", [])
    assert "spreadsheet lesson" in block and "=SUM" in block
    assert "Blender lesson" in claude.adapt_scene_block("Blender donut", [])
    assert claude.adapt_scene_block("Python lists", []) == ""


def test_builder_keeps_a_workbook_check_in_the_gate():
    from server.lesson import schema

    assert schema._creatable("budget.xlsx") and not schema._creatable("data/budget.xlsx")
    c = {"type": "file_contains", "file": "budget.xlsx", "pattern": "x"}
    assert "file_contains" in schema.allowed_for(c, "checks", ["screen_contains"])


def test_godot_and_docker_guides():
    """Dec 6: Godot and Docker lessons are told how their checks read the saved scene and Docker's real state."""
    assert app_lesson.scene_guide("Your first Godot game") == app_lesson.GODOT_GUIDE
    assert app_lesson.scene_guide("Docker for beginners") == app_lesson.DOCKER_GUIDE
    assert "docker-state.txt" in app_lesson.DOCKER_GUIDE and "node Main/Player" in app_lesson.GODOT_GUIDE
    assert app_lesson.scene_guide("Dockerfile? no: Python lists") == ""


def test_app_state_checks_stay_in_app_lessons():
    """Dec 6: an app lesson keeps a check that reads the app's state (a PSD's layers, figma-state.txt, a video
    timeline), and such a check never makes the lesson a code lesson."""
    g = {"lesson": {"title": "Photoshop basics"}, "steps": [
        {"id": "s1", "title": "Add a text layer", "checks": [
            {"id": "c1", "type": "file_contains", "file": "poster.psd", "pattern": r"^layer .*: text"},
            {"id": "c2", "type": "file_contains", "file": "figma-state.txt", "pattern": "frame Home"},
            {"id": "c3", "type": "file_contains", "file": "notes.txt", "pattern": "x"}]}]}
    assert app_lesson.app_state_file("poster.psd") and app_lesson.app_state_file("docker-state.txt")
    assert not app_lesson.app_state_file("main.py") and not app_lesson.app_state_file("Blink.ino")
    assert app_lesson._kept(g["steps"][0]["checks"][0], "photoshop") and app_lesson._kept(g["steps"][0]["checks"][1], "figma")
    g["steps"][0]["checks"].pop()
    assert not app_lesson.has_code(g)


def test_second_pass_guides(monkeypatch):
    """Dec 6: Photoshop, video editors, Unity, Xcode and Arduino lessons are told what their checks read; Figma's guide
    waits until its plugin ships (live_reader)."""
    from server.lesson import app_guides

    assert app_lesson.scene_guide("Photoshop basics") == app_guides.PSD_GUIDE
    assert app_lesson.scene_guide("Edit a vlog in DaVinci Resolve") == app_guides.VIDEO_GUIDE
    assert app_lesson.scene_guide("Unity for beginners") == app_guides.UNITY_GUIDE
    assert app_lesson.scene_guide("Build a SwiftUI app in Xcode") == app_guides.XCODE_GUIDE
    assert app_lesson.scene_guide("Arduino blink") == app_lesson.ARDUINO_GUIDE
    assert app_lesson.scene_guide("Figma basics") == app_lesson.FIGMA_GUIDE  # live: the plugin ships with the engine
    assert app_lesson.scene_guide("Build a React todo app") == app_lesson.BROWSER_GUIDE
    assert "precision_checks" in app_lesson.BROWSER_GUIDE  # never blocks a learner on their usual browser
    assert app_lesson.scene_guide("Python lists") == ""


# ---------------------------------------------------------------- Dec 14: scene checks that can never pass

# Every scene check of the first real Blender text-lesson build ("Make a donut in Blender", Sonnet through the cloud).
# Graded against scene dumps from a real Blender 5.3 doing each step: all passed but these two, which no learner could
# pass: s2c2 pins 512 faces (a default torus has 576), s8c2 compares material_slots (a list) to a number.
DONUT_BUILD_CHECKS = {
    "s1c1": r'"objects":\s*\[(?![\s\S]*"name":\s*"Cube")',
    "s2c1": r'"name":\s*"Torus"',
    "s2c2": r'"faces":\s*512\b',
    "s3c1": r'"type":\s*"SUBSURF"',
    "s3c2": r'"levels":\s*2\b',
    "s4c1": r'"smooth":\s*true',
    "s5c1": r'"materials":\s*\[\s*"[^"]+"',
    "s5c2": r'"use_nodes":\s*true',
    "s6c1": r'(?s)"type":\s*"MESH".*"type":\s*"MESH"',
    "s6c2": r'(?s)"type":\s*"SUBSURF".*"type":\s*"SUBSURF"',
    "s7c1": r'"scale":\s*\[\s*1(\.0+)?,\s*1(\.0+)?,\s*0\.[5-9]\d*\s*\]',
    "s8c1": r'"base_color":\s*\[\s*(0\.[89]\d*|1(\.0+)?),\s*0\.[0-6]\d*,\s*0\.[3-9]\d*,',
    "s8c2": r'"material_slots":\s*[1-9]',
}


def scene(pattern: str) -> dict:
    return {"id": "", "type": "file_contains", "label": "x", "file": "donut.scene.json", "pattern": pattern}


def test_the_donut_builds_one_wrong_shape_check_is_found_and_the_rest_kept():
    flagged = {k for k, p in DONUT_BUILD_CHECKS.items() if app_lesson.scene_check_problem(scene(p))}
    assert flagged == {"s8c2"}  # s2c2 is the right shape, only a wrong number: the guide now says never pin counts
    assert app_lesson.scene_check_problem(scene(DONUT_BUILD_CHECKS["s8c2"])) == \
        '"material_slots" is a list in the scene dump, never a number'


def test_scene_check_shapes():
    bad = [r'"material_slots":\s*\d', r'"modifiers":\s*2', r'"levels":\s*"2"', r'"smooth":\s*"true"',
           r'"scale":\s*0\.8', r'"use_nodes":\s*1', r'"name"\s*:\s*\[', r'"interpolation":\s*"LINEAR"']
    good = [r'"material_slots":\s*\[\s*\{', r'"modifiers":\s*\[\s*\{', r'"levels":\s*2\b', r'"levels":\s*[2-4]',
            r'"smooth":\s*(?:true)', r'"scale":\s*\[\s*1', r'"name":\s*"Torus"', r'"faces":\s*\d{3,}',
            r'"parent":\s*null', r'"camera":\s*"Camera"', r'"interpolation":\s*\[\s*"LINEAR"', r'Torus',
            r'"frame_end":\s*-?\d+']
    assert [p for p in bad if app_lesson.scene_check_problem(scene(p)) is None] == []
    assert [p for p in good if app_lesson.scene_check_problem(scene(p))] == []


def test_every_scene_check_in_the_repo_is_the_right_shape():
    # the eval cases and fixtures were graded against real dumps: the shape rule must never drop one of them
    root = Path(__file__).resolve().parents[2]
    found = bad = 0
    for f in root.rglob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (ValueError, UnicodeDecodeError):
            continue
        stack = [d]
        while stack:
            x = stack.pop()
            if isinstance(x, dict):
                if x.get("type") == "file_contains" and str(x.get("file", "")).endswith(".scene.json"):
                    found += 1
                    bad += app_lesson.scene_check_problem(x) is not None
                stack.extend(x.values())
            elif isinstance(x, list):
                stack.extend(x)
    assert found > 100 and bad == 0


def test_adapt_drops_a_wrong_shape_scene_check_and_it_never_counts_as_gradable():
    ok, wrong = scene(r'"name":\s*"Torus"'), scene(r'"material_slots":\s*[1-9]')
    g = {"lesson": {"title": "Make a donut in Blender", "mode": "lesson"},
         "steps": [{"id": "s1", "title": "Add the torus", "instructions": "Press Shift+A > Mesh > Torus.",
                    "file": "donut.blend", "checks": [copy.deepcopy(ok), copy.deepcopy(wrong)]}]}
    app_lesson.adapt(g, force=True)
    assert [c["pattern"] for c in g["steps"][0]["checks"]] == [ok["pattern"]]
    assert app_lesson.gradable(ok, "blender") and not app_lesson.gradable(wrong, "blender")


def test_scene_guide_documents_material_slots_and_says_never_pin_mesh_counts():
    assert "material_slots[] {slot, name, material, faces}" in app_lesson.SCENE_GUIDE
    assert "Never pin a mesh's verts / edges / faces count" in app_lesson.SCENE_GUIDE

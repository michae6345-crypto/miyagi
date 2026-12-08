"""Offline tests for "Just teach me" lessons done in a GUI app (Dec 6).

Michael typed "Teach a complete beginner the Blender viewport. Orbit, pan, zoom..." and the build failed: the step
writer refused every draft for "no code" (Haiku, then Sonnet), and step 1 failing ends the build. Research also sent
web_search through the miyagi cloud, which allows client tools only (400). Claude is faked; no network, no Blender.
"""

import asyncio
import json

import pytest

from server.lesson import app_lesson, builder, claude, textlesson
from server.lesson.schema import schema_errors
from server.orchestrator import open_in_app

BLENDER_GOAL = ("Teach a complete beginner the Blender viewport. Orbit, pan, zoom, the front view, and frame a new "
                "object in it.")

BLENDER = {
    "plan": {"title": "Find your way in Blender", "libraries": [], "steps": [
        {"title": "Orbit around the cube", "instructions": "Drag with the middle mouse button to orbit.",
         "file": "viewport.blend", "what": "Look at the cube from all sides", "why": "Orbiting shows the model in 3D.",
         "concepts": [1], "estMinutes": 2, "adds": []},
        {"title": "Switch to the front view", "instructions": "Open View > Viewpoint > Front.", "file": "",
         "what": "See the scene straight from the front", "why": "Fixed views line things up.", "concepts": [1],
         "estMinutes": 2, "adds": []},
        {"title": "Add a torus", "instructions": "Press Shift+A and add a Torus.", "file": "viewport.blend",
         "what": "A torus in the middle of the scene", "why": "New objects appear at the 3D cursor.", "concepts": [2],
         "estMinutes": 2, "adds": []}],
        "overview": "Learn to move around Blender's 3D viewport, then add an object and frame it.",
        "primer": [{"title": "The 3D viewport", "body": "The big window where you see and move around your scene.",
                    "code": "Middle mouse drag", "diagramPrompt": ""},
                   {"title": "The Add menu", "body": "Shift+A opens a menu of new objects.", "code": "Shift+A",
                    "diagramPrompt": ""}],
        "build": {"summary": "A scene you can move around in", "outcome": "You can orbit, pan, zoom and add objects."},
        "flow": [], "prerequisites": [], "learnFirst": []},
    "steps": {
        "Orbit around the cube": {
            "file": "viewport.blend", "code": "", "targets": [], "hints": ["Hold the middle mouse button and drag."],
            "checks": [{"type": "screen_contains", "label": "View orbited", "app": "Blender",
                        "pattern": r"User\s+Perspective"}]},
        "Switch to the front view": {
            "file": "", "code": "", "targets": [], "hints": ["View > Viewpoint > Front."],
            "checks": [{"type": "screen_contains", "label": "Front view shown", "app": "Blender",
                        "pattern": r"Front\s+Orthographic"}]},
        "Add a torus": {
            "file": "viewport.blend", "code": "", "targets": [], "hints": ["Shift+A > Mesh > Torus."],
            "checks": [{"type": "file_contains", "label": "Torus added", "file": "viewport.scene.json",
                        "pattern": r'"name":\s*"Torus"'},
                       {"type": "screen_contains", "label": "Torus in outliner", "app": "Blender", "pattern": "Torus"}]},
    },
}

CODE_GOAL = "build a calculator in Python"
CODE = {
    "plan": {"title": "Python calculator", "libraries": [{"name": "python", "version": "3.12"}], "steps": [
        {"title": "Write add", "instructions": "Add an add function to calc.py.", "file": "calc.py"},
        {"title": "Write divide", "instructions": "Add a divide function to calc.py.", "file": "calc.py"},
        {"title": "Print a sum", "instructions": "Print add(2, 3) in calc.py.", "file": "calc.py"}]},
}


@pytest.fixture
def fake(monkeypatch, tmp_path):
    """A stand-in for claude._generate_json that behaves like the real one on a failed quality check: the reply is
    tried on the escalation model and, when that fails the check too, the call raises (what ended Michael's build)."""
    monkeypatch.setattr(builder, "CACHE_DIR", tmp_path / "cache")
    calls: list[dict] = []
    state = {"lesson": BLENDER, "codeless": False}

    async def gen(system, prompt, schema, *, role=None, check=None, prefix="", **kw):
        calls.append({"system": system, "prompt": prefix + prompt, "schema": schema, "role": role})
        data = state["lesson"]
        if schema is textlesson.PLAN_SCHEMA:
            return json.loads(json.dumps(data["plan"]))
        title = prompt.split("Write step ", 1)[1].split('"', 2)[1]
        if state["codeless"]:  # what Haiku and Sonnet wrote for the viewport lesson: an action, a check, no code
            out = {"file": "calc.py", "code": "", "targets": [], "hints": ["Look at the screen."],
                   "checks": [{"type": "screen_contains", "label": "Shown", "app": "Code", "pattern": "add"}]}
        else:
            out = data["steps"][title]
        if check is not None and (problem := check(out)):
            raise RuntimeError(f"{claude.escalation_model()}: {problem}")
        return json.loads(json.dumps(out))

    async def research(goal):
        return {"notes": "", "sources": []}

    monkeypatch.setattr(claude, "_generate_json", gen)
    monkeypatch.setattr(textlesson, "research", research)
    monkeypatch.setattr(claude, "via_cloud", lambda: False)
    return {"calls": calls, "state": state}


def test_the_goal_decides_the_app():
    assert app_lesson.gui_app(BLENDER_GOAL) == "blender"
    assert app_lesson.gui_app("Teach a complete beginner Excel on a Mac: a monthly budget") == "excel"
    assert app_lesson.gui_app("Automate Excel with Python openpyxl") is None  # about code: the code builder
    assert app_lesson.gui_app("Script Blender with its Python API") is None
    assert app_lesson.gui_app("Blink an LED with the Arduino IDE") is None  # a code app: sketches are code
    assert app_lesson.gui_app(CODE_GOAL) is None
    assert app_lesson.gui_app("make a todo list in React") is None


def test_blender_text_lesson_builds_steps_with_no_code(fake, tmp_path):
    updates = []
    g = asyncio.run(textlesson.build_text_lesson(BLENDER_GOAL, str(tmp_path / "work"),
                                                 on_update=lambda gr, c: updates.append((c, json.loads(json.dumps(gr))))))
    assert schema_errors(g) == []
    assert g["lesson"]["app"]["tool"] == "blender" and g["lesson"]["mode"] == "lesson"
    assert [s["title"] for s in g["steps"]] == ["Orbit around the cube", "Switch to the front view", "Add a torus"]
    assert not any("failed" in w for w in g["build"]["warnings"]), g["build"]["warnings"]
    for s in g["steps"]:
        assert not s["code"].strip() and not s.get("run_command") and s["targets"] == []
        assert s["file"] == "viewport.blend"  # one scene for the whole lesson, the empty plan file included
        assert s["checks"] and "kind" not in s  # StepKind is code / run / read: an app action is none of them
        assert all(c.get("app") == "Blender" for c in s["checks"] if c["type"].startswith("screen"))
    torus = g["steps"][2]["checks"]
    # the scene proves the torus: the OCR check next to it is dropped (it could only block)
    assert [(c["type"], c["file"]) for c in torus] == [("file_contains", "viewport.scene.json")]
    assert all("kind" not in r for r in g["lesson"]["outline"]["steps"])
    # step 1 went out first, already as a Blender lesson (Open in Blender needs lesson.app from the start)
    first_complete, first = updates[0]
    assert first_complete is False and first["lesson"]["app"]["tool"] == "blender" and len(first["steps"]) == 1
    # the setup card opens the lesson's scene

    class S:
        graph = g
        workdir = str(tmp_path / "work")

    assert open_in_app.blend_name(S()) == "viewport.blend"


def test_blender_prompts_ask_for_actions_and_scene_checks(fake, tmp_path):
    asyncio.run(textlesson.build_text_lesson(BLENDER_GOAL, str(tmp_path / "work")))
    plan = next(c for c in fake["calls"] if c["schema"] is textlesson.PLAN_SCHEMA)
    steps = [c for c in fake["calls"] if c["schema"] is not textlesson.PLAN_SCHEMA]
    assert "no code and no terminal" in plan["prompt"] and "in Blender" in plan["prompt"]
    assert "programming teacher" not in plan["system"] and "Blender" in plan["system"]
    assert steps and all(c["schema"] is textlesson.APP_STEP_SCHEMA for c in steps)
    for c in steps:
        assert "not in code" in c["prompt"] and "Blender lessons: grade the model itself" in c["prompt"]
        assert "COMPLETE code to type" not in c["prompt"] and 'app "Blender"' in c["prompt"]
    # a scene check may sit in `checks` (the code schema only allowed screen / metric checks there)
    assert "file_contains" in textlesson.APP_STEP_SCHEMA["properties"]["checks"]["items"]["properties"]["type"]["enum"]
    assert "file_contains" not in textlesson.STEP_SCHEMA["properties"]["checks"]["items"]["properties"]["type"]["enum"]


def test_app_step_quality_check():
    ok = {"checks": [{"type": "file_contains", "file": "viewport.scene.json", "pattern": '"name":\\s*"Torus"'}]}
    assert textlesson.app_step_problem(ok, "blender") is None
    ui = {"checks": [{"type": "screen_contains", "app": "Blender", "pattern": "Front\\s+Orthographic"}]}
    assert textlesson.app_step_problem(ui, "blender") is None
    assert textlesson.app_step_problem({"checks": []}, "blender") == "no checks"
    # a check on the .blend itself (binary) or with no pattern can never grade the step
    blend = {"checks": [{"type": "file_contains", "file": "viewport.blend", "pattern": "Torus"}]}
    assert textlesson.app_step_problem(blend, "blender")
    assert textlesson.app_step_problem({"checks": [{"type": "screen_contains", "app": "Blender", "pattern": ""}]}, "blender")


def test_vscode_text_lesson_still_requires_code(fake, tmp_path):
    fake["state"].update(lesson=CODE, codeless=True)
    with pytest.raises(RuntimeError, match="no code"):
        asyncio.run(textlesson.build_text_lesson(CODE_GOAL, str(tmp_path / "work")))
    steps = [c for c in fake["calls"] if c["schema"] is not textlesson.PLAN_SCHEMA]
    assert steps and all(c["schema"] is textlesson.STEP_SCHEMA for c in steps)


def test_plan_files_one_per_app_lesson():
    steps = [{"title": "Orbit the view", "file": ""}, {"title": "Add a torus", "file": "donut.blend"}]
    assert [s["file"] for s in textlesson.app_plan_files(steps, "blender")] == ["donut.blend", "donut.blend"]
    made = textlesson.app_plan_files([{"title": "Orbit the view", "file": ""}], "blender")
    assert made[0]["file"] == "orbit-the-view.blend"
    sheet = textlesson.app_plan_files([{"title": "Enter items", "file": "budget.xlsx"}, {"title": "Sum", "file": ""}], "excel")
    assert [s["file"] for s in sheet] == ["budget.xlsx", "budget.xlsx"]
    figma = textlesson.app_plan_files([{"title": "Draw a frame", "file": "frame.py"}], "figma")
    assert figma[0]["file"] == ""  # no code file in an app lesson
    assert steps[0]["file"] == ""  # the plan itself is not changed


def test_research_is_skipped_through_the_miyagi_cloud(monkeypatch):
    asked = []

    async def research(goal):
        asked.append(goal)
        return {"notes": "n", "sources": [{"url": "https://docs.blender.org", "title": "Blender"}]}

    monkeypatch.setattr(textlesson, "research", research)
    monkeypatch.setattr(claude, "via_cloud", lambda: True)
    assert asyncio.run(textlesson._safe_research(BLENDER_GOAL)) == {"notes": "", "sources": []} and asked == []
    monkeypatch.setattr(claude, "via_cloud", lambda: False)
    assert asyncio.run(textlesson._safe_research(BLENDER_GOAL))["notes"] == "n" and asked == [BLENDER_GOAL]


def test_via_cloud(monkeypatch):
    from server import config as server_config

    monkeypatch.setattr(claude, "_override_key", None)
    monkeypatch.setattr(server_config, "mode", lambda provider: "cloud")
    assert claude.via_cloud() is True
    monkeypatch.setattr(server_config, "mode", lambda provider: "env")
    assert claude.via_cloud() is False  # a dev engine's own key goes to Anthropic, where web search works
    monkeypatch.setattr(server_config, "mode", lambda provider: "cloud")
    monkeypatch.setattr(claude, "_override_key", "sk-test")
    assert claude.via_cloud() is False


def test_app_step_wording_keeps_the_action():
    long = {"id": "s1", "title": "Orbit around the cube", "code": "", "file": "viewport.blend", "checks": [],
            "instructions": "Hold the middle mouse button and drag to orbit around the default cube."}
    st = textlesson.shape_step(textlesson.sanitize_step(dict(long), "/tmp/w", app=True), app=True)
    assert st["instructions"] == "Hold the middle mouse button and drag to orbit around the default cube."
    short = dict(long, instructions="Tab.", title="Enter Edit Mode")
    assert textlesson.sanitize_step(dict(short), "/tmp/w", app=True)["instructions"] == "Tab."
    assert "type the code" not in textlesson.sanitize_step(dict(short, instructions=""), "/tmp/w", app=True)["instructions"]
    # a code lesson keeps its old wording rules
    assert textlesson.shape_step(dict(long))["instructions"] == "Read this step, then continue."

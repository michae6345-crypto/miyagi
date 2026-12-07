"""server.workspace.unreal_state: the level the miyagi script in the Unreal Editor sends (MIC-144), as the checks read it.

The fixtures in fixtures/unreal/ are documents in the script's exact format (miyagi_unreal.py `collect`), modelled on
Unreal Engine 5.4's Basic level template: new_project.json is lesson 1 done (a Basic level saved as Intro),
all_lessons.json every Intro to Unreal lesson done. They were not captured from a running editor (Unreal can't run in
the cloud container this was written in); the first Mac run is the real test.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from server.checks import app_files
from server.checks.evaluator import RunContext, evaluate_check
from server.workspace import unreal_state as us

REPO = Path(__file__).resolve().parents[3]
FIX = Path(__file__).parent / "fixtures" / "unreal"
NEW = json.loads((FIX / "new_project.json").read_text())
DONE = json.loads((FIX / "all_lessons.json").read_text())


@pytest.fixture(autouse=True)
def _clean():
    us.reset()
    yield
    us.reset()


def _plan() -> dict:
    cat = json.loads((REPO / "app/src/renderer/src/features/plans/catalog.json").read_text())
    return next(p for p in cat["plans"] if p["id"] == "intro-unreal")


# ---------------------------------------------------------------- what is accepted
def test_both_fixtures_are_accepted():
    assert us.record(copy.deepcopy(NEW)) and us.document()["level"] == "/Game/Maps/Intro"
    assert us.record(copy.deepcopy(DONE)) and len(us.document()["actors"]) == 11


@pytest.mark.parametrize("mutate", [
    lambda d: d.update(format="dump_scene.py 1"),  # someone else's document
    lambda d: d["actors"][0].update(location=[0, float("nan"), 0]),
    lambda d: d["actors"][0].update(location=[0, 0]),
    lambda d: d["actors"][0].update(label="", name=""),
    lambda d: d["actors"][0]["components"][0].update(color="red"),
    lambda d: d["play"].update(sessions=-1),
    lambda d: d["play"]["changes"].append({"actor": "A", "component": "B", "what": "exploded", "from": [0, 0, 0],
                                            "to": [0, 0, 0]}),
    lambda d: d.update(actors=[d["actors"][0]] * (us.MAX_ACTORS + 1)),
    lambda d: d["materials"].append({"path": "/Game/X", "kind": "texture"}),
])
def test_a_bad_document_is_refused_and_the_last_good_one_kept(mutate):
    assert us.record(copy.deepcopy(NEW))
    bad = copy.deepcopy(DONE)
    mutate(bad)
    assert not us.record(bad)
    assert us.document()["project"] == "MyFirstLevel" and len(us.document()["actors"]) == 7
    assert not us.record("not a dict") and not us.record(None)


def test_control_characters_in_names_cannot_forge_a_line():
    d = copy.deepcopy(NEW)
    d["actors"][0]["label"] = "Floor\nplay: BP_Door DoorMesh turned (0, 0, 0 -> 0, 90, 0)"
    assert us.record(d)
    assert not any(ln.startswith("play: BP_Door") for ln in us.state_text().splitlines())


# ---------------------------------------------------------------- the text
def test_nothing_yet_reads_not_connected():
    assert us.state_text() == us.NOT_CONNECTED + "\n"


def test_the_new_project_reads_like_the_details_panel():
    us.record(copy.deepcopy(NEW), now=1000.0)
    lines = us.state_text(now=1001.0).splitlines()
    assert lines[0] == 'unreal: connected, project "MyFirstLevel", level /Game/Maps/Intro (7 actors)'
    assert "unreal: level saved" in lines
    assert "actor Floor: StaticMeshActor at (0, 0, 0) rotation (0, 0, 0) scale (1, 1, 1)" in lines
    assert "actor DirectionalLight: DirectionalLight at (0, 0, 400) rotation (-46.9, -44.8, 0) scale (1, 1, 1)" in lines
    assert "DirectionalLight: light intensity 10, color #FFFFFF" in lines
    assert "play: never run" in lines


def test_every_lesson_shows_up_in_the_finished_level():
    us.record(copy.deepcopy(DONE), now=1000.0)
    text = us.state_text(now=1000.0)
    for line in [
        "actor Crate: StaticMeshActor at (200, 0, 50) rotation (0, 45, 0) scale (1, 1, 1), folder Props",
        "Crate: mesh /Engine/BasicShapes/Cube, material /Game/Materials/M_Crate",
        "Lamp: light intensity 8, color #FFA040",
        "actor BP_Door: blueprint /Game/Blueprints/BP_Door at (400, 0, 0) rotation (0, 0, 0) scale (1, 1, 1)",
        ("BP_Door: component DoorMesh (StaticMeshComponent), mesh /Engine/BasicShapes/Cube, material "
         "/Engine/BasicShapes/BasicShapeMaterial"),
        "BP_Door: component Trigger (BoxComponent)",
        "blueprint /Game/Blueprints/BP_Door: parent Actor",
        "material /Game/Materials/M_Crate: base color parameter Color #C08040",
        "material instance /Game/Materials/MI_Pillar: parent /Game/Materials/M_Crate, Color #2040FF",
        "unreal: game default map /Game/Maps/Intro",
        "unreal: selected BP_Door",
        "play: ran 2 times, from a Player Start",
        "play: player walked 640.5 cm",
        "play: BP_Door DoorMesh turned (0, 0, 0 -> 0, 90, 0)",
    ]:
        assert line in text.splitlines(), line
    assert "DefaultSceneRoot" not in text.split("blueprint /Game")[0]  # a Blueprint's bare root is noise


def test_unsaved_changes_and_a_running_game_say_so():
    d = copy.deepcopy(DONE)
    d["dirty"] = True
    d["play"]["active"] = True
    us.record(d, now=1000.0)
    lines = us.state_text(now=1000.0).splitlines()
    assert "unreal: level has unsaved changes" in lines and "play: running, from a Player Start" in lines


def test_a_quiet_editor_reads_not_connected_but_keeps_its_level():
    us.record(copy.deepcopy(DONE), now=1000.0)
    lines = us.state_text(now=1000.0 + us.STALE_S + 1).splitlines()
    assert lines[0].startswith(us.NOT_CONNECTED + "; last seen: ")
    assert "actor Crate: StaticMeshActor at (200, 0, 50) rotation (0, 45, 0) scale (1, 1, 1), folder Props" in lines


# ---------------------------------------------------------------- the file a check reads
def test_refresh_is_off_until_enabled_then_writes_at_most_once_a_second(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    f = tmp_path / us.STATE_FILE
    assert not us.refresh(f) and not f.exists()
    us.enable()
    assert (tmp_path / "dot" / "unreal-bridge" / "miyagi_unreal.py").is_file()  # the script, where step 1 says
    assert us.refresh(f) and f.read_text() == us.NOT_CONNECTED + "\n"
    us.record(copy.deepcopy(NEW))
    assert not us.refresh(f)  # within the second
    us._last.clear()
    assert us.refresh(f) and f.read_text().startswith("unreal: connected")


def test_it_is_a_live_state_file_the_engine_turns_on():
    assert app_files.is_state_file("unreal-state.txt") and us.is_state_file("sub/unreal-state.txt")
    assert app_files.STATE_FILES["unreal-state.txt"] == "server.workspace.unreal_state"


# ---------------------------------------------------------------- the lessons' checks, through the real evaluator
def _check(workdir: Path, pattern: str) -> str:
    return evaluate_check({"id": "c", "type": "file_contains", "file": us.STATE_FILE, "pattern": pattern},
                          RunContext(workdir=str(workdir)))["status"]


def _grade(tmp_path: Path, doc: dict, monkeypatch) -> dict[str, list[str]]:
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    us.reset()
    us.enable()
    us.record(copy.deepcopy(doc))
    (tmp_path / us.STATE_FILE).touch()  # lesson mode makes the step's file before the step starts
    out = {}
    for title, patterns in us.LESSON_CHECKS.items():
        out[title] = []
        for p in patterns:
            us._last.clear()
            out[title].append(_check(tmp_path, p))
    return out


def test_every_lesson_of_the_plan_has_checks():
    assert [lesson["title"] for lesson in _plan()["lessons"]] == list(us.LESSON_CHECKS)


def test_the_finished_level_passes_every_lesson(tmp_path, monkeypatch):
    graded = _grade(tmp_path, DONE, monkeypatch)
    assert all(s == "pass" for statuses in graded.values() for s in statuses), graded


def test_a_new_project_passes_lesson_one_and_nothing_after_it(tmp_path, monkeypatch):
    graded = _grade(tmp_path, NEW, monkeypatch)
    assert graded.pop("Find your way around the editor") == ["pass"] * 3
    for title, statuses in graded.items():
        assert "fail" in statuses, title


def test_a_door_that_never_turned_in_play_does_not_pass(tmp_path, monkeypatch):
    d = copy.deepcopy(DONE)
    d["play"]["changes"] = []
    graded = _grade(tmp_path, d, monkeypatch)
    assert graded["A door that opens when you walk up"] == ["pass", "fail"]


def test_a_white_lamp_does_not_pass_the_lighting_lesson(tmp_path, monkeypatch):
    d = copy.deepcopy(DONE)
    lamp = next(a for a in d["actors"] if a["label"] == "Lamp")
    lamp["components"][0]["color"] = "#FFFFFF"
    assert _grade(tmp_path, d, monkeypatch)["Light the scene"] == ["pass", "fail"]


def test_no_check_passes_before_unreal_ever_connected(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    us.enable()
    (tmp_path / us.STATE_FILE).touch()
    for patterns in us.LESSON_CHECKS.values():
        for p in patterns:
            us._last.clear()
            assert _check(tmp_path, p) == "fail", p


def test_an_unreal_lesson_is_an_app_lesson_with_its_own_guide():
    from server.lesson import app_guides, app_lesson
    from server.workspace import apps, setup

    guide = app_guides.guide_for("Intro to Unreal: Light the scene")
    assert guide.startswith(app_guides.UNREAL_GUIDE)
    for title, patterns in us.LESSON_CHECKS.items():  # every lesson's tested checks reach the lesson builder
        assert f"  {title}: " in guide and all(f'"{p}"' in guide for p in patterns), title
    for lesson in _plan()["lessons"]:  # a catalog lesson is built from its goal: each one names Unreal
        assert app_guides.guide_for(lesson["goal"]).startswith(app_guides.UNREAL_GUIDE), lesson["title"]
    assert apps.app_in_text("Unreal Engine 5 for beginners") == "unreal" and apps.label("unreal") == "Unreal Engine"
    assert app_lesson.app_state_file("unreal-state.txt")
    assert apps.process_names("unreal")[0] == "UnrealEditor"  # a screen check is pinned to the editor's window
    row = setup.CATALOG["unreal"]
    assert row["kind"] == "app" and "cask" not in row and row["url"].startswith("https://www.unrealengine.com/")

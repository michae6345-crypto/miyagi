"""Check-writing guides for the saved-file readers (Dec 6, integrations; server/checks/app_files.py): what a
file_contains check on the app's saved file reads, so the lesson builder writes checks against the real view. Chosen
by the lesson title (app_lesson.scene_guide falls through to guide_for). Each starts with a newline, like SCENE_GUIDE.
"""
from __future__ import annotations

import re

PSD_GUIDE = r"""
Photoshop lessons: grade the saved document. Ask the learner to save as "<name>.psd" in the lesson folder; a
file_contains check on it reads its layers (top first, as the Layers panel shows), never the pixels:
  document: 1200x800 px, RGB, 8-bit, 3 channels
  layers: 7
  layer Header: group (open)
  layer Header/Title: text "Summer Sale", at (100, 40) size 600 x 120, opacity 100%, normal, visible, fonts: Arial-BoldMT
  layer Badge: shape, solid color fill, at (900, 30) size 200 x 200, opacity 80%, multiply, visible
  layer Brightness/Contrast 1: adjustment brightness/contrast, opacity 100%, normal, visible
  layer Photo: smart object, at (0, 200) size 1200 x 600, opacity 100%, normal, visible, effects: drop shadow, stroke
  layer Tint: pixel, ..., clipped, fill 50%, layer mask
- Each step that changes layers ends with "Save (Cmd+S)." and gets file_contains checks on the .psd in `checks`:
  "^layer [^:]*: text \"", ": adjustment (levels|curves)", "multiply", "effects: .*drop shadow", "layer mask",
  "^document: 1080x1080". Layer names are the learner's unless the step names them."""

VIDEO_GUIDE = r"""
Video editing lessons: grade the saved project and the export. Ask the learner to save the project in the lesson
folder (Shotcut / Kdenlive .mlt / .kdenlive, OpenShot .osp, Premiere .prproj; Final Cut Pro and DaVinci Resolve:
File > Export > XML as "<name>.fcpxml"). A file_contains check on the project reads its timeline:
  project: 1920x1080, 30 fps
  timeline Main: 1 video track, 1 audio track, duration 00:00:12.500
  clip V1 #1: intro.mp4, in 00:00:00.000, out 00:00:05.000, at 00:00:00.000, duration 00:00:05.000
  transition V1: dissolve 00:00:01.000 between clip 1 and 2
  title "Hello world" on clip V2 #1
  effect on clip V1 #2: brightness              (the app's own effect name: match with (?i))
  marker 00:00:03.000 "Cut here"
A check on the exported video ("<name>.mp4" / ".mov") reads its file facts, never its frames:
  file: mp4, duration 00:00:12.500 (12.5 s), 2 tracks, fast start
  video: 1920x1080, h264 (avc1), 30 fps, duration 00:00:12.500
  audio: aac (mp4a), 2 channels, 48000 Hz, duration 00:00:12.500
- A step that edits the timeline ends with "Save the project." and checks the project file: "^clip V1 #2: ",
  "^transition .*dissolve", "^title \"", "(?i)effect on clip .*: (brightness|color)". Final Cut / Resolve titles:
  check "at" and "duration", not "in". An export step checks the video:
  "^video: 1920x1080", "^audio: ". Never a time only the video's footage has (precision_checks)."""

UNITY_GUIDE = r"""
Unity lessons: grade the saved project. miyagi opens the lesson folder as the Unity project; scenes, prefabs and C#
scripts are files under Assets/ (a check may name a scene or script bare: "Main.unity", "PlayerController.cs"). A
file_contains check on a scene or prefab reads its YAML AND a resolved view:
  gameobject Player (path Level/Player)
  Player: Transform position (0, 1, 0) scale (1, 1, 1)
  Player: component Rigidbody
  Player: script Assets/Scripts/PlayerController.cs
  Player: script field speed = 5
  prefab instance of Assets/Prefabs/Coin.prefab at (2, 0, 0)
- A step that changes the scene ends with "Save the scene (Cmd+S)." and gets file_contains checks in `checks`:
  "^gameobject Player\b", "^Player: component Rigidbody$", "^Player: script .*PlayerController\.cs$". A script step
  checks the .cs code as usual."""

XCODE_GUIDE = r"""
Xcode lessons: the Swift files are code (checks read them as usual). A file_contains check on
"<Name>.xcodeproj/project.pbxproj" reads the project, resolved:
  target MyApp (application)
  MyApp: source ContentView.swift
  MyApp: package dependency swift-algorithms
  MyApp Debug: PRODUCT_BUNDLE_IDENTIFIER = com.example.MyApp
- Ask the learner to create the project inside the lesson folder. Checks on targets, added files, packages and build
  settings go on project.pbxproj: "^target \S+ \(application\)", ": source DetailView\.swift$"."""

SHEETS_GUIDE = r"""
Google Sheets lessons: grade the sheet itself. Step 1 asks the learner to share their sheet ("Share" > General access
> "Anyone with the link" > Viewer) and paste its link in miyagi's Settings > Apps > Connect your accounts. A
file_contains check on "google-sheet.xlsx" then reads that sheet, fresh, cell by cell exactly like an Excel workbook:
"A1: Item", "row 1: Item | Category", "E2: =C2-D2 -> 50", "# sheet Summary (A1:C4)".
- Step 1's check: "^# sheet " on google-sheet.xlsx (it exists once the link works).
- A step that changes cells: file_contains checks on google-sheet.xlsx in `checks`: "^A1:\s*Item$",
  "^E\d+:\s*=C\d+-D\d+", "=SUM\(", "=VLOOKUP\(". Google saves as you type: no Save step."""

NOTION_GUIDE = r"""
Notion lessons: grade the pages. Step 1 asks the learner to create an internal integration (notion.so/my-integrations),
paste its secret in miyagi's Settings > Apps > Connect your accounts, and share the lesson's page with it ("..." >
Connections). A file_contains check on "notion-state.txt" reads what they shared, fresh:
  notion: connected, 2 pages, 1 database shared with miyagi
  page "Trip plan" (edited 2026-12-06 10:31)
  "Trip plan" heading 1: Packing list
  "Trip plan" to-do [x] Book flights
  database "Tasks": properties Name (title), Status (status), Due (date)
  "Tasks" row "Write intro": Status = In progress, Due = 2026-12-10
- Step 1's check: "^notion: connected, [1-9]". Then checks in `checks` on what each step adds: "heading 1: ",
  "to-do \[x\]", "^database \"[^\"]+\": properties .*\(status\)", "row .*Status = Done". Names are the learner's."""

ONSHAPE_GUIDE = r"""
Onshape lessons: grade the model. Step 1 asks the learner to create read-only API keys (dev-portal.onshape.com/keys)
and paste them in miyagi's Settings > Apps > Connect your accounts. A file_contains check on "onshape-state.txt" reads
their most recently changed document, fresh:
  onshape: connected
  document "Phone stand" (modified 2026-12-06 10:31)
  "Part Studio 1" feature 2: extrude "Extrude 1", new, depth 25 mm
  "Part Studio 1" part "Base" color #A0A0A0
  "Assembly 1" mate "Fastened 1": fastened
- Step 1's check: "^onshape: connected". Then one check per modelling step in `checks`: "feature \d+: sketch ",
  "feature \d+: extrude .*depth", "feature \d+: fillet", "mate .*: revolute". Never an exact size only the video uses
  (precision_checks)."""

UNREAL_GUIDE = r"""
Unreal Engine lessons: grade the level itself. Step 1 asks the learner to turn on Edit > Plugins > "Python Editor
Script Plugin" (restart Unreal once), then run miyagi's script: Tools > Execute Python Script... and pick
~/.miyagi/unreal-bridge/miyagi_unreal.py. A file_contains check on "unreal-state.txt" then reads the open level, fresh:
  unreal: connected, project "MyGame", level /Game/Maps/Intro (9 actors)    ("unreal: not connected ..." until it runs)
  unreal: level saved                               ("unreal: level has unsaved changes")
  unreal: game default map /Game/Maps/Intro
  actor Crate: StaticMeshActor at (200, 0, 50) rotation (0, 45, 0) scale (1, 1, 1)
  Crate: mesh /Engine/BasicShapes/Cube, material /Game/Materials/M_Crate
  actor Lamp: PointLight at (200, 0, 250) rotation (0, 0, 0) scale (1, 1, 1)
  Lamp: light intensity 8, color #FFA040
  actor BP_Door: blueprint /Game/Blueprints/BP_Door at (400, 0, 0) rotation (0, 0, 0) scale (1, 1, 1)
  BP_Door: component Trigger (BoxComponent)
  blueprint /Game/Blueprints/BP_Door: parent Actor
  blueprint /Game/Blueprints/BP_Door: component DoorMesh (StaticMeshComponent)
  material /Game/Materials/M_Crate: base color constant #C08040
  material instance /Game/Materials/MI_Pillar: parent /Game/Materials/M_Crate, Color #2040FF
  play: ran 1 time, from a Player Start             ("play: never run"; "play: running" while it runs)
  play: BP_Door DoorMesh turned (0, 0, 0 -> 0, 90, 0)
Rotation is (pitch, yaw, roll). Actors are named by their Outliner label: ask the learner to rename what they add.
- Step 1's check: "^unreal: connected". Then one check per fact in `checks`, short regexes on what any learner's
  version has, never an exact number only the video uses (precision_checks): "^actor Crate: StaticMeshActor ",
  "^Crate: mesh \S+, material /Game/\S*/M_Crate$", "^Lamp: light intensity [\d.]+, color #(?!FFFFFF)",
  "^blueprint /Game/\S*/BP_Door: component Trigger \(BoxComponent\)$", "^play: \S+ DoorMesh (turned|moved) ".
- Assets save with Ctrl+S / Save All, but the checks read the editor live: no Save step is needed, except a step about
  saving ("^unreal: level saved$")."""

_GUIDES = (
    (re.compile(r"\bphotoshop\b|\.psd\b", re.I), PSD_GUIDE),
    (re.compile(r"\b(premiere|final cut|davinci|resolve|shotcut|kdenlive|openshot|imovie|video edit\w*)\b", re.I),
     VIDEO_GUIDE),
    (re.compile(r"\bunity\b", re.I), UNITY_GUIDE),
    (re.compile(r"\bunreal\b", re.I), UNREAL_GUIDE),
    (re.compile(r"\b(xcode|swiftui)\b", re.I), XCODE_GUIDE),
    (re.compile(r"\bgoogle sheets?\b", re.I), SHEETS_GUIDE),
    (re.compile(r"\bnotion\b", re.I), NOTION_GUIDE),
    (re.compile(r"\bonshape\b", re.I), ONSHAPE_GUIDE),
)


def _unreal_lessons() -> str:
    """Intro to Unreal's own checks, lesson by lesson (server/workspace/unreal_state.LESSON_CHECKS), tested against
    recorded levels: the builder uses them as they are when the step teaches that lesson."""
    try:
        from server.workspace.unreal_state import LESSON_CHECKS
    except Exception:  # noqa: BLE001
        return ""
    rows = [f'  {title}: ' + ", ".join(f'"{p}"' for p in pats) for title, pats in LESSON_CHECKS.items()]
    return "\n- Intro to Unreal's lessons and their checks (use these as they are):\n" + "\n".join(rows)


def guide_for(title: str) -> str:
    """The guide for the app the title names, else ""."""
    t = str(title or "")
    for rx, guide in _GUIDES:
        if rx.search(t):
            return guide + _unreal_lessons() if guide is UNREAL_GUIDE else guide
    return ""

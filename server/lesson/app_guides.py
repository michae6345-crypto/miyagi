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

POSTGRES_GUIDE = r"""
PostgreSQL lessons (pgAdmin, DBeaver, psql, VS Code): grade the learner's own database and their query files. miyagi
reads the learner's local Postgres read only. A file_contains check on "postgres-state.txt" reads it fresh:
  postgres: connected, PostgreSQL 17.2, database sql_course
  database sql_course: 4 tables, 0 views
  table job_postings_fact: 787686 rows
  job_postings_fact columns: job_id integer primary key, company_id integer, salary_year_avg numeric
  job_postings_fact foreign key: company_id -> company_dim.company_id
  job_postings_fact row 1: 4593 | 4593 | Data Analyst | ...
A file_contains check on a query file ("project_sql/1_top_paying_jobs.sql") reads its text, then what each query
returns on that database (read only; writes are listed as not run):
  query 1 columns: job_id | job_title | salary_year_avg
  query 1 row 1: 226942 | Data Analyst | 650000
  query 1: 10 rows
  query 1 column job_location: no NULL, all Anywhere
  query 1 column salary_year_avg: no NULL, 10 distinct, descending
- Step 1's check: "^postgres: connected" on postgres-state.txt. Name the database in the steps that create it.
- Steps that create tables or load data: checks on postgres-state.txt in `checks`: "^table company_dim: [1-9]\d* rows",
  "^job_postings_fact columns: .*salary_year_avg numeric", "foreign key: company_id -> company_dim\.company_id".
- Query steps: each query in its own .sql file in the lesson folder, ending with a semicolon; one check on the text
  ("LEFT JOIN", "GROUP BY") and checks on the result, all in `checks`: the columns ("^query 1 columns: job_id \|
  job_title"), the count ("^query 1: 10 rows$"), and what the query's WHERE / IS NOT NULL / ORDER BY make true of a
  column, so a learner whose text differs passes and one whose result is wrong fails: "^query 1 column job_location:
  no NULL, all Anywhere", "^query 1 column salary_year_avg: no NULL, .*descending". Never a value only the video's
  data has (precision_checks); a value the course's own data files give everyone (its top skill) may be a check."""


SQLITE_GUIDE = r"""
SQL lessons on a database file: SQLite (sqlite3, DB Browser, Python's sqlite3) or DuckDB (the duckdb CLI, a
".duckdb" file). Grade the database and the query files. A file_contains check on the database ("shop.db",
"dw_marts.duckdb") reads what is in it now, never its raw pages:
  database shop.db: 3 tables, 0 views
  table albums: 12 rows
  albums columns: id INTEGER primary key, artist_id INTEGER, title TEXT not null, price REAL
  albums foreign key: artist_id -> artists.id
  albums row 1: 1 | 3 | Abbey Road | 12.5
A file_contains check on a query file ("report.sql") reads the file's text, then what each statement returns when run
(read only) against the database next to it:
  query 1 columns: title | copies
  query 1 row 1: Abbey Road | 7
  query 1: 5 rows
  query 2: not run, only queries that read run here (UPDATE)
- One database per lesson: pick one name and use it in every step. Each query goes in its own .sql file in the lesson
  folder, named for what it answers (prices.sql), and the step's "file" is that .sql file.
- Steps that create or change data: checks on the database, in `checks`: "^table sales: [1-9]\d* rows",
  "^albums columns: .*price REAL", "^albums foreign key: artist_id -> artists\.id", "^albums row \d+: .*\| 9\.99".
  An UPDATE / DELETE step checks the database after it ran (a deleted row is really gone from the view).
- Query steps: one check on the query text ("JOIN", "GROUP BY") and one on its result, both on the .sql file in
  `checks`: "^query 1 columns: title \| price$", "^query 1: 5 rows$". Never a value only the video's data has unless
  the lesson's own steps inserted it."""


_GUIDES = (
    (re.compile(r"\bphotoshop\b|\.psd\b", re.I), PSD_GUIDE),
    (re.compile(r"\b(premiere|final cut|davinci|resolve|shotcut|kdenlive|openshot|imovie|video edit\w*)\b", re.I),
     VIDEO_GUIDE),
    (re.compile(r"\bunity\b", re.I), UNITY_GUIDE),
    (re.compile(r"\b(xcode|swiftui)\b", re.I), XCODE_GUIDE),
    (re.compile(r"\bgoogle sheets?\b", re.I), SHEETS_GUIDE),
    (re.compile(r"\bnotion\b", re.I), NOTION_GUIDE),
    (re.compile(r"\bonshape\b", re.I), ONSHAPE_GUIDE),
    (re.compile(r"\b(postgres(?:ql)?|pgadmin|psql|dbeaver)\b", re.I), POSTGRES_GUIDE),
    (re.compile(r"\b(sql|sqlite3?|duckdb)\b|\.(db|sqlite3?|duckdb)\b", re.I), SQLITE_GUIDE),
)


def guide_for(title: str) -> str:
    """The guide for the app the title names, else ""."""
    t = str(title or "")
    for rx, guide in _GUIDES:
        if rx.search(t):
            return guide
    return ""

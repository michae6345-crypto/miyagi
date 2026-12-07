# Integrations: how deep miyagi reads each app

Dec 6 (updated by the quick-integrations round). What miyagi supports today, how far each integration goes, which apps to add next, and what we built this round.

## What makes an integration good

A check is only as good as what it reads. Four levels, worst to best:

1. **Screen only.** OCR on a screenshot. It can be fooled (a word on screen from a menu, a tooltip or the video),
   misreads small text, and sees nothing behind another window. Fine for "open this panel", weak for "you built it".
2. **One-click open.** miyagi creates the lesson file and opens it in the app, so the learner's work lands in the
   lesson folder where checks can read it. Without this, a file check waits for a file saved somewhere else.
3. **Saved files.** The checks read what the learner saves or exports (a model, a workbook, a notebook). Exact, but
   only as fresh as the last save.
4. **Live state.** An extension, add-on or API reports the app's real state now (the unsaved buffer, the terminal's
   exit code, the Blender scene), so a step can pass the moment it is done and never on a screenshot guess.

A good integration reaches level 3 or 4 for every step that changes something, keeps OCR for UI-only steps ("open the
Modifier tab"), and drops OCR checks from steps the real state already proves (OCR there can only block).

## Supported today

| App | Sidebar | How checks read it | Level | Install / open |
|---|---|---|---|---|
| **VS Code** | yes | Companion extension (`vscode-ext/`, `server/workspace/vscode_ext.py`): open folder and file, unsaved buffer, cursor, the terminal's last command with exit code and output. Files on disk, AX editor text, OCR as fallbacks. | 4 | Lesson folder opened by `code -n`; the extension's install is still manual (README "Install") |
| **Jupyter** (in VS Code) | under VS Code | The saved `.ipynb` (`server/checks/notebook.py`): every cell's source, outputs, errors, run order, kernel. Notebook lessons autosave. | 3 (live via VS Code) | VS Code on the lesson folder |
| **Jupyter in the browser** (JupyterLab, Notebook) (new) | under VS Code | The lesson's notebook open in the browser, through the local Jupyter server's REST API (`server/workspace/jupyter_live.py`): its cells and outputs as last saved, wherever it is saved, and the kernel's state now (a busy kernel holds output checks instead of failing them). | 3 for cells, 4 for kernel state | none needed |
| **Terminal** | under VS Code | VS Code: the companion's `command_end` (command + exit code + output). Terminal.app / iTerm2 (new): an opt-in shell hook (`server/workspace/shell_hook.py`) gives every command, its exit code and folder, during lessons only, through the same `command_end` path; output still from OCR / AX (`server/screen/ax.py`, `server/checks/blocks.py`). | 4 in VS Code; 4 for commands + exit codes in Terminal.app with the hook, 1 without | VS Code app page › Terminal app › Turn on (adds one line to `~/.zshrc`) |
| **Blender** | yes | miyagi bridge add-on (`blender-addon/`): live scene, operators, UI geometry; headless dump after a save as fallback (`server/checks/scene_refresh.py`). | 4 | "Open in Blender" makes the .blend and opens it with the bridge loaded (`server/orchestrator/open_in_app.py`) |
| **Excel** (new) | yes | The saved workbook cell by cell (`server/checks/sheets.py`): values, formulas in Excel spelling, cached results, every sheet. | 3 | "Open in Excel" makes the workbook in the lesson folder and opens it (new) |
| **LibreOffice Calc** (new, engine only) | no | Same reader, `.ods` included (LibreOffice formulas converted to Excel spelling). | 3 | "Open in LibreOffice" (new) |
| **Godot** (new) | yes | The saved project (`server/checks/godot.py`): every `.tscn` / `.tres` / `project.godot` read raw and resolved (full node paths and types, properties, scripts and instances by path, signal connections, project name, main scene, input actions, autoloads); `.gd` scripts as code. | 3 | "Open in Godot" makes `project.godot` in the lesson folder and opens the editor on it (new) |
| **Docker** (new) | yes | The local Docker Engine (`server/workspace/docker_state.py`): containers (name, image, state, exit code, ports, compose project / service), images, volumes, networks, from the Engine API on the socket, else the `docker` CLI. Checks read `docker-state.txt`, written fresh before each read. | 4 | none needed |
| **Unreal Engine** (new, MIC-144) | yes | The miyagi script inside the Unreal Editor (`server/workspace/unreal_bridge/miyagi_unreal.py`, Python Editor Script Plugin) posts the open level to `POST /unreal/state` about once a second: actors with label, class or Blueprint, folder, transform, components (mesh, materials, light intensity and color, relative rotation), the Blueprints under `/Game` (parent, components), materials (Base Color input, instance parameters), unsaved flag, default maps, and Play in Editor (sessions, Player Start, distance walked, components that turned or moved). Checks read `unreal-state.txt` (`server/workspace/unreal_state.py`). Live only: no headless read of a saved level yet. | 4 | Free, through the Epic Games Launcher: Get opens unrealengine.com. The learner turns on the Python plugin and runs the script from `~/.miyagi/unreal-bridge/` (Tools › Execute Python Script) |
| **FreeCAD** | yes | Exported files (STL, STEP, DXF, OBJ) and JSON dumps (`server/checks/model_files.py`), screen for the rest. | 3 for exports, 1 otherwise | Install via an allowlisted Homebrew cask |
| **Fusion** | yes | Exported files, screen. Licensed: never installed, "I have it" / "Get it". | 3 for exports, 1 otherwise | none |

Every other app in the plans catalog (Xcode, Unity, Figma, Google Sheets, Onshape, RStudio, Arduino IDE) is
**screen only**. Their plans still start. Until this round the plan page said "Reading your model
through Figma"; it now says "Watching your screen only. Deeper Figma checks are coming.", and the picker's "Soon" line
says "Lessons run here, checked from your screen only."

## Next apps, ranked

Rank = learner demand (catalog plans, first-run picks, how many beginners ask) against how hard a level-3/4
integration is. The first five are each about a day or two of engine work.

| # | App | Demand | Best route | Level it reaches | Effort | Notes |
|---|---|---|---|---|---|---|
| 1 | **Terminal.app / iTerm2** (built Dec 6, level 3/4: see below) | high (`intro-terminal` is a first-run plan) | A shell hook: miyagi adds a `precmd`/`preexec` pair (zsh, bash) that appends `{cmd, exit, cwd, t}` to `~/.miyagi/shell.log`, only while a lesson runs | 4 | S | Same evidence the VS Code companion gives, for learners who use Terminal. Writing to the learner's `.zshrc` needs consent. |
| 2 | **Google Sheets** | high (web, no install, free) | Sheets API with the Google sign-in miyagi already has (read-only `spreadsheets.readonly` scope), fed into the same `sheets.py` view | 4 | M | Needs a new OAuth scope: founder call (privacy copy, Google verification). Until then: screen only. |
| 3 | **Jupyter in the browser** (JupyterLab / Notebook) (built Dec 6, level 3/4: see below) | high (data and AI lessons) | Jupyter Server REST API on localhost (`jupyter server list --json` gives URL + token): contents and kernel state | 4 | S | Reuses `notebook.py`. Today a browser notebook works only if saved in the lesson folder. |
| 4 | **Godot** (built Dec 6, level 3/4: see below) | medium (game dev, free) | File watcher: `.tscn`, `.tres`, `.gd`, `project.godot` are text. Later an `EditorPlugin` like the Blender bridge for live scene state | 3, then 4 | S, then M | Easiest game engine. Free cask, so one-click install works. |
| 5 | **Docker** (built Dec 6, level 3/4: see below) | medium (dev tools) | Docker Engine API on the local socket (`/containers/json`, `/images/json`) or `docker ps --format json` | 4 | S | Exact state, no plugin. |
| 6 | **Xcode** | medium (2 plans) | File watcher on the project (`project.pbxproj`, `.swift`), build results from `xcodebuild` / `.xcresult`, console via the run log | 3 | M | No public plugin API for live state (Xcode extensions only edit source). |
| 7 | **Unity** | medium | Scenes are YAML text (force-text is the default): file watcher. Live: an editor script (`[InitializeOnLoad]`, local HTTP) like the Blender bridge | 3, then 4 | M | Unity Hub install via cask; the editor itself is a big download. |
| 8 | **Figma** | medium (design) | Figma REST API (file JSON) with the learner's token or OAuth; or a development plugin posting the document to localhost | 4 | M | REST needs a token or OAuth app (founder call); a plugin must be started by the learner each time. |
| 9 | **Chrome DevTools** | medium (web dev) | Chrome DevTools Protocol on a debugging port miyagi starts, or a small extension: DOM, console, network | 4 | M | Debug port on the learner's main profile is a security question; a separate profile is safer. |
| 10 | **Photoshop** | medium, licensed | UXP plugin (Photoshop 2022+) or AppleScript `do javascript`: layers, document size, history | 4 | L | Licensed; plugin distribution through Adobe. |
| 11 | **Notion** | low for "learn software" | Notion API with an OAuth integration | 4 | M | Pages only; little to check step by step. |

Also in the catalog and screen only: RStudio (route: its `.R` / `.Rmd` files and the `rstudioapi` session; S),
Arduino IDE (the sketch is a `.ino` text file, `arduino-cli compile` for a real build; S), Onshape (REST API with
OAuth; M).

## Built this round

1. **Spreadsheets, end to end** (`server/checks/sheets.py`, stdlib only, no new dependency).
   - The checks read the saved `.xlsx` / `.xlsm` / `.ods` / `.csv` as text: `row 1: Item | Category`, `A1: Item`,
     `E2: =C2-D2 -> 50`. Before, a check on `budget.xlsx` searched zip bytes and could never pass.
   - A workbook saved in another format next to it counts (`budget.ods` for `budget.xlsx`).
   - Excel and LibreOffice lessons keep their workbook checks as gating checks (like Blender's scene dump), drop the
     OCR checks on those steps, and the lesson builder's prompts get a guide for writing checks against the view.
   - "Excel is ready · Open budget.xlsx in Excel?" makes an empty workbook in the lesson folder and opens it in the
     learner's Excel (or LibreOffice), so their saves land where the checks read.
2. **Honest app list** (`app/src/renderer/src/features/apps/model.ts`).
   - `integrationFor(tool)` says how deep miyagi reads each tool. A plan in a screen-only app says so on its page;
     the picker's "Soon" line says what "soon" means.
   - Excel is a supported app: sidebar, picker, app page, `/Applications` scan, its own glyph.

Tests: `server/checks/tests/test_sheets.py`, new cases in `server/lesson/tests/test_app_lesson.py` and
`server/orchestrator/tests/test_open_in_app.py`, `app/test/integrations.test.ts`.

## Built this round: quick integrations (Dec 6, branch `claude/quick-integrations`)

The small-effort rows of "Next apps": #1, #3, #4 and #5. Each is wired into how steps are checked, tested, and listed
in the app's honest depth line (`features/apps/model.ts`), Settings › Apps and the privacy list ("Your apps", and
"Terminal" for the shell hook, `features/settings/privacy/facts.ts`, same lines in `web/privacy.md`).

| App | Before | After | What it reads now |
|---|---|---|---|
| Terminal.app / iTerm2 | 1-2 (OCR / AX) | 4 for commands and exit codes, with the learner's OK | Each command, its exit code, folder and time. No output (OCR still reads that). |
| Jupyter in the browser | 3 only if saved in the lesson folder | 3 for cells wherever saved, 4 for kernel state | The lesson's open notebook and whether its kernel is busy. |
| Godot | 1 | 3 (+ one-click open) | Saved scenes, resources, project settings, scripts. |
| Docker | 1 | 4 | Containers, images, compose services, volumes, networks. |

1. **Terminal shell hook**: built in parallel by the "app integrations" session (commit 0967ed89, founder decision
   3 below: `server/workspace/shell_hook.py`, `app/src/main/features/shellhook.ts`, the consent screen on the VS
   Code app page). This branch's own version was dropped at the merge so there is one hook, not two.
2. **Jupyter in the browser** (`server/workspace/jupyter_live.py`, `server/checks/notebook.parse_notebook`).
   - Servers from Jupyter's runtime files (`jpserver-*.json`, `nbserver-*.json`), else `jupyter server list --json`;
     localhost only, the server's own token, no proxy, no redirects. Only notebooks with an open session are listed,
     and only the lesson's one is read (named like the step's file, else open inside the lesson folder).
   - The evaluator reads it before the lesson folder's file (`_with_step_notebook`), a `file_contains` on an `.ipynb`
     saved outside the lesson folder finds it, and a busy kernel turns a failing output check into "the cell is still
     running". Off unless the engine enables it (tests and evals stay pure).
3. **Godot** (`server/checks/godot.py`, `open_in_app.py`).
   - `read_for_scan` appends a resolved view after the raw `.tscn` / `.tres` / `project.godot` text (Godot 4 and 3).
   - "Godot is ready · Open this lesson's project in Godot?" writes a minimal `project.godot` (never overwrites) and
     runs `open -n -a Godot --args --path <lesson> -e`. The lesson builder gets `GODOT_GUIDE`.
4. **Docker** (`server/workspace/docker_state.py`).
   - Engine API on the local socket (Docker Desktop, `/var/run/docker.sock`, Colima, OrbStack), else the CLI; a
     remote `DOCKER_HOST` is never read. Names, images, state, exit codes, ports and compose labels only: never env,
     mounts, logs or command lines.
   - A `file_contains` on `docker-state.txt` refreshes it first (at most once a second), like Blender's scene dump.
     The lesson builder gets `DOCKER_GUIDE`.

Tests: `test_jupyter_live.py` (a real Jupyter Server
and ipykernel), `server/checks/tests/test_godot.py`, `server/workspace/tests/test_docker_state.py` (real Docker:
containers, an exit code, a compose project), new cases in `test_open_in_app.py` and `test_app_lesson.py`;
new cases in `app/test/integrations.test.ts`.

Not built: **RStudio** and **Arduino**. Their catalog lessons are mostly `run` steps whose evidence is RStudio's
console or the board, so a file reader alone would not move them off screen only (see "Next apps").

## Built this round: second pass (Dec 6, same branch)

Everything else on the list that can run on the Mac alone, plus video editors. Shared wiring:
`server/checks/app_files.py` (which saved files get a view, which live state files are refreshed before a check reads
them), `server/lesson/app_guides.py` (what the lesson builder is told each check reads), `app_lesson.app_state_file`
(an app-only lesson keeps checks on these files instead of dropping every file check).

| App | Before | After | What it reads now | Verified with |
|---|---|---|---|---|
| Video editors: Shotcut, Kdenlive, OpenShot, Premiere, Final Cut Pro, DaVinci Resolve | 1 | 3 | The saved timeline (`server/checks/video_project.py`: tracks, clips with in/out/position, transitions, titles, effects, markers; Final Cut and Resolve through their FCPXML export) and the exported video (`server/checks/media.py`: length, size, codecs, fps). | see the agent notes below |
| Photoshop | 1 | 3 | A saved `.psd` / `.psb` (`server/checks/psd.py`): every layer with its group path, kind (pixel, text with its words, shape, adjustment, smart object), bounds, opacity, blend mode, visibility, mask, effects. Never pixels. | GIMP 2.10 and ImageMagick 6.9 PSDs, psd-tools as a reference reader; text, shape, adjustment and smart-object blocks are synthetic |
| Unity | 1 | 3 (+ Open in Unity) | Scenes and prefabs resolved (`server/checks/unity.py`): game objects by path, transforms, components, scripts by path, prefab instances, build scenes. | fixtures modelled on Unity 2022 LTS (no Unity here) |
| Xcode | 1 | 3 | `project.pbxproj` resolved (`server/checks/xcode.py`): targets, sources, resources, packages, build settings, schemes. | fixtures modelled on Xcode 15 (no Xcode here) |
| RStudio | 1 | 3 (+ Open in RStudio) | The R scripts / R Markdown in the lesson folder (code checks, as for any code file). Console runs are still the screen. | Open in RStudio flow tested |
| Arduino IDE | 1 | 4 for the build (+ Open in Arduino IDE) | The sketch (code), and `arduino-build.txt`: `arduino-cli compile` of it (ok / failed with the compiler's errors, flash and RAM use), recompiled in the background when the sketch changes. Nothing is uploaded to a board. | a stand-in CLI printing arduino-cli 1.1's output (no arduino-cli here) |
| Chrome DevTools | 1 | 4 (live: Open in Chrome, third pass) | `browser-state.txt` (`server/workspace/browser_state.py`): pages in miyagi's OWN Chrome profile, localhost / file pages only: URL, title, element outline, text, console errors (replayed by Chrome on connect). | real Chromium, live |
| Figma | 1 | 4 (live: plugin ships with the engine, third pass) | `server/workspace/figma_plugin/` (a development plugin, installed to `~/.miyagi/figma-plugin`) posts the current page's layers to `POST /figma/state` on this Mac; `figma-state.txt` (`server/workspace/figma_state.py`). | plugin code run under node with a fake Figma API; not in real Figma |

`/figma/state` is the one write route without the engine token: Figma's plugin iframe can't send it and sends
`Origin: null`. It is answered inside `RequestGuard` before any other route, only for a loopback client and a local
Host, Origin none / `null` / `*.figma.com`, at most 5 MB, and only replaces the Figma document the checks read
(`test_hardening.py::test_figma_plugin_route_is_the_one_tokenless_write`).

## Built this round: third pass (Dec 6): connected apps, Figma and Chrome live

Decided Dec 6: build Google Sheets, Notion and Onshape with the learner's own link or keys, and put Figma and Chrome
live. Each cloud app is opt-in: Settings › Apps › **Connect your accounts** (`app/src/main/features/connections.ts`,
`features/settings/v4/Connections.tsx`) saves it to `~/.miyagi/connections.json` (0600; `server/workspace/connections.py`
reads it); Remove takes it out. Nothing is read until the learner connects it.

| App | How the learner connects it | What a check reads | Verified with |
|---|---|---|---|
| Google Sheets | Share the sheet "Anyone with the link", paste the link | `google-sheet.xlsx`: Google's own .xlsx export of the newest linked sheet, read cell by cell by `sheets.py` (formulas included). No Google sign-in, no cookies; hosts pinned to docs.google.com / *.googleusercontent.com (`server/workspace/google_sheets.py`) | live: Google's public "Class Data" sample sheet |
| Notion | An internal integration's secret; share the lesson pages with it | `notion-state.txt`: pages and databases shared with that integration (blocks, to-dos, properties, rows), api.notion.com only (`server/workspace/notion_state.py`) | Notion API JSON shapes (no account here) |
| Onshape | Read-only API keys from the dev portal | `onshape-state.txt`: the newest document's tabs, features (depths, radii, suppressed, errors), parts, mass properties, variables, assembly instances and mates, cad.onshape.com only (`server/workspace/onshape_state.py`) | Onshape API JSON shapes from its docs (no account here) |
| Figma | Settings › Connect › Figma › Show plugin, then Figma › Plugins › Development › Import plugin from manifest | `figma-state.txt` (second pass). The plugin ships inside `server/` and the engine installs it to `~/.miyagi/figma-plugin` at start | plugin code under node |
| Chrome | The setup card's **Open in Chrome** on a web lesson (miyagi's own profile) | `browser-state.txt` (second pass). Lesson checks on it go in `precision_checks`: a learner on their usual browser is never blocked | real Chromium |

Polling is gentle: Sheets every 5 s, Notion and Onshape every 15 s (Notion allows about 3 calls a second; some Onshape
plans cap API calls a year), and only while a check reads the file.

**Fixed on the way:** the app starts the engine with `MIYAGI_HOME=~/miyagi/engine`, which the new modules had used
to mean `~/.miyagi`: connections, the Chrome profile and the Figma plugin would have landed in the wrong folder. The override is now
`MIYAGI_DOT_DIR` (`server/workspace/tests/test_dot_dir.py`, `app/test/connections.test.ts`).

## Built this round: Unreal Engine (Dec 7, MIC-144, branches `adrian/unreal` and `adrian/unreal-engine`)

| App | Before | After | What it reads now | Verified with |
|---|---|---|---|---|
| Unreal Engine | not in miyagi (a "what should we add next" vote) | 4 while the miyagi script runs in the editor | The open level, its Blueprints and materials, and Play in Editor, posted by the script to `POST /unreal/state`; `unreal-state.txt`. | the script run against a fake `unreal` module; documents modelled on UE 5.4's Basic level. **Not run in real Unreal** (50+ GB, needs a GPU: no Unreal here) |

Why a script and not files: Unreal saves levels and assets as binary `.umap` / `.uasset`, so there is no text file to
watch as for Godot or Unity. The `unreal` Python module (the Python Editor Script Plugin, which the learner may have to
turn on under Edit › Plugins) can read the level only on the editor's game thread, so the script reads on
`register_slate_post_tick_callback` and sends from a background thread.

- `/unreal/state` is an ordinary write route: loopback, JSON, the engine token from `~/.miyagi/engine-tokens/<port>.json`
  (the script reads it like the VS Code companion). No CORS, no exception in `RequestGuard`
  (`test_hardening.py::test_unreal_script_route_is_an_ordinary_guarded_write`).
- A Blueprint's graph (which event calls which node) is not readable from Python. The door lesson is graded on what the
  graph does: in Play in Editor, the door's `DoorMesh` turned or moved compared to the editor level.
- Not built: reading a saved level without the editor (`UnrealEditor-Cmd <project> -run=pythonscript`): slow to start
  (tens of seconds) and the learner has the editor open during a lesson anyway. "Open in Unreal" (make a project in the
  lesson folder and open it) is not built either: the learner makes the project in step 1.
- Each Intro to Unreal lesson has its checks in `unreal_state.LESSON_CHECKS`; `test_unreal_state.py` grades them through
  the real evaluator on the recorded documents (a new project passes lesson 1 and nothing after it; the finished level
  passes all nine; a white lamp or a door that never turned in Play does not pass).

## Verified with the real apps (Dec 6, Linux cloud container)

| Integration | Real app used | Result |
|---|---|---|
| VS Code companion | VS Code 1.149 (Linux, under Xvfb), built `.vsix` installed with `--install-extension` | Every route, the guards, the token, unsaved buffer, terminal exit codes and output, a second window on 8792, and the engine's Python client against the real replies: all work. **Fixed:** a command whose terminal was closed never ended (Run it for me waited 900 s); leftover escape codes in `outputTail`. |
| Excel files | 15 workbooks saved by Microsoft Excel (Apache POI test data), compared cell by cell with openpyxl | 1,462 formulas and every value match. **Fixed:** formulas filled down (Excel's shared formulas) only showed in the first cell; dates read as serial numbers. |
| Excel / LibreOffice lesson | LibreOffice Calc 24.2, driven as a learner (types cells and formulas, saves) | The catalog Excel lesson, end to end in an engine session: Open in Excel makes the workbook, each step passes only once the saved cells are there, as `.xlsx` and `.ods`. **Fixed:** catalog "Just teach me" lessons were never recognised as Excel lessons (their titles don't say Excel); lesson mode made a 0-byte `budget.xlsx` Excel refuses to open. |
| Jupyter | ipykernel 7 through nbclient: print, inline figure, tqdm, an expression, a NameError | The notebook reader and the notebook checks grade the kernel's real output. **Fixed:** a "printed" check on a tuple (`Image shape: (1, 5)`, `df.shape`) was taken for a code check and never read the cell's output. |
| Blender | Blender 4.2 LTS (the oldest supported), 4.5 LTS and 5.3 on Linux, GUI under Xvfb driven with real keys | Open in Blender, every bridge route and guard, live scene checks (fail before the change, pass after), the headless dump after a save: all work. All 134 Blender tests pass on each version. **Fixed:** a learner in Edit Mode broke the bridge (`/state` 500, every scene check failed until they pressed Tab); headless dumps on Blender 4.x called a saved file unsaved. |

| Shell hook | bash 5.2 and zsh 5.9, interactive, sourcing the hook from an rc file | Commands, exit codes (0, 1, 2), `cd` folders, quotes and backslashes logged; nothing logged with no lesson or a dead engine. **Fixed:** a marker without a trailing newline stopped every log line; bash skipped the first command of a fresh history. |
| Jupyter in the browser | Jupyter Server 2.21 + ipykernel, a session opened like JupyterLab, a cell run over the kernel websocket | The live read finds the session, reads the saved outputs through the contents API, and the step's output check passes. |
| Docker | Docker Engine 29.9 + Compose 5.7, alpine | Running container with a port, a container that exited 3, a compose project: socket and CLI read the same facts, the check passes. |
| Godot | none (a Godot binary could not be downloaded here) | Fixtures in Godot 4.3 and 3.5 format only. |

Not possible here: anything macOS-only (screen OCR with Vision, Accessibility, `open -a`, `/Applications` scans), real
Microsoft Excel (Mac / Windows only), and FreeCAD (not installable in this container).

## Still needs a run on the Mac

- **Excel itself.** The reader is checked against files real Excel saved and the lesson against real LibreOffice, but
  `open -a "Microsoft Excel" <file>` and Excel's own Save have not run here. One catalog Excel lesson on Michael's Mac
  settles it.
- **Screen-only checks** (OCR with Vision, Accessibility, the VS Code window binding): macOS only.
- **FreeCAD and Fusion exports** from the real apps.
- **zsh shell integration** in VS Code's terminal (bash was tested).
- **The Terminal hook on macOS** (decision 3 below): Terminal.app and iTerm2 with the Mac's zsh, the consent screen
  in the Electron build.
- **Godot**: a scene saved by the real editor, and Open in Godot with the cask's `Godot.app`.
- **Docker Desktop**: its socket at `~/.docker/run/docker.sock`.

## Open questions for the founder

- **Private Google Sheets**: today a sheet must be shared "Anyone with the link". Private sheets need the
  `spreadsheets.readonly` OAuth scope on the Google sign-in (privacy copy, Google verification).
- **Notion / Onshape OAuth**: today the learner pastes an integration secret / API keys. A one-click "Connect" needs
  a public Notion integration and an Onshape OAuth app registered by miyagi (and their review).
- **Secrets at rest**: `~/.miyagi/connections.json` is plain JSON (0600) so the Python engine can read it, like
  `~/.miyagi/engine-tokens`. Moving it to the Keychain needs the engine to read the Keychain.
- **Terminal consent in the lesson**: today the consent screen is on the VS Code app page. A one-tap card when a
  Terminal lesson starts would need a new card action in `shared/contracts/` (a contract PR).
- **Every catalog app is a supported app now** (sidebar, picker, plan pages). Godot, Docker, Unity, Xcode, RStudio,
  Arduino, Figma, Google Sheets and Onshape have not run on a Mac yet; "Still needs a run on the Mac" lists what to try.
- **Docker's scope**: the state file lists every container and image on the Mac, not just the lesson's. Fine for a
  learner's machine; a stricter version would read only containers started after the lesson began.

## Core requests (app)

- `godotengine.org/download` on main's setup list (`main/safeOpen.ts SETUP_PAGES`), so Godot gets a Get button.

## Founder decisions (Dec 6)

1. **Excel ships as a supported app**, after one Excel lesson on the Mac (steps below).
2. **Google Sheets waits until after launch.** It stays "Soon" (screen only). After launch: a read-only
   `spreadsheets.readonly` scope on Google sign-in, new consent copy, Google's verification, then the Sheets API feeds
   the same `sheets.py` view.
   **Update, Dec 6 (Adrian):** Sheets ships now WITHOUT any Google sign-in scope: the learner shares the sheet
   "Anyone with the link" and pastes the link (third pass above). The OAuth route for private sheets still waits
   until after launch, as decided.
3. **Terminal.app gets exact checks behind a consent screen. Built:**
   - Consent: VS Code app page > "Terminal app" (`features/apps/TerminalChecks.tsx`). Turn on shows exactly what
     changes ("Add one line to ~/.zshrc?", what is noted and when); only Allow installs. Turn off removes it.
   - Install: `app/src/main/features/shellhook.ts` writes `~/.miyagi/shell/hook.zsh` and one marked block in
     `~/.zshrc` (backed up first, symlinks kept, idempotent). zsh only (macOS's default); bash and fish are told so.
   - Engine: `server/workspace/shell_hook.py` + `Engine._shell_loop`: the hook records only while a lesson runs, the
     log is emptied when it ends, each command goes in as a `command_end` (same grading as VS Code's terminal).
   - Tested with a real zsh 5.9: records exit codes, folders, multi-line and UTF-8 commands; nothing outside a
     lesson; Turn off leaves `.zshrc` byte for byte as it was. A lesson's run step passes on a Terminal run, fails on
     a crash, ignores runs in other folders or from before the step.

### The Mac test for Excel (about 10 minutes)

1. Build the app from this branch and open it with Excel installed.
2. Library > Browse plans > Intro to Excel > Start plan. The first lesson is "Enter a budget in cells and ranges".
3. The setup card should say "Excel is ready · Open budget.xlsx in Excel?". Press Open in Excel: Excel opens an
   empty workbook named budget.xlsx (in `~/miyagi/lessons/...`).
4. Do the step in Excel and press Cmd+S. The step should turn green within a few seconds of the save.
5. In the next lesson, type a formula and fill it down (drag the corner). It should pass on every row.

If step 3 or 4 fails, send the engine log (`[open_in_app]` and the check rows); the fix is small either way.

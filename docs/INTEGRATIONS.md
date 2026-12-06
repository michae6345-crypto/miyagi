# Integrations: how deep miyagi reads each app

Dec 6. What miyagi supports today, how far each integration goes, which apps to add next, and what we built this round.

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
| **Terminal** (in VS Code) | under VS Code | The companion's `command_end` (command + exit code + output), `tut run`, then OCR / AX of Terminal.app / iTerm2 (`server/screen/ax.py`, `server/checks/blocks.py`). | 4 in VS Code, 2 in Terminal.app | none needed |
| **Blender** | yes | miyagi bridge add-on (`blender-addon/`): live scene, operators, UI geometry; headless dump after a save as fallback (`server/checks/scene_refresh.py`). | 4 | "Open in Blender" makes the .blend and opens it with the bridge loaded (`server/orchestrator/open_in_app.py`) |
| **Excel** (new) | yes | The saved workbook cell by cell (`server/checks/sheets.py`): values, formulas in Excel spelling, cached results, every sheet. | 3 | "Open in Excel" makes the workbook in the lesson folder and opens it (new) |
| **LibreOffice Calc** (new, engine only) | no | Same reader, `.ods` included (LibreOffice formulas converted to Excel spelling). | 3 | "Open in LibreOffice" (new) |
| **FreeCAD** | yes | Exported files (STL, STEP, DXF, OBJ) and JSON dumps (`server/checks/model_files.py`), screen for the rest. | 3 for exports, 1 otherwise | Install via an allowlisted Homebrew cask |
| **Fusion** | yes | Exported files, screen. Licensed: never installed, "I have it" / "Get it". | 3 for exports, 1 otherwise | none |

Every other app in the plans catalog (Xcode, Godot, Unity, Figma, Docker Desktop, Google Sheets, Onshape, RStudio,
Arduino IDE) is **screen only**. Their plans still start. Until this round the plan page said "Reading your model
through Figma"; it now says "Watching your screen only. Deeper Figma checks are coming.", and the picker's "Soon" line
says "Lessons run here, checked from your screen only."

## Next apps, ranked

Rank = learner demand (catalog plans, first-run picks, how many beginners ask) against how hard a level-3/4
integration is. The first five are each about a day or two of engine work.

| # | App | Demand | Best route | Level it reaches | Effort | Notes |
|---|---|---|---|---|---|---|
| 1 | **Terminal.app / iTerm2** | high (`intro-terminal` is a first-run plan) | A shell hook: miyagi adds a `precmd`/`preexec` pair (zsh, bash) that appends `{cmd, exit, cwd, t}` to `~/.miyagi/shell.log`, only while a lesson runs | 4 | S | Same evidence the VS Code companion gives, for learners who use Terminal. Writing to the learner's `.zshrc` needs consent. |
| 2 | **Google Sheets** | high (web, no install, free) | Sheets API with the Google sign-in miyagi already has (read-only `spreadsheets.readonly` scope), fed into the same `sheets.py` view | 4 | M | Needs a new OAuth scope: founder call (privacy copy, Google verification). Until then: screen only. |
| 3 | **Jupyter in the browser** (JupyterLab / Notebook) | high (data and AI lessons) | Jupyter Server REST API on localhost (`jupyter server list --json` gives URL + token): contents and kernel state | 4 | S | Reuses `notebook.py`. Today a browser notebook works only if saved in the lesson folder. |
| 4 | **Godot** | medium (game dev, free) | File watcher: `.tscn`, `.tres`, `.gd`, `project.godot` are text. Later an `EditorPlugin` like the Blender bridge for live scene state | 3, then 4 | S, then M | Easiest game engine. Free cask, so one-click install works. |
| 5 | **Docker** | medium (dev tools) | Docker Engine API on the local socket (`/containers/json`, `/images/json`) or `docker ps --format json` | 4 | S | Exact state, no plugin. |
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

## Verified with the real apps (Dec 6, Linux cloud container)

| Integration | Real app used | Result |
|---|---|---|
| VS Code companion | VS Code 1.149 (Linux, under Xvfb), built `.vsix` installed with `--install-extension` | Every route, the guards, the token, unsaved buffer, terminal exit codes and output, a second window on 8792, and the engine's Python client against the real replies: all work. **Fixed:** a command whose terminal was closed never ended (Run it for me waited 900 s); leftover escape codes in `outputTail`. |
| Excel files | 15 workbooks saved by Microsoft Excel (Apache POI test data), compared cell by cell with openpyxl | 1,462 formulas and every value match. **Fixed:** formulas filled down (Excel's shared formulas) only showed in the first cell; dates read as serial numbers. |
| Excel / LibreOffice lesson | LibreOffice Calc 24.2, driven as a learner (types cells and formulas, saves) | The catalog Excel lesson, end to end in an engine session: Open in Excel makes the workbook, each step passes only once the saved cells are there, as `.xlsx` and `.ods`. **Fixed:** catalog "Just teach me" lessons were never recognised as Excel lessons (their titles don't say Excel); lesson mode made a 0-byte `budget.xlsx` Excel refuses to open. |
| Jupyter | ipykernel 7 through nbclient: print, inline figure, tqdm, an expression, a NameError | The notebook reader and the notebook checks grade the kernel's real output. **Fixed:** a "printed" check on a tuple (`Image shape: (1, 5)`, `df.shape`) was taken for a code check and never read the cell's output. |
| Blender | Blender 4.2 LTS (the oldest supported), 4.5 LTS and 5.3 on Linux, GUI under Xvfb driven with real keys | Open in Blender, every bridge route and guard, live scene checks (fail before the change, pass after), the headless dump after a save: all work. All 134 Blender tests pass on each version. **Fixed:** a learner in Edit Mode broke the bridge (`/state` 500, every scene check failed until they pressed Tab); headless dumps on Blender 4.x called a saved file unsaved. |

Not possible here: anything macOS-only (screen OCR with Vision, Accessibility, `open -a`, `/Applications` scans), real
Microsoft Excel (Mac / Windows only), and FreeCAD (not installable in this container).

## Still needs a run on the Mac

- **Excel itself.** The reader is checked against files real Excel saved and the lesson against real LibreOffice, but
  `open -a "Microsoft Excel" <file>` and Excel's own Save have not run here. One catalog Excel lesson on Michael's Mac
  settles it.
- **Screen-only checks** (OCR with Vision, Accessibility, the VS Code window binding): macOS only.
- **FreeCAD and Fusion exports** from the real apps.
- **zsh shell integration** in VS Code's terminal (bash was tested).

## Founder decisions (Dec 6)

1. **Excel ships as a supported app**, after one Excel lesson on the Mac (steps below).
2. **Google Sheets waits until after launch.** It stays "Soon" (screen only). After launch: a read-only
   `spreadsheets.readonly` scope on Google sign-in, new consent copy, Google's verification, then the Sheets API feeds
   the same `sheets.py` view.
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

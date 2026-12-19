"""An Excel lesson end to end (Dec 6, integrations): the catalog's "Just teach me" Excel lesson is built from its goal
(its title never says Excel), keeps its workbook checks, offers Open in Excel, makes the workbook in the lesson folder,
and passes each step only when the SAVED workbook has the cells: written the way Excel saves them (shared formulas,
date styles) or, when LibreOffice is installed, typed and saved by real LibreOffice Calc."""
from __future__ import annotations

import asyncio
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from server.checks import sheets
from server.lesson import app_lesson, builder
from server.orchestrator import workspace as wsmod
from server.orchestrator.modules import Modules
from server.orchestrator.tests.test_open_in_app import Fakes, excel_row
from server.orchestrator.tests.test_session import Rig, run
from server.orchestrator.workspace import Workspace

GOAL = ("Teach a complete beginner Excel on a Mac. Type a month of spending into a new workbook with headers for item, "
        "category, planned and actual in row 1 and twelve rows below, then save budget.xlsx.")


def _step(i: int, title: str, checks: list[dict]) -> dict:
    return {"id": f"s{i}", "index": i, "title": title, "file": "budget.xlsx", "kind": "code",
            "instructions": f"{title} in your editor. Save the workbook.", "checks": checks, "precision_checks": [],
            "targets": [], "explanations": [], "hints": [], "common_mistakes": []}


def excel_text_lesson() -> dict:
    """What the text-lesson builder writes for the catalog lesson, checks as SHEET_GUIDE asks for them."""
    fc = lambda cid, label, pat: {"id": cid, "type": "file_contains", "label": label, "file": "budget.xlsx", "pattern": pat}  # noqa: E731
    return {
        "lesson": {"id": "lesson-excel-budget", "title": "Enter a budget in cells and ranges", "goal": GOAL, "mode": "lesson",
                   "libraries": {}},
        "sources": [],
        "steps": [
            _step(1, "Type the headers and rows", [
                {"id": "s1c1", "type": "screen_contains", "label": "headers on screen", "app": "Excel", "pattern": "Planned"},
                fc("s1c2", "Four headers in row 1", r"^row 1: Item \| Category \| Planned \| Actual"),
                fc("s1c3", "Spending rows under them", r"^row [3-9]: \w"),
            ]),
            _step(2, "Work out the difference", [
                fc("s2c1", "A difference formula", r"^E[2-9]:\s*=C\d+-D\d+"),
                fc("s2c2", "Filled down", r"^E4:\s*=C4-D4"),
                fc("s2c3", "A total", r"=SUM\(E2:E\d+\)"),
            ]),
        ],
    }


def test_the_goal_makes_it_an_excel_lesson_and_its_workbook_checks_gate():
    g = builder.normalize_checks(excel_text_lesson(), set())
    assert g["lesson"]["app"]["tool"] == "excel"
    s1, s2 = g["steps"]
    assert [c["type"] for c in s1["checks"]] == ["file_contains", "file_contains"]  # OCR check dropped
    assert len(s2["checks"]) == 3
    # a VIDEO lesson's goal is what the learner typed: it never makes the lesson an Excel one
    video = excel_text_lesson()
    video["lesson"].pop("mode")
    assert app_lesson.work_app(video) is None


@pytest.fixture
def rig(tmp_path, monkeypatch):
    monkeypatch.setenv("TUT_WORKDIR", str(tmp_path))
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(tmp_path / "lessons"))
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr("server.workspace.editor.editor_id", lambda: "vscode")
    monkeypatch.setattr(wsmod, "requirements", lambda g, folder: [excel_row()])
    monkeypatch.setattr(wsmod, "find_resources", lambda g: [])
    # the real checks (server.checks), never the stub evaluator: the point is that the saved cells pass
    r = Rig(tmp_path, modules=Modules(demo=False, force_stubs="lesson,coach,finder,diagrams"))
    r.fakes = Fakes()
    r.s.workspace = Workspace(enabled=True, runner=r.fakes.run)
    return r


async def _open(rig) -> Path:
    await rig.s.load_graph(builder.normalize_checks(excel_text_lesson(), set()))
    for _ in range(3):
        await rig.settle()
        await asyncio.sleep(0.02)
    offers = [c for c in rig.of("card") if "open_in_app" in (c.get("actions") or [])]
    assert offers and offers[-1]["body"] == "Open budget.xlsx in Excel?"
    await rig.s.action("open_in_app", "excel")
    await rig.settle()
    path = Path(rig.s.workdir).resolve() / "budget.xlsx"
    assert ["open", "-a", "Microsoft Excel", str(path)] in rig.fakes.launched
    assert sheets.read_book(path) is not None  # a real (empty) workbook, never a 0-byte file
    return path


async def _saved(rig, path: Path) -> None:
    await rig.s.on_file_change([str(path)])
    await rig.settle()


M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def excel_save(path: Path, rows_xml: str) -> None:
    """Overwrite the workbook as Excel saves it: inline strings, a date style, formulas filled down as one shared one."""
    with zipfile.ZipFile(path) as z:
        parts = {n: z.read(n) for n in z.namelist()}
    parts["xl/worksheets/sheet1.xml"] = f'<worksheet xmlns="{M}"><sheetData>{rows_xml}</sheetData></worksheet>'.encode()
    parts["xl/styles.xml"] = (f'<styleSheet xmlns="{M}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>'
                              "</styleSheet>").encode()
    with zipfile.ZipFile(path, "w") as z:
        for n, data in parts.items():
            z.writestr(n, data)


def _s(ref: str, text: str) -> str:
    return f'<c r="{ref}" t="inlineStr"><is><t>{text}</t></is></c>'


def _n(ref: str, v, style: int = 0) -> str:
    return f'<c r="{ref}" s="{style}"><v>{v}</v></c>'


HEADERS = ('<row r="1">' + "".join(_s(f"{c}1", t) for c, t in zip("ABCD", ("Item", "Category", "Planned", "Actual"))) + "</row>"
           + "".join(f'<row r="{r}">{_s(f"A{r}", i)}{_s(f"B{r}", k)}{_n(f"C{r}", p)}{_n(f"D{r}", a)}{_n(f"F{r}", 46023, 1)}</row>'
                     for r, i, k, p, a in ((2, "Rent", "Home", 1200, 1200), (3, "Food", "Living", 300, 287.5),
                                           (4, "Bus", "Travel", 60, 64))))
FORMULAS = HEADERS.replace("</row><row r=\"3\">", '<c r="E2"><f t="shared" ref="E2:E4" si="0">C2-D2</f><v>0</v></c></row><row r="3">', 1) \
    .replace("</row><row r=\"4\">", '<c r="E3"><f t="shared" si="0"/><v>12.5</v></c></row><row r="4">', 1) \
    .replace(f'{_n("F4", 46023, 1)}</row>', f'{_n("F4", 46023, 1)}<c r="E4"><f t="shared" si="0"/><v>-4</v></c></row>'
             '<row r="5"><c r="E5"><f>SUM(E2:E4)</f><v>8.5</v></c></row>')


def test_excel_lesson_passes_on_the_saved_cells(rig):
    async def go():
        path = await _open(rig)
        await _saved(rig, path)  # the empty workbook: nothing to pass yet
        assert not rig.of("step.passed")
        excel_save(path, HEADERS)
        await _saved(rig, path)
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"]
        assert "2026-01-01" in sheets.sheet_view(path)  # a date cell reads as a date
        excel_save(path, HEADERS.replace("</row>", "", 0))  # step 2 before the formulas: not yet
        await _saved(rig, path)
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1"]
        excel_save(path, FORMULAS)  # filled down: Excel keeps E3 and E4 as pointers to E2's formula
        await _saved(rig, path)
        assert [p["stepId"] for p in rig.of("step.passed")] == ["s1", "s2"]

    run(go())


def _uno_python() -> str | None:
    if not shutil.which("soffice"):
        return None
    for py in ("/usr/bin/python3", "/usr/local/bin/python3", sys.executable):
        if shutil.which(py) and subprocess.run([py, "-c", "import uno"], capture_output=True).returncode == 0:
            return py
    return None


@pytest.mark.skipif(_uno_python() is None, reason="LibreOffice (soffice + python uno) is not installed")
@pytest.mark.parametrize("ext", [".xlsx", ".ods"])
def test_real_libreoffice_learner_passes_both_steps(rig, ext, tmp_path):
    py = _uno_python()
    helper = Path(__file__).with_name("lo_learner.py")

    async def go():
        g = builder.normalize_checks(excel_text_lesson(), set())
        if ext == ".ods":  # a LibreOffice lesson: the same checks on budget.ods
            for st in g["steps"]:
                st["file"] = "budget.ods"
                for c in st["checks"]:
                    c["file"] = "budget.ods"
        await rig.s.load_graph(g)
        for _ in range(3):
            await rig.settle()
            await asyncio.sleep(0.02)
        await rig.s.action("open_in_app", "excel")
        await rig.settle()
        path = Path(rig.s.workdir).resolve() / f"budget{ext}"
        assert path.is_file()
        for i, step in enumerate(("headers", "formulas"), 1):
            out = subprocess.run([py, str(helper), str(path), step, str(2100 + i + (10 if ext == ".ods" else 0))],
                                 capture_output=True, text=True, timeout=180)
            assert out.returncode == 0, out.stderr[-2000:]
            await _saved(rig, path)
            assert [p["stepId"] for p in rig.of("step.passed")] == [f"s{k}" for k in range(1, i + 1)], sheets.sheet_view(path)

    run(go())


def test_lesson_mode_makes_a_step_workbook_never_an_empty_file(rig):
    run(rig.s.load_graph(builder.normalize_checks(excel_text_lesson(), set())))
    path = Path(rig.s.workdir) / "budget.xlsx"
    path.unlink(missing_ok=True)
    rig.s._ensure_step_file({"file": "budget.xlsx"})
    assert path.stat().st_size > 0 and sheets.read_book(path) is not None  # Excel opens it; a 0-byte .xlsx it refuses
    rig.s._ensure_step_file({"file": "notes.txt"})
    assert (Path(rig.s.workdir) / "notes.txt").stat().st_size == 0  # other files: as before


def _vscode_launches(launched: list[list[str]]) -> list[list[str]]:
    return [a for a in launched if "Microsoft Excel" not in a]  # the workspace runner starts nothing else


def test_lesson_mode_excel_lesson_never_opens_vscode(rig):
    # Dec 19 (first-lesson harness): load_graph opened VS Code full screen on budget.xlsx before the learner pressed
    # Open in Excel, and Start opened it again. An app lesson (lesson.app) happens in its app, never in VS Code.
    async def go():
        await _open(rig)
        await rig.s.action("start")
        await rig.settle()

    run(go())
    assert not _vscode_launches(rig.fakes.launched), rig.fakes.launched


def test_lesson_mode_excel_lesson_on_a_mac_without_vscode_never_says_vscode_not_found(rig):
    from server.orchestrator.tests.test_editor_missing import CARD, ITEM

    rig.s.workspace.editor_check = lambda: (dict(CARD), dict(ITEM))  # no VS Code on this Mac

    async def go():
        await _open(rig)
        await rig.s.action("start")
        await rig.settle()

    run(go())
    assert not [c for c in rig.of("card") if c.get("title") == "VS Code not found"]
    assert not rig.s._no_editor


def test_library_tags_an_app_lesson_with_its_app_never_vscode():
    # Dec 19 (first-lesson harness): the Library showed a VS Code tag on the Excel and Blender lessons (a step file,
    # budget.xlsx / donut.blend, counted as VS Code). The contract's LessonTool has "excel"; Blender gets no tag yet.
    from server.lesson import library
    from server.orchestrator.tests.test_open_in_app import graph as blender_graph

    assert library.tools(builder.normalize_checks(excel_text_lesson(), set())) == ["excel"]
    assert library.tools(blender_graph()) == []
    code = excel_text_lesson()
    code["lesson"].pop("mode")  # no lesson.app: a code lesson's step file still means VS Code
    for st in code["steps"]:
        st["file"] = "budget.py"
    assert library.tools(code) == ["vscode"]

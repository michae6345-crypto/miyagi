"""Spreadsheets as the checks read them (Dec 6, integrations): .xlsx / .ods / .csv cell by cell, formulas in Excel's
spelling with their saved values, and file_contains / file_exists on a workbook graded on its cells."""
from __future__ import annotations

import zipfile
from pathlib import Path

from server.checks import sheets
from server.checks.evaluator import RunContext, evaluate_step, read_for_scan

M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def write_xlsx(path: Path, sheet_xml: dict[str, str], shared: list[str]) -> Path:
    """A workbook laid out the way Excel saves one: shared strings, a rels file, sheets in their own parts."""
    names = list(sheet_xml)
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", f'<workbook xmlns="{M}" xmlns:r="{R}"><sheets>' + "".join(
            f'<sheet name="{n}" sheetId="{i}" r:id="rId{i}"/>' for i, n in enumerate(names, 1)) + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(
                       f'<Relationship Id="rId{i}" Type="x" Target="worksheets/s{i}.xml"/>' for i in range(1, len(names) + 1))
                   + "</Relationships>")
        z.writestr("xl/sharedStrings.xml", f'<sst xmlns="{M}">' + "".join(
            f"<si><t>{s}</t></si>" if s != "rich" else "<si><r><t>Ri</t></r><r><t>ch</t></r><rPh><t>x</t></rPh></si>"
            for s in shared) + "</sst>")
        for i, n in enumerate(names, 1):
            z.writestr(f"xl/worksheets/s{i}.xml", f'<worksheet xmlns="{M}"><sheetData>{sheet_xml[n]}</sheetData></worksheet>')
    return path


BUDGET = (
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>'
    '<c r="D1" t="s"><v>3</v></c></row>'
    '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="inlineStr"><is><t>Home</t></is></c><c r="C2"><v>1200.0</v></c>'
    '<c r="D2"><v>1150</v></c><c r="E2"><f>C2-D2</f><v>50</v></c></row>'
    '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="C3"><v>0.30000000000000004</v></c><c r="F3" t="b"><v>1</v></c></row>'
    '<row r="14"><c r="E14"><f>SUM(E2:E13)</f><v>50</v></c><c r="F14" t="str"><f>A2&amp;"!"</f><v>Rent!</v></c></row>'
)


def budget(tmp: Path) -> Path:
    return write_xlsx(tmp / "budget.xlsx", {"Budget": BUDGET, "Summary": '<row r="1"><c r="A1" t="s"><v>6</v></c></row>'},
                      ["Item", "Category", "Planned", "Actual", "Rent", "Food", "rich"])


def test_xlsx_view_reads_cells_formulas_and_values(tmp_path):
    view = sheets.sheet_view(budget(tmp_path))
    lines = view.splitlines()
    assert lines[0] == "# sheet Budget (A1:F14)"
    assert "row 1: Item | Category | Planned | Actual" in lines
    assert "row 2: Rent | Home | 1200 | 1150 | 50" in lines
    assert "row 3: Food |  | 0.3 |  |  | TRUE" in lines  # empty cells in between keep their slot
    assert "A1: Item" in lines and "B2: Home" in lines and "C2: 1200" in lines and "C3: 0.3" in lines
    assert "E2: =C2-D2 -> 50" in lines
    assert "E14: =SUM(E2:E13) -> 50" in lines
    assert 'F14: =A2&"!" -> Rent!' in lines
    assert "# sheet Summary (A1:A1)" in lines and "A1: Rich" in view.split("# sheet Summary")[1]  # runs joined, no rPh


def test_ods_view_with_repeats_and_libreoffice_formulas(tmp_path):
    T, O, X = ("urn:oasis:names:tc:opendocument:xmlns:table:1.0", "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
               "urn:oasis:names:tc:opendocument:xmlns:text:1.0")
    content = (
        f'<office:document-content xmlns:office="{O}" xmlns:table="{T}" xmlns:text="{X}"><office:body><office:spreadsheet>'
        '<table:table table:name="Budget">'
        '<table:table-row><table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell>'
        '<table:table-cell table:number-columns-repeated="2"/>'
        '<table:table-cell office:value-type="float" office:value="12"><text:p>12</text:p></table:table-cell>'
        '<table:table-cell table:number-columns-repeated="16380"/></table:table-row>'
        '<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="float" office:value="1"/>'
        '</table:table-row>'
        '<table:table-row><table:table-cell table:formula="of:=SUM([.A2:.A3];[$Other.B1])" office:value-type="float" '
        'office:value="2"/></table:table-row>'
        '<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/>'
        "</table:table-row></table:table></office:spreadsheet></office:body></office:document-content>")
    p = tmp_path / "budget.ods"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.spreadsheet")
        z.writestr("content.xml", content)
    lines = sheets.sheet_view(p).splitlines()
    assert lines[0] == "# sheet Budget (A1:D4)"
    assert "row 1: Item |  |  | 12" in lines and "D1: 12" in lines
    assert "A2: 1" in lines and "A3: 1" in lines
    assert "A4: =SUM(A2:A3,Other!B1) -> 2" in lines


def test_csv_and_bad_files(tmp_path):
    (tmp_path / "t.csv").write_text("Item,Cost\nRent,1200\n")
    assert "row 2: Rent | 1200" in sheets.sheet_view(tmp_path / "t.csv")
    (tmp_path / "broken.xlsx").write_text("not a zip")
    assert sheets.sheet_view(tmp_path / "broken.xlsx") is None
    assert sheets.sheet_view(tmp_path / "missing.xlsx") is None
    assert sheets.read_book(None) is None


def test_ods_formula_spelling():
    assert sheets.ods_formula("of:=IF([.A1]>0;\"a;b\";[.B2])") == '=IF(A1>0,"a;b",B2)'
    assert sheets.ods_formula("of:=[$'My Sheet'.$A$1]") == "=My Sheet!$A$1"


def test_new_workbook_opens_empty_and_never_overwrites(tmp_path):
    for ext in (".xlsx", ".xlsm", ".ods"):
        p = tmp_path / f"new{ext}"
        assert sheets.new_workbook(p, sheet="Bud[get]")
        book = sheets.read_book(p)
        assert book is not None and len(book.sheets) == 1 and book.sheets[0].cells == {}
        assert sheets.sheet_view(p).startswith("# sheet ")
    with zipfile.ZipFile(tmp_path / "new.ods") as z:
        first = z.infolist()[0]
        assert first.filename == "mimetype" and first.compress_type == zipfile.ZIP_STORED
    full = budget(tmp_path)
    before = full.read_bytes()
    assert sheets.new_workbook(full) and full.read_bytes() == before  # content stays
    assert not sheets.new_workbook(tmp_path / "x.csv")
    assert not list(tmp_path.glob(".*miyagi-tmp"))


def test_sibling_finds_the_same_workbook_in_another_format(tmp_path):
    (tmp_path / "Budget.ods").write_bytes(b"x")
    (tmp_path / "~$budget.xlsx").write_bytes(b"lock")
    assert sheets.sibling(tmp_path / "budget.xlsx") == tmp_path / "Budget.ods"
    assert sheets.sibling(tmp_path / "other.xlsx") is None
    assert sheets.sibling(tmp_path / "notes.txt") is None


# ------------------------------------------------------------------ the evaluator reads the cells

def _step(checks):
    return {"id": "s1", "index": 1, "title": "Budget", "checks": checks}


def test_file_contains_on_a_workbook_grades_its_cells(tmp_path):
    budget(tmp_path)
    ctx = RunContext(workdir=str(tmp_path))
    checks = [
        {"id": "c1", "type": "file_contains", "label": "headers", "file": "budget.xlsx", "pattern": r"^row 1: Item \| Category"},
        {"id": "c2", "type": "file_contains", "label": "difference", "file": "budget.xlsx", "pattern": r"^E\d+:\s*=C\d+-D\d+"},
        {"id": "c3", "type": "file_contains", "label": "total", "file": "budget.xlsx", "pattern": r"=SUM\(E2:E1[0-9]\)"},
        {"id": "c4", "type": "file_contains", "label": "average", "file": "budget.xlsx", "pattern": r"=AVERAGE\("},
    ]
    res = {r["checkId"]: r for r in evaluate_step(_step(checks), ctx)}
    assert [res[k]["status"] for k in ("c1", "c2", "c3", "c4")] == ["pass", "pass", "pass", "fail"]
    assert res["c4"]["detail"] == "not in budget.xlsx yet"
    assert "PK" not in read_for_scan(tmp_path / "budget.xlsx")  # never the zip bytes


def test_missing_workbook_and_sibling_format(tmp_path):
    ctx = RunContext(workdir=str(tmp_path))
    c = {"id": "c1", "type": "file_contains", "label": "headers", "file": "budget.xlsx", "pattern": r"^A1:\s*Item$"}
    e = {"id": "c2", "type": "file_exists", "label": "saved", "file": "budget.xlsx"}
    res = evaluate_step(_step([c, e]), ctx)
    assert [r["status"] for r in res] == ["fail", "fail"] and res[0]["detail"] == "budget.xlsx not found"
    sheets.new_workbook(tmp_path / "budget.ods")  # LibreOffice saved it as .ods
    res = evaluate_step(_step([c, e]), ctx)
    assert res[0]["status"] == "fail" and res[0]["detail"] == "not in budget.ods yet"
    assert res[1]["status"] == "pass" and res[1]["detail"] == "budget.ods saved"


def test_unreadable_workbook_is_not_in_yet(tmp_path):
    (tmp_path / "budget.xlsx").write_bytes(b"PK\x03\x04garbage Item")
    ctx = RunContext(workdir=str(tmp_path))
    c = {"id": "c1", "type": "file_contains", "label": "x", "file": "budget.xlsx", "pattern": "Item"}
    assert evaluate_step(_step([c]), ctx)[0]["status"] == "fail"


# ------------------------------------------------------------------ found against real Excel files (Dec 6)

def test_formula_filled_down_reads_in_every_cell(tmp_path):
    """Excel saves a fill-down once ("shared"): E3 and E4 only point at E2's formula."""
    rows = ('<row r="2"><c r="E2"><f t="shared" ref="E2:E4" si="0">C2-D2+$A$1</f><v>1</v></c></row>'
            '<row r="3"><c r="E3"><f t="shared" si="0"/><v>2</v></c></row>'
            '<row r="4"><c r="E4"><f t="shared" si="0"/><v>3</v></c><c r="F4"><f t="shared" ref="F4:H4" si="1">LOG10(E4)&amp;"E4"</f>'
            '<v>0</v></c><c r="G4"><f t="shared" si="1"/><v>0</v></c></row>')
    lines = sheets.sheet_view(write_xlsx(tmp_path / "f.xlsx", {"S": rows}, [])).splitlines()
    assert "E3: =C3-D3+$A$1 -> 2" in lines and "E4: =C4-D4+$A$1 -> 3" in lines
    assert 'G4: =LOG10(F4)&"E4" -> 0' in lines  # function names and string literals never move


def test_shift_formula():
    assert sheets.shift_formula("SUM(A1:B2)*$C$1+Sheet2!D4", 2, 1) == "SUM(B3:C4)*$C$1+Sheet2!E6"
    assert sheets.shift_formula("A$1+$A1", 3, 3) == "D$1+$A4"


def test_dates_read_as_dates(tmp_path):
    rows = ('<row r="1"><c r="A1" s="1"><v>38971</v></c><c r="B1" s="2"><v>41129.95764</v></c><c r="C1" s="3"><v>0.5625</v></c>'
            '<c r="D1"><v>38971</v></c><c r="E1" s="4"><v>12.5</v></c></row>')
    p = write_xlsx(tmp_path / "d.xlsx", {"S": rows}, [])
    with zipfile.ZipFile(p, "a") as z:
        z.writestr("xl/styles.xml", f'<styleSheet xmlns="{M}"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd h:mm"/>'
                   '<numFmt numFmtId="165" formatCode="[$-409]h:mm AM/PM"/><numFmt numFmtId="166" formatCode="&quot;Day&quot; 0.0"/></numFmts>'
                   '<cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>')
    lines = sheets.sheet_view(p).splitlines()
    assert "A1: 2006-09-11" in lines and "B1: 2012-08-08 22:59" in lines and "C1: 13:30" in lines
    assert "D1: 38971" in lines and "E1: 12.5" in lines  # no date style / a quoted "Day": numbers stay numbers
    assert sheets.excel_date("0", date1904=True) == "00:00" and sheets.excel_date("1", date1904=True) == "1904-01-02"


def test_row_lines_keep_each_cells_column(tmp_path):
    rows = '<row r="1"><c r="B1" t="inlineStr"><is><t>Item</t></is></c></row><row r="5"><c r="E5"><v>8.5</v></c></row>'
    lines = sheets.sheet_view(write_xlsx(tmp_path / "r.xlsx", {"S": rows}, [])).splitlines()
    assert "row 1: Item" in lines and "row 5:  |  |  | 8.5" in lines  # B is the first used column

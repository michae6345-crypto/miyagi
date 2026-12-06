"""A spreadsheet as the checks read it (Dec 6, integrations): the learner's saved workbook, cell by cell, with each
formula and the value Excel last computed for it. Pure and stdlib only (zipfile + ElementTree): no openpyxl, nothing
runs, the workbook is never written.

Before this, a file_contains check on "budget.xlsx" searched the zip's compressed bytes, so an Excel lesson could only
be graded by OCR on the cell grid. Now the check reads this text view of the saved file:

    # sheet Budget (A1:D13)
    row 1: Item | Category | Planned | Actual
    row 2: Rent | Home | 1200 | 1200
    A1: Item
    B1: Category
    ...
    E2: =C2-D2 -> 0
    E14: =SUM(E2:E13) -> 35.5

  - one "# sheet <name> (<range>)" header per sheet, in workbook order
  - one "row <n>:" line per non-empty row, cells joined by " | " from the sheet's first used column (an empty cell
    keeps its slot, so a total in E5 reads "row 5:  |  |  |  | 8.5")
  - dates read as dates ("2006-09-11", "2012-08-08 22:59"), the way the cell's number format shows them
  - a formula filled down or across (Excel saves it once, "shared") reads in every cell it fills
  - one "<ref>: <value>" line per non-empty cell; a formula cell reads "<ref>: =<formula> -> <cached value>"
    (no " -> " part when the app saved no value for it). Formulas are in Excel's spelling (=SUM(C2:C13)), also when
    the file came from LibreOffice (of:=SUM([.C2:.C13]))
  - numbers are written short: 1200, 0.25, 35.5 (never 1200.0 or 0.30000000000000004)

    is_sheet(path)          a workbook this module reads (.xlsx .xlsm .ods; .csv .tsv are text already)
    read_book(path)         Book(sheets=[Sheet(name, cells{(row, col): Cell(value, formula)})]) or None
    sheet_view(path)        the text view above, or None when the file is not a workbook it can read
    sibling(path)           the same workbook saved in another format next to it (budget.ods for budget.xlsx)
    new_workbook(path)      write an empty workbook (.xlsx / .xlsm / .ods) Excel, Numbers and LibreOffice open

Sizes are bounded: a member over MAX_MEMBER bytes uncompressed is not read (a zip bomb reads as "not a workbook"), and
the view stops at MAX_CELLS cells.
"""
from __future__ import annotations

import csv
import io
import os
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET

BOOK_EXTS = (".xlsx", ".xlsm", ".ods")
TEXT_EXTS = (".csv", ".tsv")
SHEET_EXTS = BOOK_EXTS + TEXT_EXTS
MAX_MEMBER = 40 * 1024 * 1024  # uncompressed bytes of one zip member
MAX_CELLS = 20_000  # cells in the view (a lesson workbook has dozens)
MAX_REPEAT = 1_000  # an ODS row / cell "repeated" more than this is the sheet's empty tail, never content

_NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "pr": "http://schemas.openxmlformats.org/package/2006/relationships",
    "office": "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
    "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
    "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
}
_REF = re.compile(r"^([A-Z]+)([0-9]+)$")


@dataclass
class Cell:
    value: str = ""
    formula: str | None = None  # Excel spelling with its leading "=", or None


@dataclass
class Sheet:
    name: str
    cells: dict[tuple[int, int], Cell] = field(default_factory=dict)  # (row, col), both 1-based


@dataclass
class Book:
    path: Path
    sheets: list[Sheet] = field(default_factory=list)


def is_sheet(path: str | os.PathLike | None) -> bool:
    """A workbook this module turns into text (.xlsx .xlsm .ods). CSV / TSV are text already and read as they are."""
    return bool(path) and os.fspath(path).lower().endswith(BOOK_EXTS)


def col_letters(col: int) -> str:
    out = ""
    while col > 0:
        col, rem = divmod(col - 1, 26)
        out = chr(65 + rem) + out
    return out


def col_number(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n


def short_number(text: str) -> str:
    """'1200.0' -> '1200', '0.30000000000000004' -> '0.3', '1E-3' -> '0.001'; anything else unchanged."""
    try:
        f = float(text)
    except (TypeError, ValueError):
        return text
    if f != f or f in (float("inf"), float("-inf")):
        return text
    if f == int(f) and abs(f) < 1e15:
        return str(int(f))
    return f"{f:.10g}"


# ------------------------------------------------------------------ xlsx / xlsm

def _member(z: zipfile.ZipFile, name: str) -> bytes | None:
    try:
        info = z.getinfo(name)
    except KeyError:
        return None
    if info.file_size > MAX_MEMBER:
        return None
    return z.read(info)


def _xml(z: zipfile.ZipFile, name: str) -> ET.Element | None:
    data = _member(z, name)
    if data is None:
        return None
    try:
        return ET.fromstring(data)
    except ET.ParseError:
        return None


def _text_of(node: ET.Element | None) -> str:
    """A shared / inline string: its own <t>, or the <t> of each rich-text run (<r>); phonetic hints (<rPh>) left out."""
    if node is None:
        return ""
    m = _NS["m"]
    parts = []
    for child in node:
        if child.tag == f"{{{m}}}t":
            parts.append(child.text or "")
        elif child.tag == f"{{{m}}}r":
            parts += [t.text or "" for t in child.findall("m:t", _NS)]
    return "".join(parts)


def _sheet_targets(z: zipfile.ZipFile) -> list[tuple[str, str]]:
    """[(sheet name, zip member)] in workbook order."""
    wb = _xml(z, "xl/workbook.xml")
    rels = _xml(z, "xl/_rels/workbook.xml.rels")
    if wb is None:
        return []
    targets: dict[str, str] = {}
    if rels is not None:
        for rel in rels.findall("pr:Relationship", _NS):
            t = rel.get("Target") or ""
            t = t.lstrip("/") if t.startswith("/") else f"xl/{t}"
            targets[rel.get("Id") or ""] = os.path.normpath(t).replace(os.sep, "/")
    out = []
    for i, sh in enumerate(wb.findall("m:sheets/m:sheet", _NS), 1):
        rid = sh.get(f"{{{_NS['r']}}}id") or ""
        out.append((sh.get("name") or f"Sheet{i}", targets.get(rid) or f"xl/worksheets/sheet{i}.xml"))
    return out


# ---- dates: Excel stores a date as a number and says "date" only in the cell's number format (xl/styles.xml)

_DATE_IDS = frozenset(range(14, 23)) | {45, 46, 47}  # Excel's built-in date / time formats
_QUOTED = re.compile(r'"[^"]*"|\\.|\[[^\]]*\]')


def _is_date_code(code: str) -> bool:
    """A custom number format that shows a date or time ("yyyy-mm-dd", "d/m/yy h:mm"): its letters outside quoted
    text, escapes and [colour] / [$-locale] brackets include d, m, y, h or s."""
    bare = _QUOTED.sub("", code or "").lower()
    return bool(re.search(r"[dmyhs]", bare)) and "general" not in bare


def _date_styles(z: zipfile.ZipFile) -> set[int]:
    """The cellXfs indexes (a cell's s="...") whose number format is a date or time."""
    st = _xml(z, "xl/styles.xml")
    if st is None:
        return set()
    custom = {int(n.get("numFmtId") or -1): n.get("formatCode") or "" for n in st.findall("m:numFmts/m:numFmt", _NS)}
    out = set()
    for i, xf in enumerate(st.findall("m:cellXfs/m:xf", _NS)):
        try:
            fid = int(xf.get("numFmtId") or 0)
        except ValueError:
            continue
        if fid in _DATE_IDS or (fid in custom and _is_date_code(custom[fid])):
            out.add(i)
    return out


def excel_date(raw: str, date1904: bool = False) -> str:
    """An Excel serial date as ISO text: 38971 -> "2006-09-11", 41129.95764 -> "2012-08-08 22:59" (a time of day
    alone, under 1: "13:30"). Anything that is not a number stays as it is."""
    import datetime as _dt

    try:
        f = float(raw)
    except (TypeError, ValueError):
        return raw
    if not (-1 < f < 2958466):  # past 9999-12-31: not a date Excel can show
        return raw
    if 0 <= f < 1:
        secs = round(f * 86400)
        return f"{secs // 3600:02d}:{secs % 3600 // 60:02d}" + (f":{secs % 60:02d}" if secs % 60 else "")
    base = _dt.datetime(1904, 1, 1) if date1904 else _dt.datetime(1899, 12, 30)  # 1900 system: Excel's 1900 leap bug
    when = base + _dt.timedelta(seconds=round(f * 86400))
    if when.hour == when.minute == when.second == 0:
        return when.strftime("%Y-%m-%d")
    return when.strftime("%Y-%m-%d %H:%M" + (":%S" if when.second else ""))


# ---- shared formulas: a formula filled down / across is saved once; the other cells only point at it

_TOKEN = re.compile(r'"[^"]*"|(?<![A-Za-z0-9_.])(\$?)([A-Z]{1,3})(\$?)([0-9]+)(?![0-9A-Za-z_(])')


def shift_formula(formula: str, drow: int, dcol: int) -> str:
    """The master's formula as the cell drow rows down and dcol columns across shows it: relative references move,
    $-anchored parts stay, string literals and function names are left alone ("C2-D2" -> "C3-D3")."""
    def move(m: re.Match) -> str:
        if m.group(2) is None:  # a string literal
            return m.group(0)
        cabs, col, rabs, row = m.group(1), m.group(2), m.group(3), int(m.group(4))
        c = col_number(col) + (0 if cabs else dcol)
        r = row + (0 if rabs else drow)
        if c < 1 or r < 1:
            return m.group(0)
        return f"{cabs}{col_letters(c)}{rabs}{r}"

    return _TOKEN.sub(move, formula)


def _read_xlsx(path: Path) -> Book | None:
    try:
        z = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError):
        return None
    with z:
        shared: list[str] = []
        sst = _xml(z, "xl/sharedStrings.xml")
        if sst is not None:
            shared = [_text_of(si) for si in sst.findall("m:si", _NS)]
        dates = _date_styles(z)
        wb = _xml(z, "xl/workbook.xml")
        pr = wb.find("m:workbookPr", _NS) if wb is not None else None
        date1904 = pr is not None and (pr.get("date1904") or "").lower() in ("1", "true")
        book = Book(path=path)
        count = 0
        for name, member in _sheet_targets(z):
            root = _xml(z, member)
            sheet = Sheet(name=name)
            book.sheets.append(sheet)
            if root is None:
                continue
            masters: dict[str, tuple[str, int, int]] = {}  # si -> (formula, row, col) of the cell that holds it
            for c in root.iter(f"{{{_NS['m']}}}c"):
                m = _REF.match(c.get("r") or "")
                if not m:
                    continue
                kind = c.get("t") or "n"
                f = c.find("m:f", _NS)
                v = c.find("m:v", _NS)
                raw = v.text if v is not None and v.text is not None else ""
                if kind == "s":
                    try:
                        value = shared[int(raw)]
                    except (ValueError, IndexError):
                        value = ""
                elif kind == "inlineStr":
                    value = _text_of(c.find("m:is", _NS))
                elif kind == "b":
                    value = "TRUE" if raw == "1" else "FALSE" if raw == "0" else raw
                elif kind in ("str", "e"):
                    value = raw
                else:
                    try:
                        style = int(c.get("s") or 0)
                    except ValueError:
                        style = 0
                    value = excel_date(raw, date1904) if raw and style in dates else short_number(raw)
                row_n, col_n = int(m.group(2)), col_number(m.group(1))
                text = f.text if f is not None and f.text else None
                if f is not None and f.get("t") == "shared" and f.get("si") is not None:
                    si = f.get("si")
                    if text:
                        masters[si] = (text, row_n, col_n)
                    elif si in masters:
                        base, r0, c0 = masters[si]
                        text = shift_formula(base, row_n - r0, col_n - c0)
                formula = f"={text}" if text else None
                if not value and not formula:
                    continue
                sheet.cells[(row_n, col_n)] = Cell(value=value, formula=formula)
                count += 1
                if count >= MAX_CELLS:
                    return book
        return book


# ------------------------------------------------------------------ ods

_ODS_REF = re.compile(r"\[\$?'?([^\]'.]*)'?\.(\$?[A-Z]+\$?[0-9]+)(?::\$?'?[^\]'.]*'?\.(\$?[A-Z]+\$?[0-9]+))?\]")


def ods_formula(text: str) -> str:
    """'of:=SUM([.C2:.C13])' -> '=SUM(C2:C13)'; '[$Data.A1]' -> 'Data!A1'; ';' between arguments -> ','."""
    body = re.sub(r"^(?:of|oooc|msoxl):", "", text or "")
    if not body.startswith("="):
        body = "=" + body

    def ref(m: re.Match) -> str:
        sheet, a, b = m.group(1), m.group(2), m.group(3)
        out = f"{a}:{b}" if b else a
        return f"{sheet}!{out}" if sheet else out

    body = _ODS_REF.sub(ref, body)
    # argument separators outside string literals
    parts = re.split(r'("[^"]*")', body)
    return "".join(p if p.startswith('"') else p.replace(";", ",") for p in parts)


def _ods_text(cell: ET.Element) -> str:
    lines = []
    for p in cell.findall("text:p", _NS):
        lines.append("".join(p.itertext()))
    return "\n".join(lines)


def _read_ods(path: Path) -> Book | None:
    try:
        z = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError):
        return None
    with z:
        root = _xml(z, "content.xml")
    if root is None:
        return None
    T, O = _NS["table"], _NS["office"]
    book = Book(path=path)
    count = 0
    for tbl in root.iter(f"{{{T}}}table"):
        sheet = Sheet(name=tbl.get(f"{{{T}}}name") or f"Sheet{len(book.sheets) + 1}")
        book.sheets.append(sheet)
        row = 0
        for tr in tbl.iter(f"{{{T}}}table-row"):
            rrep = min(int(tr.get(f"{{{T}}}number-rows-repeated") or 1), MAX_REPEAT)
            cells: list[tuple[int, Cell]] = []
            col = 0
            for tc in tr:
                if tc.tag not in (f"{{{T}}}table-cell", f"{{{T}}}covered-table-cell"):
                    continue
                crep = int(tc.get(f"{{{T}}}number-columns-repeated") or 1)
                vtype = tc.get(f"{{{O}}}value-type")
                formula = tc.get(f"{{{T}}}formula")
                if vtype in ("float", "percentage", "currency"):
                    value = short_number(tc.get(f"{{{O}}}value") or _ods_text(tc))
                elif vtype == "boolean":
                    value = "TRUE" if (tc.get(f"{{{O}}}boolean-value") or "").lower() == "true" else "FALSE"
                elif vtype == "date":
                    value = tc.get(f"{{{O}}}date-value") or _ods_text(tc)
                else:
                    value = _ods_text(tc)
                if value or formula:
                    for k in range(min(crep, MAX_REPEAT)):
                        cells.append((col + 1 + k, Cell(value=value, formula=ods_formula(formula) if formula else None)))
                col += crep
            for k in range(rrep if cells else 0):
                for c_col, cell in cells:
                    sheet.cells[(row + 1 + k, c_col)] = Cell(cell.value, cell.formula)
                    count += 1
                    if count >= MAX_CELLS:
                        return book
            row += int(tr.get(f"{{{T}}}number-rows-repeated") or 1)
    return book


# ------------------------------------------------------------------ csv / tsv

def _read_text(path: Path) -> Book | None:
    try:
        with open(path, encoding="utf-8-sig", errors="replace", newline="") as fh:
            text = fh.read(MAX_MEMBER)
    except OSError:
        return None
    delim = "\t" if path.suffix.lower() == ".tsv" else ","
    sheet = Sheet(name=path.stem)
    count = 0
    for r, row in enumerate(csv.reader(io.StringIO(text), delimiter=delim), 1):
        for c, value in enumerate(row, 1):
            if value.strip():
                sheet.cells[(r, c)] = Cell(value=value)
                count += 1
                if count >= MAX_CELLS:
                    return Book(path=path, sheets=[sheet])
    return Book(path=path, sheets=[sheet])


# ------------------------------------------------------------------ public

def read_book(path: str | os.PathLike | None) -> Book | None:
    """The workbook at path, or None (missing, not a workbook, unreadable). Never raises."""
    if not path:
        return None
    p = Path(path)
    low = p.name.lower()
    try:
        if not p.is_file():
            return None
        if low.endswith((".xlsx", ".xlsm")):
            return _read_xlsx(p)
        if low.endswith(".ods"):
            return _read_ods(p)
        if low.endswith(TEXT_EXTS):
            return _read_text(p)
    except (OSError, ValueError, RuntimeError, EOFError, zipfile.LargeZipFile):
        return None
    return None


def render(book: Book) -> str:
    """The text view (see the module doc)."""
    out: list[str] = []
    for sheet in book.sheets:
        if not sheet.cells:
            out.append(f"# sheet {sheet.name} (empty)")
            continue
        rows = sorted({r for r, _ in sheet.cells})
        cols = sorted({c for _, c in sheet.cells})
        out.append(f"# sheet {sheet.name} ({col_letters(cols[0])}{rows[0]}:{col_letters(cols[-1])}{rows[-1]})")
        for r in rows:  # every row starts at the sheet's first used column, so a cell keeps its column's slot
            last = max(c for rr, c in sheet.cells if rr == r)
            vals = [sheet.cells.get((r, c), Cell()).value.replace("\n", " ") for c in range(cols[0], last + 1)]
            out.append(f"row {r}: {' | '.join(vals)}")
        for (r, c), cell in sorted(sheet.cells.items()):
            ref = f"{col_letters(c)}{r}"
            value = cell.value.replace("\n", " ")
            if cell.formula:
                out.append(f"{ref}: {cell.formula} -> {value}" if value else f"{ref}: {cell.formula}")
            else:
                out.append(f"{ref}: {value}")
    return "\n".join(out) + "\n"


def sheet_view(path: str | os.PathLike | None) -> str | None:
    """The workbook at path as text (module doc), or None when it is not one this module can read."""
    book = read_book(path)
    return render(book) if book is not None else None


def sibling(path: str | os.PathLike) -> Path | None:
    """The same workbook saved in another spreadsheet format next to it, newest first: the lesson said budget.xlsx,
    the learner's LibreOffice saved budget.ods (or Numbers exported budget.csv). Same folder, same stem, only."""
    p = Path(path)
    if not p.name.lower().endswith(SHEET_EXTS):
        return None
    stem = p.name[: p.name.rfind(".")]
    found = []
    try:
        for q in p.parent.iterdir():
            low = q.name.lower()
            if q == p or not low.endswith(SHEET_EXTS) or q.name.startswith(("~$", ".~lock")):
                continue
            if q.name[: q.name.rfind(".")].lower() == stem.lower() and q.is_file():
                found.append(q)
    except OSError:
        return None
    return max(found, key=lambda q: q.stat().st_mtime) if found else None


# ------------------------------------------------------------------ a new, empty workbook

_XLSX_PARTS = {
    "[Content_Types].xml": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="{main}"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>"),
    "_rels/.rels": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/></Relationships>'),
    "xl/workbook.xml": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="{sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'),
    "xl/styles.xml": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="1"><font><sz val="12"/><name val="Calibri"/></font></fonts>'
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
        "</styleSheet>"),
}
_MAIN = {
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
}
_ODS_CONTENT = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
    'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
    'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">'
    '<office:body><office:spreadsheet><table:table table:name="{sheet}">'
    "<table:table-column/><table:table-row><table:table-cell/></table:table-row>"
    "</table:table></office:spreadsheet></office:body></office:document-content>")
_ODS_MANIFEST = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">'
    '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>'
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>'
    "</manifest:manifest>")


def _sheet_name(name: str) -> str:
    """A safe sheet name: Excel's 31 characters, none of []:*?/\\, XML-escaped."""
    clean = re.sub(r"[\[\]:*?/\\]", " ", name or "").strip()[:31] or "Sheet1"
    return clean.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def new_workbook(path: str | os.PathLike, sheet: str = "Sheet1") -> bool:
    """Write an empty workbook at path (.xlsx, .xlsm or .ods), never over a file that has content. -> True when the
    file is there afterwards as a workbook. Written to a temp name first and renamed, so a half-written file never
    exists under the lesson's name."""
    p = Path(path)
    ext = p.suffix.lower()
    if ext not in BOOK_EXTS:
        return False
    try:
        if p.is_file() and p.stat().st_size > 0:
            return read_book(p) is not None
        name = _sheet_name(sheet)
        tmp = p.with_name(f".{p.name}.miyagi-tmp")
        with zipfile.ZipFile(tmp, "w") as z:
            if ext == ".ods":
                # the mimetype first and stored, as ODF requires
                z.writestr(zipfile.ZipInfo("mimetype"), "application/vnd.oasis.opendocument.spreadsheet",
                           compress_type=zipfile.ZIP_STORED)
                z.writestr("META-INF/manifest.xml", _ODS_MANIFEST, compress_type=zipfile.ZIP_DEFLATED)
                z.writestr("content.xml", _ODS_CONTENT.replace("{sheet}", name), compress_type=zipfile.ZIP_DEFLATED)
            else:
                for member, text in _XLSX_PARTS.items():
                    text = text.replace("{main}", _MAIN[ext]).replace("{sheet}", name)
                    z.writestr(member, text, compress_type=zipfile.ZIP_DEFLATED)
        os.replace(tmp, p)
        return True
    except OSError:
        return False

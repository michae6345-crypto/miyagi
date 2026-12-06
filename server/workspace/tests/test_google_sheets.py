"""server.workspace.google_sheets: the learner's link-shared Google Sheet, downloaded as Google's .xlsx export and read by
server/checks/sheets.py. Unit tests answer through httpx.MockTransport (Google's own answer shapes: a 307 to
*.googleusercontent.com, the xlsx with a Content-Disposition file name, the HTML sign-in page for a private sheet).
The live test (skipped without network) downloads Google's public sample sheet."""
from __future__ import annotations

import io
import zipfile

import httpx
import pytest

from server.checks import evaluate_step, sheets
from server.checks.evaluator import RunContext
from server.workspace import connections
from server.workspace import google_sheets as gs

SHEET_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-xy"
SAMPLE_ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"  # Google's public "Class Data" sample


@pytest.fixture(autouse=True)
def _clean(monkeypatch, tmp_path):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    gs.reset()
    yield
    gs.reset()


def _xlsx() -> bytes:
    """A real workbook: A1 'Name', B1 'Score', A2 'Ada', B2 5, C2 =B2*2 -> 10."""
    sheet = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Score</t></is></c></row>'
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Ada</t></is></c><c r="B2"><v>5</v></c>'
        '<c r="C2"><f>B2*2</f><v>10</v></c></row>'
        "</sheetData></worksheet>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for member, text in sheets._XLSX_PARTS.items():
            text = text.replace("{main}", sheets._MAIN[".xlsx"]).replace("{sheet}", "Scores")
            z.writestr(member, sheet if member == "xl/worksheets/sheet1.xml" else text, compress_type=zipfile.ZIP_DEFLATED)
    return buf.getvalue()


XLSX = _xlsx()
SIGN_IN = b"<!DOCTYPE html><html><head><title>Google Sheets: Sign-in</title></head><body>Sign in</body></html>"
DISPO = "attachment; filename=\"Scores.xlsx\"; filename*=UTF-8''Scores.xlsx"


def _link(sheet_id: str = SHEET_ID, added: int = 1733450000) -> None:
    connections.set_("google_sheets", {"links": [
        {"url": f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit#gid=0", "id": sheet_id, "gid": "0",
         "added": added}]})


def _serve(monkeypatch, handler) -> list[httpx.Request]:
    seen: list[httpx.Request] = []

    def wrapped(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return handler(req)

    monkeypatch.setattr(gs, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(wrapped),
                                                                follow_redirects=False, trust_env=False))
    return seen


def _google(req: httpx.Request) -> httpx.Response:
    """docs.google.com 307 -> doc-0s-xx-sheets.googleusercontent.com, which serves the file (and tries a cookie)."""
    if req.url.host == "docs.google.com":
        assert req.url.path == f"/spreadsheets/d/{SHEET_ID}/export" and req.url.params["format"] == "xlsx"
        return httpx.Response(307, headers={"Location": "https://doc-0s-1c-sheets.googleusercontent.com/export/abc?x=1",
                                            "Set-Cookie": "NID=1; Domain=.google.com; Path=/"})
    if req.url.host == "doc-0s-1c-sheets.googleusercontent.com":
        return httpx.Response(200, content=XLSX, headers={"Content-Disposition": DISPO,
                                                          "Set-Cookie": "S=2; Path=/"})
    return httpx.Response(500)


def test_good_export_through_the_redirect_chain(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, _google)
    _link()
    gs.enable()
    out = tmp_path / gs.STATE_FILE
    assert gs.refresh(out) is True
    assert out.read_bytes() == XLSX
    assert [r.url.host for r in seen] == ["docs.google.com", "doc-0s-1c-sheets.googleusercontent.com"]
    for r in seen:  # never a cookie or a credential
        assert "cookie" not in r.headers and "authorization" not in r.headers
    view = sheets.sheet_view(out)
    assert "A1: Name" in view and "row 1: Name | Score" in view and "C2: =B2*2 -> 10" in view
    st = gs.status()
    assert st["linked"] and st["title"] == "Scores" and st["error"] is None and st["fetched_at"]
    assert not list(tmp_path.glob("*.miyagi-tmp"))


def test_the_newest_link_wins(monkeypatch, tmp_path):
    other = "1ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"
    seen = _serve(monkeypatch, lambda r: httpx.Response(200, content=XLSX))
    connections.set_("google_sheets", {"links": [
        {"url": f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit", "id": SHEET_ID, "gid": "", "added": 200},
        {"url": f"https://docs.google.com/spreadsheets/d/{other}/edit", "id": other, "gid": "", "added": 100}]})
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE)
    assert seen[0].url.path == f"/spreadsheets/d/{SHEET_ID}/export"


def test_redirect_to_an_evil_host_is_refused(monkeypatch, tmp_path):
    bad = ["https://evil.example.com/x", "http://doc-0s.googleusercontent.com/x", "https://googleusercontent.com.evil.io/x",
           "https://user:pw@docs.google.com/x", "https://docs.google.com:8443/x"]
    for target in bad:
        gs.reset()
        seen = _serve(monkeypatch, lambda r, t=target: httpx.Response(302, headers={"Location": t})
                      if r.url.host == "docs.google.com" and r.url.path.endswith("/export") else httpx.Response(200, content=XLSX))
        _link()
        gs.enable()
        out = tmp_path / gs.STATE_FILE
        assert gs.refresh(out) is False, target
        assert len(seen) == 1, target  # the bad hop is never requested
        assert "refused a redirect" in gs.status()["error"]
        assert not out.exists()


def test_too_many_redirects(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, lambda r: httpx.Response(302, headers={"Location": "https://docs.google.com/again"}))
    _link()
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE) is False
    assert gs.status()["error"] == "too many redirects" and len(seen) == gs.MAX_HOPS + 1


def test_private_sheet_reads_as_not_shared_and_keeps_the_last_good_file(monkeypatch, tmp_path):
    out = tmp_path / gs.STATE_FILE
    _serve(monkeypatch, _google)
    _link()
    gs.enable()
    assert gs.refresh(out)
    gs.reset()
    _serve(monkeypatch, lambda r: httpx.Response(200, content=SIGN_IN, headers={"Content-Type": "text/html"}))
    gs.enable()
    assert gs.refresh(out) is False
    st = gs.status()
    assert st["linked"] and st["error"] == gs.NOT_SHARED
    assert out.read_bytes() == XLSX  # the last good copy stays


def test_body_cap(monkeypatch, tmp_path):
    monkeypatch.setattr(gs, "MAX_BYTES", 100)
    _serve(monkeypatch, lambda r: httpx.Response(200, content=XLSX))
    _link()
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE) is False and "20 MB" in gs.status()["error"]


def test_no_link_writes_nothing(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, _google)
    gs.enable()
    out = tmp_path / gs.STATE_FILE
    assert gs.refresh(out) is False
    assert not out.exists() and seen == []
    assert gs.status() == {"linked": False, "title": None, "error": None, "fetched_at": None}


def test_a_bad_id_is_never_fetched(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, _google)
    connections.set_("google_sheets", {"links": [{"url": "https://evil.example.com/x", "id": "../../etc", "added": 1}]})
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE) is False and seen == []
    assert gs.export_url("short") is None and gs.export_url("a/b" * 10) is None


def test_off_unless_enabled(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, _google)
    _link()
    out = tmp_path / gs.STATE_FILE
    assert gs.enabled() is False and gs.refresh(out) is False
    assert seen == [] and not out.exists()


def test_throttle(monkeypatch, tmp_path):
    seen = _serve(monkeypatch, _google)
    _link()
    gs.enable()
    clock = [1000.0]
    monkeypatch.setattr(gs.time, "monotonic", lambda: clock[0])
    out = tmp_path / gs.STATE_FILE
    assert gs.refresh(out) is True and len(seen) == 2
    clock[0] += gs.EVERY_S - 0.1
    assert gs.refresh(out) is False and len(seen) == 2
    (tmp_path / "other").mkdir()
    assert gs.refresh(tmp_path / "other" / gs.STATE_FILE) is True and len(seen) == 4  # another file, its own clock
    clock[0] += 0.2
    assert gs.refresh(out) is True and len(seen) == 6


def test_network_error_never_raises(monkeypatch, tmp_path):
    def boom(req):
        raise httpx.ConnectError("no route")
    _serve(monkeypatch, boom)
    _link()
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE) is False
    assert "could not reach Google" in gs.status()["error"]


def test_a_check_reads_the_sheet(monkeypatch, tmp_path):
    _serve(monkeypatch, _google)
    _link()
    step = {"id": "s1", "checks": [
        {"id": "c1", "type": "file_contains", "file": gs.STATE_FILE, "pattern": r"^A1:\s*Name"},
        {"id": "c2", "type": "file_contains", "file": gs.STATE_FILE, "pattern": r"^C2: =B2\*2 -> 10$"},
    ]}
    ctx = RunContext(workdir=str(tmp_path))
    assert {r["status"] for r in evaluate_step(step, ctx)} == {"fail"}  # nothing downloaded yet
    gs.enable()
    assert gs.refresh(tmp_path / gs.STATE_FILE)
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "pass", "c2": "pass"}


def _online() -> bool:
    try:
        with gs.make_client() as c:
            return c.get("https://docs.google.com/", timeout=5).status_code < 500
    except Exception:  # noqa: BLE001
        return False


@pytest.mark.skipif(not _online(), reason="no network to docs.google.com")
def test_live_google_sample_sheet(tmp_path):
    _link(SAMPLE_ID)
    gs.enable()
    out = tmp_path / gs.STATE_FILE
    assert gs.refresh(out), gs.status()
    view = sheets.sheet_view(out)
    assert view and "A1: Student Name" in view, (view or "")[:500]
    assert gs.status()["title"] and gs.status()["error"] is None

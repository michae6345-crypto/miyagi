"""Google Sheets: the learner's linked sheet as the checks read it, formulas included (Dec 6, integrations). No OAuth,
no API key: the learner shares the sheet "Anyone with the link can view" and pastes its link in Settings › Apps
(server/workspace/connections.py keeps it). Google serves that sheet as an .xlsx export with its formulas, and
server/checks/sheets.py reads the export exactly like a workbook Excel saved:

    STATE_FILE = "google-sheet.xlsx"
    refresh(path)   download the most recently added linked sheet's export to <lesson>/google-sheet.xlsx, at most once
                    every 3 s per file (the evaluator calls it before a check reads that file; off unless enable())
    status()        {"linked": bool, "title": str|None, "error": str|None, "fetched_at": float|None}

A check on "google-sheet.xlsx" then reads lines like "A1: Name", "row 1: Name | Score", "C2: =A2*2 -> 10".

The fetch, and only this:
  - the first URL is built from the link's validated id alone: https://docs.google.com/spreadsheets/d/<id>/export?format=xlsx
  - redirects are followed by hand, at most MAX_HOPS, and every hop must be https on docs.google.com or a
    *.googleusercontent.com host (where Google serves the file); anything else is refused
  - no cookies (the jar is emptied before every hop), no credential, no netrc, no auth header of any kind
  - TIMEOUT_S per request, the body capped at MAX_BYTES, and it must be a zip (PK\\x03\\x04): a sheet that is not
    shared answers with Google's HTML sign-in page instead, which reads as an error and is never written
  - written to a temp name and renamed; a failed fetch keeps the last good file

No link: nothing is written (a check on the file then says it is not there). refresh never raises.
"""
from __future__ import annotations

import logging
import os
import re
import ssl
import threading
import time
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

import httpx

from server.workspace import connections

log = logging.getLogger(__name__)

STATE_FILE = "google-sheet.xlsx"
EVERY_S = 5.0
TIMEOUT_S = 10.0
MAX_BYTES = 20 * 1024 * 1024
MAX_HOPS = 5
ZIP_MAGIC = b"PK\x03\x04"
_ID = re.compile(r"^[A-Za-z0-9_-]{20,100}$")

NOT_SHARED = "the sheet is not shared with 'Anyone with the link'"

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}
_status: dict = {"linked": False, "title": None, "error": None, "fetched_at": None}


def enable(on: bool = True) -> None:
    global _on
    _on = bool(on)


def enabled() -> bool:
    return _on


def reset() -> None:
    global _on
    _on = False
    with _lock:
        _last.clear()
        _status.update(linked=False, title=None, error=None, fetched_at=None)


def status() -> dict:
    """The last refresh: is a sheet linked, its title (from Google's file name), the error if it failed, and when the
    last good copy was fetched (time.time())."""
    with _lock:
        return dict(_status)


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


# ---------------------------------------------------------------- which sheet
def linked_sheet() -> dict | None:
    """The most recently added linked sheet {url, id, gid, added} with a valid id, else None."""
    data = connections.get("google_sheets") or {}
    links = [ln for ln in (data.get("links") or []) if isinstance(ln, dict)]
    best = None
    for ln in links:
        sid = str(ln.get("id") or "")
        if not _ID.match(sid):
            parsed = connections.parse_sheet_link(str(ln.get("url") or ""))
            if not parsed:
                continue
            sid = parsed["id"]
        try:
            added = float(ln.get("added") or 0)
        except (TypeError, ValueError):
            added = 0.0
        if best is None or added >= best["added"]:
            best = {"url": str(ln.get("url") or ""), "id": sid, "gid": str(ln.get("gid") or ""), "added": added}
    return best


def export_url(sheet_id: str) -> str | None:
    if not _ID.match(str(sheet_id or "")):
        return None
    return f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=xlsx"


def host_allowed(url: str) -> bool:
    try:
        u = urlsplit(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower().rstrip(".")
    if u.scheme != "https" or u.username or u.password:
        return False
    if u.port not in (None, 443):
        return False
    return host == "docs.google.com" or (host.endswith(".googleusercontent.com") and host != ".googleusercontent.com")


# ---------------------------------------------------------------- the fetch
class FetchError(Exception):
    pass


def make_client() -> httpx.Client:
    """A bare client: no env auth (netrc), no redirects, no cookies kept. The HTTPS proxy and CA bundle from the
    environment are honoured explicitly (trust_env=False would otherwise drop them)."""
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or None
    cafile = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE") or None
    verify: ssl.SSLContext | bool = True
    if cafile and os.path.isfile(cafile):
        verify = ssl.create_default_context(cafile=cafile)
    return httpx.Client(trust_env=False, follow_redirects=False, timeout=TIMEOUT_S, proxy=proxy, verify=verify,
                        headers={"User-Agent": "miyagi-sheets/1"})


def _title(resp: httpx.Response) -> str | None:
    cd = resp.headers.get("content-disposition") or ""
    m = re.search(r"filename\*=UTF-8''([^;]+)", cd, re.I)
    name = unquote(m.group(1)) if m else None
    if not name:
        m = re.search(r'filename="([^"]+)"', cd, re.I)
        name = m.group(1) if m else None
    if not name:
        return None
    name = name.strip()
    return name[:-5] if name.lower().endswith(".xlsx") else name


def fetch(sheet_id: str) -> tuple[bytes, str | None]:
    """(xlsx bytes, title) for a link-shared sheet; FetchError with a learner-readable message otherwise."""
    url = export_url(sheet_id)
    if not url:
        raise FetchError("the sheet link is not a Google Sheets link")
    with make_client() as client:
        for _hop in range(MAX_HOPS + 1):
            if not host_allowed(url):
                raise FetchError(f"refused a redirect to {urlsplit(url).hostname or url!r}")
            client.cookies.clear()
            req = client.build_request("GET", url)
            for h in ("cookie", "authorization", "proxy-authorization"):
                req.headers.pop(h, None)
            try:
                resp = client.send(req, stream=True)
            except httpx.HTTPError as exc:
                raise FetchError(f"could not reach Google ({type(exc).__name__})") from exc
            try:
                if resp.status_code in (301, 302, 303, 307, 308):
                    loc = resp.headers.get("location")
                    if not loc:
                        raise FetchError("Google redirected without a location")
                    url = urljoin(url, loc)
                    continue
                if resp.status_code in (401, 403, 404):
                    raise FetchError(NOT_SHARED if resp.status_code != 404 else "the sheet was not found (check the link)")
                if resp.status_code != 200:
                    raise FetchError(f"Google answered {resp.status_code}")
                buf = bytearray()
                try:
                    for chunk in resp.iter_bytes():
                        buf += chunk
                        if len(buf) > MAX_BYTES:
                            raise FetchError("the sheet is larger than 20 MB")
                except httpx.HTTPError as exc:
                    raise FetchError(f"the download broke off ({type(exc).__name__})") from exc
                body = bytes(buf)
                if not body.startswith(ZIP_MAGIC):
                    raise FetchError(NOT_SHARED)
                return body, _title(resp)
            finally:
                resp.close()
        raise FetchError("too many redirects")


def refresh(path: str | os.PathLike) -> bool:
    """Bring <lesson>/google-sheet.xlsx up to date (at most once every 3 s per file). False when off, throttled, no
    sheet is linked, or the fetch failed (the last good file stays)."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        sheet = linked_sheet()
        if sheet is None:
            with _lock:
                _status.update(linked=False, title=None, error=None, fetched_at=None)
            return False
        with _lock:
            _status["linked"] = True
        try:
            body, title = fetch(sheet["id"])
        except FetchError as exc:
            with _lock:
                _status["error"] = str(exc)
            log.info("google sheet refresh: %s", exc)
            return False
        p = Path(key)
        if not (p.is_file() and p.read_bytes() == body):
            tmp = p.with_name(f".{p.name}.miyagi-tmp")
            tmp.write_bytes(body)
            os.replace(tmp, p)
        with _lock:
            _status.update(linked=True, title=title, error=None, fetched_at=time.time())
        return True
    except Exception:  # noqa: BLE001  a check reads whatever is on disk
        log.exception("google sheet refresh failed")
        with _lock:
            _status["error"] = "could not save the sheet"
        return False

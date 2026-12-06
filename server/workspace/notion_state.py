"""Notion: the pages and databases the learner shared with their own Notion integration, read from Notion's REST API
(Dec 6, integrations). The learner creates an internal integration at notion.so/my-integrations, pastes its secret in
miyagi's Settings (server/workspace/connections.py: connections.get("notion") -> {"token": ...}) and shares the pages
they work on with that integration. Notion only ever shows an integration the pages shared with it: that is the
whole scope, nothing else in their workspace is visible to miyagi.

    snapshot(client=None)  {connected, error, pages, databases} from api.notion.com (cached 3 s). `client` is an
                           httpx.Client to use instead of miyagi's own (tests pass one with an httpx.MockTransport)
    state_text(snap)       the snapshot as the lines a check reads (below)
    refresh(path)          write state_text to <lesson>/notion-state.txt, at most every 3 s per file (the evaluator
                           calls it before a check reads that file; off unless enable())
    status()               {"connected": bool, "error": str | None, "pages": int} for Settings

The text, one fact per line (times are the Mac's local time):

    notion: connected, 3 pages, 1 database shared with miyagi
    page "Trip plan" (edited 2026-12-06 10:31)
    "Trip plan" property Owner: Sam
    "Trip plan" heading 1: Packing list
    "Trip plan" paragraph: Bring a jacket
    "Trip plan" to-do [x] Book flights
    "Trip plan" to-do [ ] Pack
    "Trip plan" bulleted: Passport          (numbered, toggle, quote, callout, heading 2, heading 3 alike)
    "Trip plan" code (python): print("hi")
    "Trip plan" divider / image / image: <caption> / table / table row: a | b / link to page
    "Trip plan" child page "Day 1" / child database "Budget"
    database "Tasks": properties Name (title), Status (status), Due (date), Done (checkbox)
    "Tasks" row "Write intro": Status = In progress, Due = 2026-12-10, Done = false

    notion: not connected (add your integration in miyagi's Settings)
    notion: error the integration secret was refused

What is read, and only this: POST /search (the 20 most recently edited pages and databases shared with the
integration), the blocks of the 5 most recently edited pages (GET /blocks/{id}/children, paginated, nested children
to depth 3, at most 300 blocks a page and 800 in all), and for up to 5 databases their property schema and first 50
rows (POST /databases/{id}/query). Database rows are listed under their database, not as pages. Rich text is its
plain text, at most 300 characters a block (newlines read " / "). Nothing is ever written to Notion.

The secret: sent only to https://api.notion.com (every request's host is checked before and after it is sent, no
redirects are followed), never logged, never written to the state file. A 429 gives up for that refresh and waits
for its Retry-After; the last good snapshot (if any) is kept meanwhile.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import logging
import os
import re
import threading
import time
from pathlib import Path

import httpx

from server.workspace import connections

log = logging.getLogger(__name__)

STATE_FILE = "notion-state.txt"
HOST = "api.notion.com"
BASE = f"https://{HOST}/v1"
VERSION = "2022-06-28"
NOT_CONNECTED = "notion: not connected (add your integration in miyagi's Settings)"
EVERY_S = 15.0  # a read is up to 80 calls; Notion allows about 3 a second
TIMEOUT_S = 10.0
SEARCH_SIZE = 20
PAGES_WITH_BLOCKS = 5
MAX_BLOCKS_PAGE = 300
MAX_BLOCKS_TOTAL = 800
MAX_DEPTH = 3
MAX_DATABASES = 5
MAX_ROWS = 50
MAX_TEXT = 300
MAX_TITLE = 200
MAX_REQUESTS = 80  # one snapshot never makes more calls than this

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}
_cache: dict = {}  # {"at": monotonic, "key": token hash, "snap": dict, "good": dict | None, "hold_until": monotonic}
_ID = re.compile(r"^[0-9a-fA-F-]{32,36}$")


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
        _cache.clear()


# ---------------------------------------------------------------- the API
class _Stop(Exception):
    """The whole snapshot gives up (refused secret, rate limit, network, another host)."""

    def __init__(self, reason: str, retry_after: float = 0.0):
        super().__init__(reason)
        self.reason, self.retry_after = reason, retry_after


class _Skip(Exception):
    """One object can't be read (e.g. 404 for a page unshared a moment ago): the rest goes on."""

    def __init__(self, code: int):
        super().__init__(code)
        self.code = code


class _Api:
    def __init__(self, client: httpx.Client, token: str):
        self.client, self.token, self.calls = client, token, 0

    def call(self, method: str, path: str, body: dict | None = None, params: dict | None = None) -> dict:
        if self.calls >= MAX_REQUESTS:
            raise _Skip(0)
        self.calls += 1
        headers = {"Authorization": f"Bearer {self.token}", "Notion-Version": VERSION, "Accept": "application/json"}
        try:
            req = self.client.build_request(method, BASE + path, headers=headers, json=body, params=params,
                                            timeout=TIMEOUT_S)
            if req.url.scheme != "https" or req.url.host != HOST:
                raise _Stop("refused a request to another host")
            r = self.client.send(req, follow_redirects=False)
        except httpx.HTTPError as exc:
            raise _Stop(f"cannot reach {HOST} ({type(exc).__name__})") from None
        if r.request.url.scheme != "https" or r.request.url.host != HOST:
            raise _Stop("refused a request to another host")
        if r.status_code == 200:
            try:
                data = r.json()
            except ValueError:
                raise _Stop("Notion sent an answer miyagi can't read") from None
            if not isinstance(data, dict):
                raise _Stop("Notion sent an answer miyagi can't read")
            return data
        if r.status_code == 401:
            raise _Stop("the integration secret was refused")
        if r.status_code == 429:
            try:
                after = float(r.headers.get("Retry-After") or 0)
            except ValueError:
                after = 0.0
            raise _Stop("Notion is rate limiting miyagi, trying again shortly", max(EVERY_S, min(after, 300.0)))
        if r.status_code in (403, 404):
            raise _Skip(r.status_code)
        if 300 <= r.status_code < 400:
            raise _Stop(f"Notion answered {r.status_code} (a redirect, not followed)")
        raise _Stop(f"Notion answered {r.status_code}")


# ---------------------------------------------------------------- values -> text
def _plain(rich, cap: int = MAX_TEXT) -> str:
    if not isinstance(rich, list):
        return ""
    s = "".join(str(t.get("plain_text") or "") for t in rich if isinstance(t, dict))
    s = re.sub(r"\s*\r?\n\s*", " / ", s).strip()
    return s if len(s) <= cap else s[:cap].rstrip() + "..."


def _title_of(obj: dict) -> str:
    if obj.get("object") == "database":
        t = _plain(obj.get("title"), MAX_TITLE)
    else:
        t = ""
        for p in (obj.get("properties") or {}).values():
            if isinstance(p, dict) and p.get("type") == "title":
                t = _plain(p.get("title"), MAX_TITLE)
                break
    return t or "Untitled"


def _when(iso) -> str:
    try:
        d = _dt.datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return ""
    if d.tzinfo is not None:
        d = d.astimezone()
    return d.strftime("%Y-%m-%d %H:%M")


def _date(v) -> str:
    if not isinstance(v, dict) or not v.get("start"):
        return ""
    return f"{v['start']} -> {v['end']}" if v.get("end") else str(v["start"])


def _user(u) -> str:
    return str(u.get("name") or "someone") if isinstance(u, dict) else ""


def _prop_value(p) -> str:
    """A property value of a page / database row as text ("" when empty)."""
    if not isinstance(p, dict):
        return ""
    t = p.get("type")
    v = p.get(t)
    if t in ("title", "rich_text"):
        return _plain(v)
    if t == "number":
        if v is None:
            return ""
        return str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)
    if t in ("select", "status"):
        return str(v.get("name") or "") if isinstance(v, dict) else ""
    if t == "multi_select":
        return ", ".join(str(o.get("name") or "") for o in v or [] if isinstance(o, dict))
    if t == "date":
        return _date(v)
    if t == "checkbox":
        return "true" if v else "false"
    if t in ("url", "email", "phone_number"):
        return str(v or "")[:MAX_TEXT]
    if t in ("created_time", "last_edited_time"):
        return _when(v) if v else ""
    if t in ("created_by", "last_edited_by"):
        return _user(v)
    if t == "people":
        return ", ".join(_user(u) for u in v or [])
    if t == "files":
        return ", ".join(str(f.get("name") or "file") for f in v or [] if isinstance(f, dict))
    if t == "relation":
        return f"{len(v)} linked" if v else ""
    if t == "unique_id" and isinstance(v, dict):
        n = v.get("number")
        return "" if n is None else (f"{v['prefix']}-{n}" if v.get("prefix") else str(n))
    if t == "formula" and isinstance(v, dict):
        ft = v.get("type")
        fv = v.get(ft)
        if ft == "date":
            return _date(fv)
        if ft == "boolean":
            return "true" if fv else "false"
        return _prop_value({"type": "number", "number": fv}) if ft == "number" else str(fv or "")
    if t == "rollup" and isinstance(v, dict):
        rt = v.get("type")
        if rt == "array":
            return ", ".join(x for x in (_prop_value(i) for i in v.get("array") or []) if x)
        return _prop_value({"type": rt, rt: v.get(rt)})
    if t == "verification" and isinstance(v, dict):
        return str(v.get("state") or "")
    return ""


def _props(obj: dict, order: list[str] | None = None) -> list[tuple[str, str]]:
    """(name, value) for every property but the title, in `order` (a database's schema order) when given."""
    props = obj.get("properties") or {}
    names = [n for n in (order or list(props)) if n in props]
    return [(n, _prop_value(props[n])) for n in names
            if isinstance(props[n], dict) and props[n].get("type") != "title"]


_RICH = {
    "paragraph": "paragraph", "heading_1": "heading 1", "heading_2": "heading 2", "heading_3": "heading 3",
    "bulleted_list_item": "bulleted", "numbered_list_item": "numbered", "toggle": "toggle", "quote": "quote",
    "callout": "callout", "template": "template",
}
_MEDIA = ("image", "video", "file", "pdf", "audio")


def _block_line(b: dict) -> str | None:
    """A block as text after the page title (None for layout-only blocks: columns, synced blocks)."""
    t = str(b.get("type") or "")
    v = b.get(t) if isinstance(b.get(t), dict) else {}
    if t in _RICH:
        return f"{_RICH[t]}: {_plain(v.get('rich_text'))}"
    if t == "to_do":
        return f"to-do [{'x' if v.get('checked') else ' '}] {_plain(v.get('rich_text'))}"
    if t == "code":
        return f"code ({v.get('language') or 'plain text'}): {_plain(v.get('rich_text'))}"
    if t in _MEDIA:
        cap = _plain(v.get("caption"))
        return f"{t}: {cap}" if cap else t
    if t in ("bookmark", "embed", "link_preview"):
        return f"{t.replace('_', ' ')}: {str(v.get('url') or '')[:MAX_TEXT]}"
    if t == "equation":
        return f"equation: {str(v.get('expression') or '')[:MAX_TEXT]}"
    if t == "table_row":
        return "table row: " + " | ".join(_plain(c) for c in v.get("cells") or [])
    if t == "child_page":
        return f'child page "{str(v.get("title") or "Untitled")[:MAX_TITLE]}"'
    if t == "child_database":
        return f'child database "{str(v.get("title") or "Untitled")[:MAX_TITLE]}"'
    if t in ("column_list", "column", "synced_block"):
        return None
    if t == "table_of_contents":
        return "table of contents"
    return t.replace("_", " ") or "block"


# ---------------------------------------------------------------- reading
def _blocks(api: _Api, page_id: str, budget: list[int]) -> tuple[list[str], bool]:
    """The page's blocks as text (without the page title), and whether they were cut at a cap."""
    out: list[str] = []
    cut = False

    def walk(block_id: str, depth: int) -> None:
        nonlocal cut
        cursor = None
        while True:
            if len(out) >= MAX_BLOCKS_PAGE or budget[0] <= 0:
                cut = True
                return
            params = {"page_size": 100}
            if cursor:
                params["start_cursor"] = cursor
            try:
                data = api.call("GET", f"/blocks/{block_id}/children", params=params)
            except _Skip:
                cut = True
                return
            for b in data.get("results") or []:
                if not isinstance(b, dict):
                    continue
                if len(out) >= MAX_BLOCKS_PAGE or budget[0] <= 0:
                    cut = True
                    return
                line = _block_line(b)
                if line is not None:
                    out.append(line)
                    budget[0] -= 1
                kid = str(b.get("id") or "")
                if (b.get("has_children") and b.get("type") not in ("child_page", "child_database")
                        and _ID.match(kid)):
                    if depth < MAX_DEPTH:
                        walk(kid, depth + 1)
                    else:
                        cut = True
            cursor = data.get("next_cursor")
            if not data.get("has_more") or not cursor:
                return

    walk(page_id, 1)
    return out, cut


def _read(api: _Api) -> dict:
    found = api.call("POST", "/search", body={
        "page_size": SEARCH_SIZE, "sort": {"direction": "descending", "timestamp": "last_edited_time"}})
    results = [o for o in found.get("results") or [] if isinstance(o, dict) and _ID.match(str(o.get("id") or ""))]
    results = [o for o in results if not o.get("archived") and not o.get("in_trash")]
    results.sort(key=lambda o: str(o.get("last_edited_time") or ""), reverse=True)
    pages = [o for o in results if o.get("object") == "page"
             and (o.get("parent") or {}).get("type") != "database_id"]
    dbs = [o for o in results if o.get("object") == "database"]
    budget = [MAX_BLOCKS_TOTAL]
    snap_pages = []
    for i, p in enumerate(pages):
        entry = {"title": _title_of(p), "edited": _when(p.get("last_edited_time")), "props": _props(p),
                 "blocks": [], "cut": False}
        if i < PAGES_WITH_BLOCKS:
            entry["blocks"], entry["cut"] = _blocks(api, str(p["id"]), budget)
        snap_pages.append(entry)
    snap_dbs = []
    for d in dbs[:MAX_DATABASES]:
        schema = [(str(n), str(v.get("type") or "?")) for n, v in (d.get("properties") or {}).items()
                  if isinstance(v, dict)]
        schema.sort(key=lambda nt: nt[1] != "title")  # the title column first, then Notion's order
        entry = {"title": _title_of(d), "schema": schema, "rows": [], "readable": True}
        try:
            q = api.call("POST", f"/databases/{d['id']}/query", body={"page_size": MAX_ROWS})
            entry["rows"] = [{"title": _title_of(r), "values": _props(r, [n for n, _ in schema])}
                             for r in (q.get("results") or [])[:MAX_ROWS] if isinstance(r, dict)]
        except _Skip:
            entry["readable"] = False
        snap_dbs.append(entry)
    return {"connected": True, "error": None, "pages": snap_pages, "databases": snap_dbs}


def _token() -> str:
    entry = connections.get("notion") or {}
    tok = entry.get("token")
    return tok.strip() if isinstance(tok, str) else ""


def snapshot(client: httpx.Client | None = None) -> dict:
    """What the integration can see now (see the module doc). Never raises."""
    token = _token()
    if not token:
        return {"connected": False, "error": None, "pages": [], "databases": []}
    key = hashlib.sha256(token.encode()).hexdigest()
    now = time.monotonic()
    with _lock:
        if _cache.get("key") == key:
            if now - _cache.get("at", -1e9) < EVERY_S:
                return _cache["snap"]
            if now < _cache.get("hold_until", 0.0):
                return _cache["snap"]
        else:
            _cache.clear()
    own = client is None
    c = client or httpx.Client(timeout=TIMEOUT_S, follow_redirects=False)
    hold = 0.0
    try:
        snap = _read(_Api(c, token))
    except _Stop as exc:
        log.info("notion: %s", exc.reason)
        snap = {"connected": False, "error": exc.reason, "pages": [], "databases": []}
        if exc.retry_after:
            hold = now + exc.retry_after
            if _cache.get("key") == key and _cache.get("good") is not None:
                snap = _cache["good"]
    except _Skip as exc:  # the search itself 403/404
        snap = {"connected": False, "error": f"Notion answered {exc.code}", "pages": [], "databases": []}
    except Exception as exc:  # noqa: BLE001  never raise into a check
        log.warning("notion: snapshot failed (%s)", type(exc).__name__)
        snap = {"connected": False, "error": "could not read Notion", "pages": [], "databases": []}
    finally:
        if own:
            c.close()
    with _lock:
        _cache.update(key=key, at=time.monotonic(), snap=snap, hold_until=hold)
        if snap.get("connected"):
            _cache["good"] = snap
    return snap


def status(client: httpx.Client | None = None) -> dict:
    snap = snapshot(client)
    return {"connected": bool(snap.get("connected")), "error": snap.get("error"),
            "pages": len(snap.get("pages") or []) if snap.get("connected") else 0}


# ---------------------------------------------------------------- the text a check reads
def _n(count: int, word: str) -> str:
    return f"{count} {word}" + ("" if count == 1 else "s")


def state_text(snap: dict | None) -> str:
    if not snap or (not snap.get("connected") and not snap.get("error")):
        return NOT_CONNECTED + "\n"
    if not snap.get("connected"):
        return f"notion: error {snap['error']}\n"
    pages, dbs = snap.get("pages") or [], snap.get("databases") or []
    lines = [f"notion: connected, {_n(len(pages), 'page')}, {_n(len(dbs), 'database')} shared with miyagi"]
    for p in pages:
        t = p["title"]
        lines.append(f'page "{t}" (edited {p["edited"]})' if p.get("edited") else f'page "{t}"')
        lines += [f'"{t}" property {n}: {v or "(empty)"}' for n, v in p.get("props") or []]
        lines += [f'"{t}" {b}' for b in p.get("blocks") or []]
        if p.get("cut"):
            lines.append(f'"{t}" (more blocks not read)')
    for d in dbs:
        t = d["title"]
        lines.append(f'database "{t}": properties ' + ", ".join(f"{n} ({k})" for n, k in d.get("schema") or []))
        if not d.get("readable", True):
            lines.append(f'"{t}" rows not readable')
        for r in d.get("rows") or []:
            vals = ", ".join(f"{n} = {v or '(empty)'}" for n, v in r.get("values") or [])
            lines.append(f'"{t}" row "{r["title"]}": {vals}' if vals else f'"{t}" row "{r["title"]}"')
    return "\n".join(lines) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike, client: httpx.Client | None = None) -> bool:
    """Bring <lesson>/notion-state.txt up to date (at most every 3 s per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        text = state_text(snapshot(client))
        p = Path(key)
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception as exc:  # noqa: BLE001  a check reads whatever is on disk
        log.warning("notion state refresh failed (%s)", type(exc).__name__)
        return False

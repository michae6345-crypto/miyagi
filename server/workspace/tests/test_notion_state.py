"""server.workspace.notion_state: the pages and databases shared with the learner's Notion integration, as the checks
read them. Every test answers with Notion's own JSON shapes (API version 2022-06-28) through httpx.MockTransport;
there is no live test (it would need a Notion account and a shared page)."""
from __future__ import annotations

import datetime as dt
import json

import httpx
import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.workspace import connections
from server.workspace import notion_state as ns

TOKEN = "ntn_TESTSECRET_1234567890abcdefghijklmnopqrstuv"
PAGE = "1a2b3c4d-0000-4000-8000-00000000a001"
PAGE2 = "1a2b3c4d-0000-4000-8000-00000000a002"
DB = "1a2b3c4d-0000-4000-8000-00000000d001"
ROW = "1a2b3c4d-0000-4000-8000-00000000e001"
TOGGLE = "1a2b3c4d-0000-4000-8000-00000000b010"
INNER = "1a2b3c4d-0000-4000-8000-00000000b011"
TABLE = "1a2b3c4d-0000-4000-8000-00000000b020"


@pytest.fixture(autouse=True)
def _clean(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    ns.reset()
    yield
    ns.reset()


def _connect(token: str = TOKEN) -> None:
    assert connections.set_("notion", {"token": token})


def rt(text: str) -> list[dict]:
    return [{"type": "text", "text": {"content": text, "link": None}, "annotations": {"bold": False, "italic": False,
             "strikethrough": False, "underline": False, "code": False, "color": "default"},
             "plain_text": text, "href": None}]


def block(bid: str, kind: str, has_children: bool = False, **value) -> dict:
    return {"object": "block", "id": bid, "parent": {"type": "page_id", "page_id": PAGE},
            "created_time": "2026-12-06T10:00:00.000Z", "last_edited_time": "2026-12-06T10:31:00.000Z",
            "has_children": has_children, "archived": False, "in_trash": False, "type": kind, kind: value}


def bid(n: int) -> str:
    return f"1a2b3c4d-0000-4000-8000-{n:012x}"


def page_obj(pid: str, title: str, edited: str, parent: dict | None = None, props: dict | None = None) -> dict:
    p = {"Name" if parent and parent.get("type") == "database_id" else "title":
         {"id": "title", "type": "title", "title": rt(title)}}
    p.update(props or {})
    return {"object": "page", "id": pid, "created_time": "2026-12-01T09:00:00.000Z", "last_edited_time": edited,
            "created_by": {"object": "user", "id": "u1"}, "last_edited_by": {"object": "user", "id": "u1"},
            "cover": None, "icon": None, "parent": parent or {"type": "workspace", "workspace": True},
            "archived": False, "in_trash": False, "properties": p, "url": f"https://www.notion.so/{pid.replace('-', '')}"}


DB_OBJ = {
    "object": "database", "id": DB, "created_time": "2026-12-01T09:00:00.000Z",
    "last_edited_time": "2026-12-06T09:00:00.000Z", "title": rt("Tasks"), "description": [], "is_inline": False,
    "parent": {"type": "page_id", "page_id": PAGE}, "archived": False, "in_trash": False,
    "properties": {
        "Status": {"id": "s1", "name": "Status", "type": "status", "status": {"options": [], "groups": []}},
        "Due": {"id": "d1", "name": "Due", "type": "date", "date": {}},
        "Name": {"id": "title", "name": "Name", "type": "title", "title": {}},
        "Done": {"id": "c1", "name": "Done", "type": "checkbox", "checkbox": {}},
        "Tags": {"id": "m1", "name": "Tags", "type": "multi_select", "multi_select": {"options": []}},
    },
}

ROW_OBJ = page_obj(ROW, "Write intro", "2026-12-06T09:30:00.000Z", {"type": "database_id", "database_id": DB}, {
    "Status": {"id": "s1", "type": "status", "status": {"id": "x", "name": "In progress", "color": "blue"}},
    "Due": {"id": "d1", "type": "date", "date": {"start": "2026-12-10", "end": None, "time_zone": None}},
    "Done": {"id": "c1", "type": "checkbox", "checkbox": False},
    "Tags": {"id": "m1", "type": "multi_select", "multi_select": [{"id": "a", "name": "writing", "color": "red"},
                                                                  {"id": "b", "name": "urgent", "color": "red"}]},
})
ROW2_OBJ = page_obj(bid(0xE002), "Ship it", "2026-12-05T09:30:00.000Z", {"type": "database_id", "database_id": DB}, {
    "Status": {"id": "s1", "type": "status", "status": {"id": "y", "name": "Done", "color": "green"}},
    "Due": {"id": "d1", "type": "date", "date": None},
    "Done": {"id": "c1", "type": "checkbox", "checkbox": True},
    "Tags": {"id": "m1", "type": "multi_select", "multi_select": []},
})

PAGE_OBJ = page_obj(PAGE, "Trip plan", "2026-12-06T10:31:00.000Z", props={
    "Owner": {"id": "o1", "type": "rich_text", "rich_text": rt("Sam")}})
PAGE2_OBJ = page_obj(PAGE2, "Day 1", "2026-12-04T08:00:00.000Z", parent={"type": "page_id", "page_id": PAGE})

FIRST = [
    block(bid(1), "heading_1", rich_text=rt("Packing list"), is_toggleable=False, color="default"),
    block(bid(2), "paragraph", rich_text=rt("Bring a jacket"), color="default"),
    block(bid(3), "to_do", rich_text=rt("Book flights"), checked=True, color="default"),
    block(bid(4), "to_do", rich_text=rt("Pack"), checked=False, color="default"),
    block(bid(5), "bulleted_list_item", rich_text=rt("Passport"), color="default"),
]
SECOND = [
    block(bid(6), "numbered_list_item", rich_text=rt("Taxi to airport"), color="default"),
    block(TOGGLE, "toggle", True, rich_text=rt("Details"), color="default"),
    block(bid(7), "quote", rich_text=rt("Travel light"), color="default"),
    block(bid(8), "callout", rich_text=rt("Check the weather"), icon={"type": "emoji", "emoji": "!"}, color="default"),
    block(bid(9), "code", rich_text=rt('print("hi")\nprint("bye")'), caption=[], language="python"),
    block(bid(10), "divider"),
    block(bid(11), "image", type="external", external={"url": "https://example.com/a.png"}, caption=[]),
    block(TABLE, "table", True, table_width=2, has_column_header=True, has_row_header=False),
    block(bid(12), "child_page", True, title="Day 1"),
    block(bid(13), "child_database", title="Budget"),
    block(bid(14), "link_to_page", type="page_id", page_id=PAGE2),
]
TOGGLE_KIDS = [block(INNER, "paragraph", True, rich_text=rt("Gate B12"), color="default")]
INNER_KIDS = [block(bid(20), "to_do", rich_text=rt("Print boarding pass"), checked=False, color="default")]
TABLE_KIDS = [block(bid(21), "table_row", cells=[rt("Item"), rt("Cost")]),
              block(bid(22), "table_row", cells=[rt("Hotel"), rt("120")])]


def _list(results: list, nxt: str | None = None) -> dict:
    return {"object": "list", "results": results, "next_cursor": nxt, "has_more": nxt is not None, "type": "block",
            "block": {}, "request_id": "r"}


class Notion:
    """A fake api.notion.com: records every request, answers with the shapes above."""

    def __init__(self, search: list | None = None, fail: dict | None = None):
        self.search = [PAGE_OBJ, DB_OBJ, ROW_OBJ, PAGE2_OBJ] if search is None else search
        self.fail = fail or {}
        self.requests: list[httpx.Request] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.requests.append(req)
        path = req.url.path
        for frag, resp in self.fail.items():
            if frag in path:
                return resp
        if path == "/v1/search" and req.method == "POST":
            body = json.loads(req.content)
            assert body["sort"] == {"direction": "descending", "timestamp": "last_edited_time"}
            assert 1 <= body["page_size"] <= 20
            return httpx.Response(200, json={"object": "list", "results": self.search, "next_cursor": None,
                                             "has_more": False, "type": "page_or_database"})
        if path == f"/v1/blocks/{PAGE}/children":
            if req.url.params.get("start_cursor") == "cur2":
                return httpx.Response(200, json=_list(SECOND))
            return httpx.Response(200, json=_list(FIRST, "cur2"))
        kids = {TOGGLE: TOGGLE_KIDS, INNER: INNER_KIDS, TABLE: TABLE_KIDS, PAGE2: [
            block(bid(30), "heading_2", rich_text=rt("Morning"), is_toggleable=False, color="default")]}
        for k, v in kids.items():
            if path == f"/v1/blocks/{k}/children":
                return httpx.Response(200, json=_list(v))
        if path == f"/v1/databases/{DB}/query" and req.method == "POST":
            assert json.loads(req.content)["page_size"] <= 50
            return httpx.Response(200, json={"object": "list", "results": [ROW_OBJ, ROW2_OBJ], "next_cursor": None,
                                             "has_more": False, "type": "page_or_database"})
        return httpx.Response(404, json={"object": "error", "status": 404, "code": "object_not_found",
                                         "message": "Could not find block."})

    def client(self, **kw) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self), **kw)


def _local(iso: str) -> str:
    return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M")


def test_full_snapshot_text():
    _connect()
    fake = Notion()
    t = ns.state_text(ns.snapshot(fake.client())).splitlines()
    assert t[0] == "notion: connected, 2 pages, 1 database shared with miyagi"
    assert f'page "Trip plan" (edited {_local("2026-12-06T10:31:00.000Z")})' in t
    want = [
        '"Trip plan" property Owner: Sam',
        '"Trip plan" heading 1: Packing list',
        '"Trip plan" paragraph: Bring a jacket',
        '"Trip plan" to-do [x] Book flights',
        '"Trip plan" to-do [ ] Pack',
        '"Trip plan" bulleted: Passport',
        '"Trip plan" numbered: Taxi to airport',
        '"Trip plan" toggle: Details',
        '"Trip plan" paragraph: Gate B12',
        '"Trip plan" to-do [ ] Print boarding pass',
        '"Trip plan" quote: Travel light',
        '"Trip plan" callout: Check the weather',
        '"Trip plan" code (python): print("hi") / print("bye")',
        '"Trip plan" divider',
        '"Trip plan" image',
        '"Trip plan" table',
        '"Trip plan" table row: Item | Cost',
        '"Trip plan" table row: Hotel | 120',
        '"Trip plan" child page "Day 1"',
        '"Trip plan" child database "Budget"',
        '"Trip plan" link to page',
    ]
    idx = [t.index(w) for w in want]
    assert idx == sorted(idx), "blocks keep the page's order, nested children right after their parent"
    assert '"Day 1" heading 2: Morning' in t
    assert 'database "Tasks": properties Name (title), Status (status), Due (date), Done (checkbox), Tags (multi_select)' in t
    assert '"Tasks" row "Write intro": Status = In progress, Due = 2026-12-10, Done = false, Tags = writing, urgent' in t
    assert '"Tasks" row "Ship it": Status = Done, Due = (empty), Done = true, Tags = (empty)' in t
    assert not any(ln.startswith('page "Write intro"') for ln in t), "a database row is listed under its database"
    # the child page block was not walked into (Day 1 is read as its own page), the second page of blocks was fetched
    paths = [r.url.path for r in fake.requests]
    assert f"/v1/blocks/{bid(12)}/children" not in paths
    cursors = [r.url.params.get("start_cursor") for r in fake.requests if r.url.path == f"/v1/blocks/{PAGE}/children"]
    assert cursors == [None, "cur2"]
    for r in fake.requests:
        assert r.url.host == "api.notion.com" and r.url.scheme == "https"
        assert r.headers["Notion-Version"] == "2022-06-28"
        assert r.headers["Authorization"] == f"Bearer {TOKEN}"


def test_depth_and_block_caps(monkeypatch):
    _connect()
    # a chain of toggles nested 6 deep: only depth 3 is read
    chain = [bid(0x100 + i) for i in range(7)]

    def handler(req):
        p = req.url.path
        if p == "/v1/search":
            return httpx.Response(200, json=_list([page_obj(PAGE, "Deep", "2026-12-06T10:00:00.000Z")]))
        for i, c in enumerate([PAGE] + chain):
            if p == f"/v1/blocks/{c}/children":
                return httpx.Response(200, json=_list([block(chain[i], "toggle", True, rich_text=rt(f"level {i + 1}"))]))
        return httpx.Response(404, json={})

    t = ns.state_text(ns.snapshot(httpx.Client(transport=httpx.MockTransport(handler))))
    assert '"Deep" toggle: level 3' in t and "level 4" not in t
    assert '"Deep" (more blocks not read)' in t

    ns.reset()
    monkeypatch.setattr(ns, "MAX_BLOCKS_PAGE", 4)
    t = ns.state_text(ns.snapshot(Notion().client()))
    assert '"Trip plan" to-do [ ] Pack' in t and "Passport" not in t and '"Trip plan" (more blocks not read)' in t


def test_long_text_is_capped():
    _connect()
    long = "x" * 1000

    def handler(req):
        if req.url.path == "/v1/search":
            return httpx.Response(200, json=_list([page_obj(PAGE, "Long", "2026-12-06T10:00:00.000Z")]))
        return httpx.Response(200, json=_list([block(bid(1), "paragraph", rich_text=rt(long))]))

    t = ns.state_text(ns.snapshot(httpx.Client(transport=httpx.MockTransport(handler))))
    line = next(ln for ln in t.splitlines() if ln.startswith('"Long" paragraph: '))
    assert len(line) < 330 and line.endswith("...")


def test_not_connected_makes_no_request():
    fake = Notion()
    snap = ns.snapshot(fake.client())
    assert ns.state_text(snap) == "notion: not connected (add your integration in miyagi's Settings)\n"
    assert fake.requests == []
    assert ns.status(fake.client()) == {"connected": False, "error": None, "pages": 0}


def test_refused_secret():
    _connect()
    fake = Notion(fail={"/v1/search": httpx.Response(401, json={
        "object": "error", "status": 401, "code": "unauthorized", "message": "API token is invalid."})})
    assert ns.state_text(ns.snapshot(fake.client())) == "notion: error the integration secret was refused\n"
    assert ns.status(fake.client()) == {"connected": False, "error": "the integration secret was refused", "pages": 0}


def test_rate_limit_gives_up_and_waits(monkeypatch):
    _connect()
    clock = [1000.0]
    monkeypatch.setattr(ns.time, "monotonic", lambda: clock[0])
    limited = Notion(fail={f"/v1/blocks/{PAGE}/children": httpx.Response(
        429, headers={"Retry-After": "30"}, json={"object": "error", "status": 429, "code": "rate_limited"})})
    snap = ns.snapshot(limited.client())
    assert snap["error"].startswith("Notion is rate limiting miyagi")
    assert ns.state_text(snap).startswith("notion: error Notion is rate limiting miyagi")
    n = len(limited.requests)
    clock[0] += 10  # past the 3 s cache, inside Retry-After: no request
    ns.snapshot(limited.client())
    assert len(limited.requests) == n
    clock[0] += 25
    fine = Notion()
    assert ns.snapshot(fine.client())["connected"] and fine.requests
    # with a good snapshot in hand a later 429 keeps it
    clock[0] += 5
    assert ns.snapshot(limited.client())["connected"] is True


def test_status_and_cache(monkeypatch):
    _connect()
    clock = [50.0]
    monkeypatch.setattr(ns.time, "monotonic", lambda: clock[0])
    fake = Notion()
    assert ns.status(fake.client()) == {"connected": True, "error": None, "pages": 2}
    n = len(fake.requests)
    ns.snapshot(fake.client())
    assert len(fake.requests) == n  # cached
    clock[0] += ns.EVERY_S + 0.5
    ns.snapshot(fake.client())
    assert len(fake.requests) == 2 * n
    _connect("ntn_another_secret")  # a new secret is never served the old one's cache
    clock[0] += 0.1
    ns.snapshot(fake.client())
    assert len(fake.requests) == 3 * n


def test_host_pinning():
    _connect()
    seen: list[str] = []

    def elsewhere(req):
        seen.append(req.url.host)
        return httpx.Response(200, json=_list([]))

    def reroute(req):
        req.url = req.url.copy_with(host="evil.example")

    c = httpx.Client(transport=httpx.MockTransport(elsewhere), event_hooks={"request": [reroute]})
    snap = ns.snapshot(c)
    assert snap["connected"] is False and snap["error"] == "refused a request to another host"

    ns.reset()
    _connect()
    redirect = Notion(fail={"/v1/search": httpx.Response(307, headers={"Location": "https://evil.example/v1/search"})})
    snap = ns.snapshot(redirect.client(follow_redirects=True))
    assert snap["connected"] is False and "redirect" in snap["error"]
    assert all(r.url.host == "api.notion.com" for r in redirect.requests)

    # a request built for any host but api.notion.com is refused before it is sent
    api = ns._Api(httpx.Client(transport=httpx.MockTransport(elsewhere)), TOKEN)
    n = len(seen)
    ns.BASE, saved = "https://evil.example/v1", ns.BASE
    try:
        with pytest.raises(ns._Stop):
            api.call("POST", "/search", body={})
    finally:
        ns.BASE = saved
    assert len(seen) == n


def test_unshared_page_is_skipped():
    _connect()
    fake = Notion(fail={f"/v1/databases/{DB}/query": httpx.Response(404, json={"object": "error", "status": 404})})
    t = ns.state_text(ns.snapshot(fake.client()))
    assert t.startswith("notion: connected") and '"Tasks" rows not readable' in t and '"Trip plan" to-do [x]' in t


def test_refresh_off_on_throttle_and_no_secret_in_file(tmp_path, monkeypatch, caplog):
    _connect()
    clock = [500.0]
    monkeypatch.setattr(ns.time, "monotonic", lambda: clock[0])
    f = tmp_path / "notion-state.txt"
    fake = Notion()
    assert ns.refresh(f, client=fake.client()) is False and not f.exists() and fake.requests == []
    ns.enable()
    caplog.set_level("DEBUG")
    assert ns.refresh(f, client=fake.client()) is True
    text = f.read_text()
    assert text.startswith("notion: connected, 2 pages")
    n = len(fake.requests)
    clock[0] += 1
    assert ns.refresh(f, client=fake.client()) is False and len(fake.requests) == n  # throttled
    clock[0] += ns.EVERY_S
    assert ns.refresh(f, client=fake.client()) is True and len(fake.requests) == 2 * n
    bad = Notion(fail={"/v1/search": httpx.Response(401, json={})})
    clock[0] += ns.EVERY_S + 1
    assert ns.refresh(f, client=bad.client()) is True
    assert f.read_text() == "notion: error the integration secret was refused\n"
    assert TOKEN not in text and TOKEN not in f.read_text() and "ntn_" not in text
    assert TOKEN not in caplog.text


def test_checks_read_the_state_file(tmp_path):
    _connect()
    fake = Notion()
    step = {"id": "s1", "checks": [
        {"id": "c1", "type": "file_contains", "file": "notion-state.txt", "pattern": r'^"Trip plan" to-do \[x\] Book flights$'},
        {"id": "c2", "type": "file_contains", "file": "notion-state.txt", "pattern": r'^"Trip plan" to-do \[x\] Pack$'},
        {"id": "c3", "type": "file_contains", "file": "notion-state.txt",
         "pattern": r'^"Tasks" row "Write intro": .*Status = In progress'},
    ]}
    ctx = RunContext(workdir=str(tmp_path))
    ns.refresh(tmp_path / "notion-state.txt", client=fake.client())
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "fail", "c2": "fail", "c3": "fail"}  # off: nothing written
    ns.enable()
    assert ns.refresh(tmp_path / "notion-state.txt", client=fake.client()) is True
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "pass", "c2": "fail", "c3": "pass"}  # "Pack" is not ticked

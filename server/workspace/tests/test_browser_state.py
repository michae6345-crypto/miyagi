"""server.workspace.browser_state: the pages in miyagi's own Chrome as the checks read them. Unit tests use the
DevTools Protocol's own answer shapes; the live test (skipped without a Chromium) starts a real headless Chromium on
miyagi's profile, serves a page from 127.0.0.1 and reads it."""
from __future__ import annotations

import functools
import glob
import http.server
import json
import os
import subprocess
import threading
import time
from pathlib import Path

import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.config import safe_env
from server.workspace import browser_state as bs


@pytest.fixture(autouse=True)
def _clean(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    bs.reset()
    yield
    bs.reset()


SNAP = {
    "port": 9222,
    "pages": [
        {"read": True, "url": "http://localhost:5173/", "title": "My App", "readyState": "complete",
         "outline": ["h1 \"Welcome\"", "button#save.primary \"Save\"", "input#email type=email value=\"a@b.co\""],
         "text": "Welcome\n\nSave\n", "more": False,
         "console": [("log", "Hello"), ("error", "Uncaught TypeError: x is undefined (app.js:12)")]},
        {"read": True, "url": "file:///Users/me/lesson/index.html", "title": "", "readyState": "complete",
         "outline": [], "text": "", "console": []},
        {"read": False, "url": "https://mail.example.com/inbox?id=7"},
    ],
}


def test_state_text():
    t = bs.state_text(SNAP).splitlines()
    assert t[0] == "browser: miyagi's Chrome (port 9222)"
    assert 'page 1: http://localhost:5173/ "My App" (complete)' in t
    assert {'page 1 element: h1 "Welcome"', 'page 1 element: button#save.primary "Save"',
            'page 1 element: input#email type=email value="a@b.co"'} <= set(t)
    assert "page 1 text: Welcome" in t and "page 1 text: Save" in t
    assert "page 1 console log: Hello" in t
    assert "page 1 console error: Uncaught TypeError: x is undefined (app.js:12)" in t
    assert "page 1 errors: none" not in t and "page 2 errors: none" in t
    assert "page 3: https://mail.example.com (not read)" in t
    assert "inbox" not in "\n".join(t)
    assert bs.state_text(None) == "browser: not open (miyagi reads only its own Chrome profile)\n"
    assert bs.state_text({"port": 1, "pages": []}).splitlines()[1] == "pages: none"


@pytest.mark.parametrize("url,local", [
    ("http://localhost:5173/", True), ("http://127.0.0.1:8000/x", True), ("http://[::1]:3000/", True),
    ("https://app.localhost/", True), ("file:///tmp/index.html", True),
    ("https://example.com/", False), ("http://localhost.evil.com/", False), ("http://127.0.0.2/", False),
    ("data:text/html,<p>hi</p>", False), ("about:blank", False), ("javascript:alert(1)", False), ("", False),
])
def test_is_local(url, local):
    assert bs.is_local(url) is local


def test_origin_and_skipped():
    assert bs.origin("https://user:pw@mail.example.com/inbox?x=1") == "https://mail.example.com"
    assert bs.origin("data:text/html,secret") == "data:" and bs.origin("about:blank#x") == "about:blank"
    for u in ("chrome://newtab/", "devtools://devtools/bundled/inspector.html", "chrome-extension://abc/popup.html"):
        assert bs.is_skipped(u)
    assert not bs.is_skipped("http://localhost/")


def test_snapshot_reads_only_local_pages(monkeypatch):
    monkeypatch.setattr(bs, "targets", lambda port: [
        {"type": "page", "id": "A", "url": "http://localhost:5173/"},
        {"type": "page", "id": "B", "url": "https://bank.example.com/account"},
        {"type": "page", "id": "C", "url": "chrome://newtab/"},
        {"type": "service_worker", "id": "D", "url": "http://localhost:5173/sw.js"},
        {"type": "iframe", "id": "E", "url": "http://localhost:5173/frame"},
        {"type": "page", "id": "F", "url": "http://localhost:3000/"},
    ])
    asked = []

    def reader(port, tid):
        asked.append(tid)
        if tid == "F":
            return {"url": "https://elsewhere.example.com/", "title": "moved"}  # navigated away between list and read
        return {"url": "http://localhost:5173/", "title": "App", "readyState": "complete", "outline": [], "text": "",
                "console": []}

    snap = bs.snapshot(port=9222, reader=reader)
    assert asked == ["A", "F"]
    t = bs.state_text(snap)
    assert 'page 1: http://localhost:5173/ "App" (complete)' in t
    assert "page 2: https://bank.example.com (not read)" in t
    assert "page 3: http://localhost:3000 (not read)" in t and "moved" not in t and "elsewhere" not in t
    assert "chrome://" not in t and "sw.js" not in t and "frame" not in t
    assert bs.snapshot(port=None, reader=reader) is None  # no DevToolsActivePort in the temp profile


def test_console_entries():
    exc = {"method": "Runtime.exceptionThrown", "params": {"exceptionDetails": {
        "text": "Uncaught", "lineNumber": 11, "url": "http://localhost:5173/src/app.js?t=1",
        "exception": {"description": "TypeError: x is undefined\n    at f (app.js:12:3)"}}}}
    assert bs.console_entry(exc) == ("error", "Uncaught TypeError: x is undefined (app.js:12)")
    log = {"method": "Runtime.consoleAPICalled", "params": {"type": "log", "args": [
        {"type": "string", "value": "Hello"}, {"type": "number", "value": 3}, {"type": "object", "description": "Object"}]}}
    assert bs.console_entry(log) == ("log", "Hello 3 Object")
    err = {"method": "Runtime.consoleAPICalled", "params": {"type": "error", "args": [{"type": "string", "value": "bad"}],
           "stackTrace": {"callFrames": [{"url": "http://localhost/main.js", "lineNumber": 4}]}}}
    assert bs.console_entry(err) == ("error", "bad (main.js:5)")
    warn = {"method": "Runtime.consoleAPICalled", "params": {"type": "warning", "args": [{"type": "string", "value": "w"}]}}
    assert bs.console_entry(warn) == ("warning", "w")
    assert bs.console_entry({"method": "Runtime.consoleAPICalled", "params": {"type": "debug", "args": []}}) is None
    net = {"method": "Log.entryAdded", "params": {"entry": {"level": "error", "url": "http://localhost/logo.png",
           "text": "Failed to load resource: the server responded with a status of 404 (Not Found)"}}}
    assert bs.console_entry(net) == ("error", "Failed to load resource: the server responded with a status of 404 "
                                              "(Not Found) (logo.png)")
    fav = {"method": "Log.entryAdded", "params": {"entry": {"level": "error", "url": "http://localhost/favicon.ico",
           "text": "Failed to load resource"}}}
    assert bs.console_entry(fav) is None
    assert bs.console_entry({"method": "Log.entryAdded", "params": {"entry": {"level": "verbose", "text": "x"}}}) is None
    assert bs.console_entry({"method": "Page.loadEventFired", "params": {}}) is None


class FakeWS:
    """A DevTools page session: replays console events on enable, then answers each call."""

    def __init__(self, url, events, value):
        self.url, self.events, self.value, self.out = url, list(events), value, []

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def send(self, data):
        msg = json.loads(data)
        if msg["method"] == "Runtime.enable":
            self.out += self.events
        self.out.append({"id": msg["id"], "result": {"result": {"type": "object", "value": self.value}}
                         if msg["method"] == "Runtime.evaluate" else {}})

    def recv(self, timeout=None):
        if not self.out:
            raise TimeoutError
        return json.dumps(self.out.pop(0))


def test_read_page_session():
    seen = []
    events = [{"method": "Runtime.consoleAPICalled", "params": {"type": "log", "args": [{"type": "string", "value": f"n{i}"}]}}
              for i in range(60)]
    value = {"url": "http://localhost:5173/", "title": "T", "readyState": "complete", "outline": [], "text": ""}

    def connect(url):
        seen.append(url)
        return FakeWS(url, events, value)

    got = bs.read_page(9222, "ABC", connect=connect)
    assert seen == ["ws://127.0.0.1:9222/devtools/page/ABC"]
    assert got["title"] == "T" and len(got["console"]) == bs.MAX_CONSOLE and got["console"][-1] == ("log", "n59")
    assert bs.read_page(9222, "ABC", connect=lambda u: (_ for _ in ()).throw(OSError("refused"))) is None


def test_launch_argv_uses_miyagis_own_profile(tmp_path, monkeypatch):
    chrome = tmp_path / "chrome"
    chrome.write_text("#!/bin/sh\n")
    chrome.chmod(0o755)
    monkeypatch.setenv("MIYAGI_CHROME", str(chrome))
    assert bs.chrome_paths()[0] == str(chrome)
    argv = bs.launch_argv("http://localhost:5173/")
    prof = tmp_path / "home" / "chrome-profile"
    assert argv == [str(chrome), f"--user-data-dir={prof}", "--remote-debugging-port=0", "--no-first-run",
                    "--no-default-browser-check", "http://localhost:5173/"]
    assert prof.is_dir() and bs.profile_dir() == prof
    monkeypatch.setattr(bs, "chrome_paths", lambda: [])
    assert bs.launch_argv("http://localhost/") is None


def test_debug_port_stale_file(monkeypatch):
    prof = bs.profile_dir()
    prof.mkdir(parents=True)
    assert bs.debug_port() is None
    (prof / "DevToolsActivePort").write_text("garbage\n")
    assert bs.debug_port() is None
    (prof / "DevToolsActivePort").write_text("9\n/devtools/browser/x\n")  # nothing listens there: Chrome is gone
    assert bs.debug_port() is None
    monkeypatch.setattr(bs, "_http_json", lambda port, path, method="GET": {"Browser": "Chrome/131"})
    assert bs.debug_port() == 9


def test_checks_read_a_fresh_state_file(tmp_path, monkeypatch):
    monkeypatch.setattr(bs, "snapshot", lambda: SNAP)
    step = {"id": "s1", "checks": [
        {"id": "c1", "type": "file_contains", "file": "browser-state.txt", "pattern": r'^page \d+ element: h1 "Welcome"$'},
        {"id": "c2", "type": "file_contains", "file": "browser-state.txt", "pattern": r"^page 1 errors: none$"},
    ]}
    ctx = RunContext(workdir=str(tmp_path))
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "fail", "c2": "fail"}  # off: nothing written, nothing read
    bs.enable()
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "pass", "c2": "fail"}  # the page threw a TypeError
    assert (tmp_path / "browser-state.txt").read_text() == bs.state_text(SNAP)


def test_refresh_never_raises_and_is_throttled(tmp_path, monkeypatch):
    bs.enable()
    monkeypatch.setattr(bs, "snapshot", lambda: 1 / 0)
    assert bs.refresh(tmp_path / "browser-state.txt") is False
    monkeypatch.setattr(bs, "snapshot", lambda: None)
    assert bs.refresh(tmp_path / "browser-state.txt") is False  # within a second of the last try
    bs.reset()
    bs.enable()
    assert bs.refresh(tmp_path / "browser-state.txt") is True
    assert (tmp_path / "browser-state.txt").read_text() == "browser: not open (miyagi reads only its own Chrome profile)\n"


# ---------------------------------------------------------------- a real Chromium
def _chromium() -> str | None:
    for pat in ("/opt/pw-browsers/chromium-*/chrome-linux*/chrome",
                str(Path.home() / ".cache/ms-playwright/chromium-*/chrome-linux*/chrome")):
        for p in sorted(glob.glob(pat), reverse=True):
            if os.access(p, os.X_OK):
                return p
    return None


PAGE = """<!doctype html><html><head><title>My App</title></head><body>
<h1>Welcome</h1>
<button id="save" class="primary">Save</button>
<input id="email" type="email" value="a@b.co"><input id="pw" type="password" value="hunter2">
<img alt="Logo" src="/img/logo.png"><a class="nav" href="/about">About</a>
<script src="app.js"></script>
</body></html>
"""
APP = """console.log("Hello from app");
document.getElementById("save").addEventListener("click", () => {
  console.error("save failed");
  null.save();
});
setTimeout(() => { undefinedThing.x = 1; }, 0);
"""


@pytest.mark.skipif(_chromium() is None, reason="no Chromium (Playwright's) in this environment")
def test_real_chromium(tmp_path, monkeypatch):
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_text(PAGE)
    (site / "app.js").write_text(APP)

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_port}/index.html"
    monkeypatch.setenv("MIYAGI_CHROME", _chromium())
    argv = bs.launch_argv(url)
    assert argv and argv[1] == f"--user-data-dir={tmp_path / 'home' / 'chrome-profile'}"
    assert bs.debug_port() is None and bs.state_text(bs.snapshot()) == "browser: not open (miyagi reads only its own Chrome profile)\n"
    proc = subprocess.Popen([argv[0], "--headless=new", "--no-sandbox", *argv[1:]], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, env=safe_env())
    try:
        port = None
        for _ in range(150):
            if (port := bs.debug_port()) is not None:
                break
            time.sleep(0.1)
        assert port, "Chromium never wrote DevToolsActivePort"

        def lines():
            for _ in range(50):  # until the page loaded and the setTimeout threw
                t = bs.state_text(bs.snapshot())
                if "(complete)" in t and "undefinedThing" in t:
                    return t
                time.sleep(0.1)
            return t

        t = lines()
        assert t.startswith(f"browser: miyagi's Chrome (port {port})\n"), t
        n = next(ln for ln in t.splitlines() if ln.endswith('"My App" (complete)')).split(":")[0]  # "page N"
        assert f'{n}: {url} "My App" (complete)' in t
        for want in ['element: h1 "Welcome"', 'element: button#save.primary "Save"',
                     'element: input#email type=email value="a@b.co"', "element: input#pw type=password value=(hidden)",
                     'element: img alt="Logo" src=logo.png', 'element: a.nav href=/about "About"',
                     "text: Welcome", "console log: Hello from app",
                     "console error: Uncaught ReferenceError: undefinedThing is not defined (app.js:6)"]:
            assert f"{n} {want}" in t.splitlines(), (want, t)
        assert "hunter2" not in t and f"{n} errors: none" not in t
        assert any(ln.startswith(f"{n} console error: Failed to load resource") and ln.endswith("(logo.png)")
                   for ln in t.splitlines()), t
        assert "favicon" not in t

        # a click after miyagi last looked: the next refresh's replay has it
        tid = next(x["id"] for x in bs.targets(port) if x.get("url") == url)
        from websockets.sync.client import connect

        with connect(f"ws://127.0.0.1:{port}/devtools/page/{tid}", proxy=None, open_timeout=5) as ws:
            ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                "params": {"expression": "document.getElementById('save').click()"}}))
            while json.loads(ws.recv(timeout=5)).get("id") != 1:
                pass
        t = bs.state_text(bs.snapshot())
        assert f"{n} console error: save failed (app.js:3)" in t.splitlines(), t
        assert any(ln.startswith(f"{n} console error: Uncaught TypeError: Cannot read properties of null") for ln in
                   t.splitlines()), t

        # pages that are not the learner's own are never read
        for other in ("about:blank", "data:text/html,<title>Secret</title><h1>secret%20words</h1>"):
            assert bs._http_json(port, "/json/new?" + other, method="PUT")
        t = bs.state_text(bs.snapshot())
        assert any(ln.endswith(": about:blank (not read)") for ln in t.splitlines()), t
        assert any(ln.endswith(": data: (not read)") for ln in t.splitlines()), t
        assert "ecret" not in t

        # the check path: the evaluator refreshes browser-state.txt before reading it
        bs.enable()
        lesson = tmp_path / "lesson"
        lesson.mkdir()
        step = {"id": "s1", "checks": [
            {"id": "c1", "type": "file_contains", "file": "browser-state.txt", "pattern": r'^page \d+ element: h1 "Welcome"$'},
            {"id": "c2", "type": "file_contains", "file": "browser-state.txt", "pattern": r"^page \d+ console error: Uncaught"},
        ]}
        got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(lesson)))}
        assert got == {"c1": "pass", "c2": "pass"}
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(5)
        srv.shutdown()
    for _ in range(30):  # Chrome gone: the profile's port file is stale and reads as not open
        if bs.debug_port() is None:
            break
        time.sleep(0.1)
    assert bs.debug_port() is None

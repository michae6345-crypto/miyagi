"""The browser: the pages open in miyagi's own Chrome, read through the Chrome DevTools Protocol (Dec 6, integrations,
docs/INTEGRATIONS.md). Web-dev lessons (HTML/CSS/JS, React) are graded from the real page, not screen OCR.

    launch_argv(url)  the command line that opens `url` in miyagi's Chrome: its own profile (never the learner's),
                      remote debugging on a port Chrome picks. The engine runs it through its workspace launcher.
    debug_port()      that Chrome's DevTools port (from DevToolsActivePort in the profile), None when it isn't running
    snapshot()        {port, pages: [...]} read from it, None when it isn't running
    state_text(snap)  the snapshot as the lines a check reads (below)
    refresh(path)     write state_text to <lesson>/browser-state.txt, at most once a second (the evaluator calls it
                      before a check reads that file, through server/checks/app_files.py; off unless enable())

The text, one fact per line:

    browser: miyagi's Chrome (port 9222)                       or  browser: not open (miyagi reads only its own Chrome profile)
    page 1: http://localhost:5173/ "My App" (complete)
    page 1 element: h1 "Welcome"
    page 1 element: button#save.primary "Save"
    page 1 element: input#email type=email value="a@b.co"
    page 1 element: img alt="Logo" src=logo.png
    page 1 element: a.nav href=/about "About"
    page 1 text: Welcome                                       (the first lines of document.body.innerText)
    page 1 console log: Hello
    page 1 console warning: Deprecated thing
    page 1 console error: Uncaught TypeError: x is undefined (app.js:12)
    page 1 errors: none                                        (when there is no console error)
    page 2: https://example.com (not read)

Privacy and safety:
  - Only miyagi's own Chrome is ever read: a separate profile at ~/.miyagi/chrome-profile ($MIYAGI_DOT_DIR overrides
    ~/.miyagi). The learner's everyday Chrome (their logins, tabs, history) runs without a debugging port and is never
    touched. The port is Chrome's default loopback bind; the client only ever connects to 127.0.0.1.
  - Only `page` targets; chrome://, devtools://, chrome-extension:// pages are skipped entirely.
  - Only the learner's own pages are read: http(s) on localhost / 127.0.0.1 / [::1] / *.localhost, and file://.
    Any other page reads as its origin and "(not read)": no title, no DOM, no console. Password inputs never show
    their value. Text and the outline are capped.

Console messages: no background thread. Chrome's V8 inspector keeps the console messages and uncaught exceptions of
the current document, and when a DevTools client sends Runtime.enable it replays them (Log.enable replays the browser
log: failed loads and the like) before it answers. So each refresh opens a short session per page, enables, reads the
replay up to the answers, evaluates the page reader script and closes. That is stateless (nothing to reconnect as
pages come and go, nothing injected into the page), sees errors thrown before miyagi ever connected, and matches what
DevTools' own console shows: messages since the page last loaded.
"""
from __future__ import annotations

import http.client
import json
import logging
import os
import shutil
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

log = logging.getLogger(__name__)

STATE_FILE = "browser-state.txt"
EVERY_S = 1.0
TIMEOUT_S = 2.0
MAX_PAGES = 10
MAX_ELEMENTS = 400
MAX_DEPTH = 24
MAX_TEXT_CHARS = 4000
MAX_TEXT_LINES = 20
MAX_LINE = 200
MAX_CONSOLE = 50  # the last 50 console messages per page
DIR_ENV = "MIYAGI_DOT_DIR"
CHROME_ENV = "MIYAGI_CHROME"  # tests: a Chromium binary

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}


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


# ---------------------------------------------------------------- miyagi's own Chrome
def profile_dir() -> Path:
    base = os.environ.get(DIR_ENV) or str(Path.home() / ".miyagi")
    return Path(base) / "chrome-profile"


def chrome_paths() -> list[str]:
    """Chrome / Chromium binaries on this machine, the first one preferred."""
    out = []
    if os.environ.get(CHROME_ENV):
        out.append(os.environ[CHROME_ENV])
    if sys.platform == "darwin":
        for app in ("Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium"):
            out += [f"/Applications/{app}", str(Path.home() / "Applications" / app)]
    else:
        out += [p for n in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser") if (p := shutil.which(n))]
    return [p for p in dict.fromkeys(out) if os.path.isfile(p) and os.access(p, os.X_OK)]


def launch_argv(url: str, chrome: str | None = None) -> list[str] | None:
    """The command that opens `url` in miyagi's Chrome (a second launch with the same profile opens a tab in the
    running one). None when no Chrome is installed."""
    exe = chrome or next(iter(chrome_paths()), None)
    if not exe:
        return None
    prof = profile_dir()
    try:
        prof.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return [exe, f"--user-data-dir={prof}", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
            str(url)]


def _http_json(port: int, path: str, method: str = "GET") -> object | None:
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=TIMEOUT_S)  # http.client never uses a proxy
        c.request(method, path, headers={"Host": f"127.0.0.1:{port}"})
        r = c.getresponse()
        body = r.read(8 * 1024 * 1024)
        c.close()
        return json.loads(body) if r.status == 200 else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


def debug_port() -> int | None:
    """The DevTools port of miyagi's running Chrome: Chrome writes DevToolsActivePort into the profile when it starts
    with --remote-debugging-port=0. A stale file (Chrome quit or crashed) or a port something else now holds reads
    None: the port must answer /json/version as a browser."""
    try:
        first = (profile_dir() / "DevToolsActivePort").read_text(encoding="utf-8").splitlines()[0].strip()
        port = int(first)
    except (OSError, ValueError, IndexError):
        return None
    if not 0 < port < 65536:
        return None
    ver = _http_json(port, "/json/version")
    return port if isinstance(ver, dict) and ver.get("Browser") else None


# ---------------------------------------------------------------- which pages are read
_SKIP_SCHEMES = ("chrome:", "devtools:", "chrome-extension:", "chrome-untrusted:", "chrome-search:", "edge:")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def is_skipped(url: str) -> bool:
    return str(url or "").lower().startswith(_SKIP_SCHEMES)


def is_local(url: str) -> bool:
    """The learner's own page: their dev server on this machine, or a lesson file."""
    try:
        u = urlsplit(str(url or ""))
    except ValueError:
        return False
    if u.scheme == "file":
        return True
    host = (u.hostname or "").lower()
    return u.scheme in ("http", "https") and (host in _LOCAL_HOSTS or host.endswith(".localhost"))


def origin(url: str) -> str:
    try:
        u = urlsplit(str(url or ""))
    except ValueError:
        return "?"
    if u.scheme in ("http", "https", "ws", "wss") and u.netloc:
        return f"{u.scheme}://{u.netloc.rsplit('@', 1)[-1]}"
    if u.scheme == "about":
        return str(url).split("?", 1)[0].split("#", 1)[0]
    return f"{u.scheme}:" if u.scheme else "?"


# ---------------------------------------------------------------- one short DevTools session per page
# Runs in the page. Reads only; returns plain JSON. Password values never leave the page.
READER_JS = r"""(() => {
  const MAXE = %(maxe)d, MAXD = %(maxd)d, MAXT = %(maxt)d;
  const SKIP = new Set(["SCRIPT","STYLE","NOSCRIPT","TEMPLATE","META","LINK","HEAD","TITLE","BR","WBR"]);
  const clip = (s, n) => { s = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
  const base = (s) => { try { const p = new URL(s, location.href).pathname; return p.split("/").filter(Boolean).pop() || p; } catch (e) { return clip(s, 60); } };
  const own = (el) => { let t = ""; for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue + " "; return t; };
  const out = [];
  const walk = (el, d) => {
    if (out.length >= MAXE || d > MAXD || SKIP.has(el.tagName)) return;
    const tag = el.tagName.toLowerCase();
    let sel = tag;
    if (el.id) sel += "#" + el.id;
    if (typeof el.className === "string" && el.className.trim()) sel += "." + el.className.trim().split(/\s+/).slice(0, 4).join(".");
    const attrs = [];
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const type = (el.getAttribute("type") || (tag === "input" ? "text" : "")).toLowerCase();
      if (type) attrs.push("type=" + type);
      if (el.name) attrs.push("name=" + clip(el.name, 40));
      if (type === "checkbox" || type === "radio") attrs.push(el.checked ? "checked" : "unchecked");
      else if (type === "password") attrs.push(el.value ? "value=(hidden)" : 'value=""');
      else attrs.push('value="' + clip(el.value, 80) + '"');
      if (el.placeholder) attrs.push('placeholder="' + clip(el.placeholder, 60) + '"');
      if (el.disabled) attrs.push("disabled");
    } else if (tag === "img") {
      attrs.push('alt="' + clip(el.getAttribute("alt"), 80) + '"');
      if (el.getAttribute("src")) attrs.push("src=" + base(el.getAttribute("src")));
    } else if (tag === "a" && el.getAttribute("href")) {
      attrs.push("href=" + clip(el.getAttribute("href"), 100));
    } else if (tag === "button" && el.disabled) {
      attrs.push("disabled");
    }
    const kids = el.children.length;
    let text = "";
    if (tag !== "select" && tag !== "textarea") text = kids ? own(el) : (el.innerText != null ? el.innerText : el.textContent);
    text = clip(text, 80);
    const plain = (tag === "div" || tag === "span") && !el.id && !text && !attrs.length;
    if (!plain && tag !== "body" && tag !== "html") out.push(sel + (attrs.length ? " " + attrs.join(" ") : "") + (text ? ' "' + text + '"' : ""));
    if (tag === "svg") return;
    for (const c of el.children) walk(c, d + 1);
  };
  if (document.body) walk(document.body, 0);
  const text = document.body ? String(document.body.innerText || "") : "";
  return {url: location.href, title: document.title, readyState: document.readyState,
          text: text.slice(0, MAXT), outline: out, more: out.length >= MAXE};
})()""" % {"maxe": MAX_ELEMENTS, "maxd": MAX_DEPTH, "maxt": MAX_TEXT_CHARS}


def _arg_text(a: dict) -> str:
    if not isinstance(a, dict):
        return ""
    if "value" in a:
        v = a["value"]
        return v if isinstance(v, str) else json.dumps(v)
    return str(a.get("description") or a.get("unserializableValue") or a.get("type") or "")


def _where(url: str, line) -> str:
    name = (str(url or "").split("?", 1)[0].rstrip("/").rsplit("/", 1)[-1]) if url else ""
    if not name:
        return ""
    return f" ({name}:{int(line) + 1})" if isinstance(line, int) else f" ({name})"


def console_entry(msg: dict) -> tuple[str, str] | None:
    """A CDP event -> (kind, text): kind is "error", "warning" or "log". None for anything else."""
    method, p = msg.get("method"), msg.get("params") or {}
    if method == "Runtime.exceptionThrown":
        d = p.get("exceptionDetails") or {}
        exc = d.get("exception") or {}
        desc = str(exc.get("description") or exc.get("value") or "").split("\n", 1)[0].strip()
        head = str(d.get("text") or "Uncaught").strip()
        text = f"{head} {desc}".strip() if desc and desc not in head else head
        frames = (d.get("stackTrace") or {}).get("callFrames") or []
        url, line = d.get("url"), d.get("lineNumber")
        if not url and frames:
            url, line = frames[0].get("url"), frames[0].get("lineNumber")
        return "error", text + _where(url, line)
    if method == "Runtime.consoleAPICalled":
        kind = {"error": "error", "assert": "error", "warning": "warning", "log": "log", "info": "log"}.get(p.get("type"))
        if not kind:
            return None
        text = " ".join(t for t in (_arg_text(a) for a in p.get("args") or []) if t)
        if p.get("type") == "assert":
            text = "Assertion failed: " + text
        frames = (p.get("stackTrace") or {}).get("callFrames") or []
        where = _where(frames[0].get("url"), frames[0].get("lineNumber")) if kind != "log" and frames else ""
        return kind, text + where
    if method == "Log.entryAdded":
        e = p.get("entry") or {}
        if e.get("level") != "error" or str(e.get("url") or "").split("?", 1)[0].endswith("/favicon.ico"):
            return None  # the browser's own favicon request is not the learner's error
        return "error", str(e.get("text") or "") + _where(e.get("url"), e.get("lineNumber"))
    return None


def _connect(ws_url: str):
    from websockets.sync.client import connect

    return connect(ws_url, open_timeout=TIMEOUT_S, close_timeout=0.5, proxy=None, max_size=16 * 1024 * 1024,
                   compression=None, ping_interval=None)


def read_page(port: int, target_id: str, connect=_connect) -> dict | None:
    """One page through a short DevTools session: the reader script's result plus the replayed console."""
    ws_url = f"ws://127.0.0.1:{int(port)}/devtools/page/{target_id}"  # never the URL a target list hands back
    deadline = time.monotonic() + TIMEOUT_S * 2
    console: list[tuple[str, str]] = []
    result = None
    try:
        with connect(ws_url) as ws:
            calls = [("Runtime.enable", {}), ("Log.enable", {}),
                     ("Runtime.evaluate", {"expression": READER_JS, "returnByValue": True, "silent": True})]
            for i, (m, params) in enumerate(calls, 1):
                ws.send(json.dumps({"id": i, "method": m, "params": params}))
            waiting = {1, 2, 3}
            while waiting:
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                msg = json.loads(ws.recv(timeout=left))
                if msg.get("id") in waiting:
                    waiting.discard(msg["id"])
                    if msg["id"] == 3:
                        result = ((msg.get("result") or {}).get("result") or {}).get("value")
                elif (e := console_entry(msg)) is not None:
                    console.append(e)
    except Exception as e:  # noqa: BLE001  a page that closed or hangs reads as unreadable, never as an engine error
        log.debug("browser page read failed: %s", e)
        if result is None:
            return None
    if not isinstance(result, dict):
        return None
    result["console"] = console[-MAX_CONSOLE:]
    return result


def targets(port: int) -> list[dict]:
    got = _http_json(port, "/json/list")
    return [t for t in got if isinstance(t, dict)] if isinstance(got, list) else []


def snapshot(port: int | None = None, reader=read_page) -> dict | None:
    """What miyagi's Chrome shows now (see the module doc), or None when it isn't running."""
    port = port if port is not None else debug_port()
    if port is None:
        return None
    pages = []
    for t in targets(port):
        url = str(t.get("url") or "")
        if t.get("type") != "page" or is_skipped(url):
            continue
        if len(pages) >= MAX_PAGES:
            break
        page = {"url": url, "read": False}
        if is_local(url) and t.get("id"):
            got = reader(port, str(t["id"]))
            if isinstance(got, dict) and is_local(str(got.get("url") or url)):  # it may have navigated away since
                page = {**got, "read": True}
            elif got is None:
                page["error"] = "could not read"
        pages.append(page)
    return {"port": port, "pages": pages}


# ---------------------------------------------------------------- the text a check reads
def _one(s, n: int = MAX_LINE) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n] + "…"


def state_text(snap: dict | None) -> str:
    if snap is None:
        return "browser: not open (miyagi reads only its own Chrome profile)\n"
    lines = [f"browser: miyagi's Chrome (port {snap.get('port')})"]
    pages = snap.get("pages") or []
    if not pages:
        lines.append("pages: none")
    for n, p in enumerate(pages, 1):
        if not p.get("read"):
            why = "could not read" if p.get("error") else "not read"
            shown = p.get("url") if p.get("error") else origin(p.get("url"))
            lines.append(f"page {n}: {shown} ({why})")
            continue
        lines.append(f'page {n}: {p.get("url")} "{_one(p.get("title"), 120)}" ({p.get("readyState") or "?"})')
        for el in (p.get("outline") or [])[:MAX_ELEMENTS]:
            lines.append(f"page {n} element: {_one(el)}")
        if p.get("more"):
            lines.append(f"page {n} element: … (first {MAX_ELEMENTS} only)")
        text = [t for t in (_one(x) for x in str(p.get("text") or "").splitlines()) if t]
        lines += [f"page {n} text: {t}" for t in text[:MAX_TEXT_LINES]]
        errors = 0
        for kind, msg in (p.get("console") or [])[-MAX_CONSOLE:]:
            errors += kind == "error"
            lines.append(f"page {n} console {kind}: {_one(msg, 300)}")
        if not errors:
            lines.append(f"page {n} errors: none")
    return "\n".join(lines) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike) -> bool:
    """Bring <lesson>/browser-state.txt up to date (at most once a second per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        text = state_text(snapshot())
        p = Path(key)
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception:  # noqa: BLE001  a check reads whatever is on disk
        log.exception("browser state refresh failed")
        return False


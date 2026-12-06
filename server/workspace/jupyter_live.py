"""Jupyter in the browser (JupyterLab / Notebook 7 / classic Notebook): the notebook the learner has open and its
kernel's state, from the Jupyter server running on this Mac (Dec 6, integrations, docs/INTEGRATIONS.md #3).

Before this, a browser notebook was read only when it was saved inside the lesson folder. Now:

    servers()                  running servers on localhost: the runtime files Jupyter writes (jpserver-*.json /
                               nbserver-*.json in `jupyter --runtime-dir`), else `jupyter server list --json`.
                               Anything not on localhost / 127.0.0.1 / ::1 is ignored.
    open_notebooks(server)     the notebooks with a kernel session (GET /api/sessions): path and kernel state. Only
                               notebooks the learner opened; nothing else on the server is listed or read.
    live_notebook(workdir, names)
                               the step's notebook as a server.checks.notebook.Notebook, read through the contents
                               API (GET /api/contents/<path>?content=1): the open notebook named like the step's
                               file, else the one open inside the lesson folder (newest activity), else None. One
                               notebook, the lesson's, never another. Notebook.live = True, kernel_state = "idle" /
                               "busy" / "starting" / "dead".
    notebook_file(workdir, names)
                               the same notebook's file on disk (root_dir + path), for a file_contains check whose
                               .ipynb is not in the lesson folder (the learner made Untitled.ipynb in ~/).

What it reads is as of the notebook's last save (JupyterLab autosaves every 2 minutes and on Ctrl+S); the kernel
state is now. Requests go to 127.0.0.1 only, with the server's own token, no proxy, no redirects.

Off unless enable() (the engine turns it on at start): the evaluator stays pure in tests and evals. It never raises;
every failure is "no live notebook" and the checks read the lesson folder as before. Answers are cached briefly
(servers 10 s, sessions and contents 1 s), so a check on every screen frame does not hammer the server.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlparse

from server.checks.notebook import Notebook, parse_notebook

from server.config import safe_env

log = logging.getLogger(__name__)

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})
SERVERS_EVERY_S = 10.0
API_EVERY_S = 1.0
TIMEOUT_S = 1.5
MAX_NOTEBOOK_BYTES = 20 * 1024 * 1024

_on = False
_lock = threading.Lock()
_cache: dict[str, tuple[float, object]] = {}


def enable(on: bool = True) -> None:
    global _on
    _on = bool(on)


def enabled() -> bool:
    return _on


def reset() -> None:
    """Tests."""
    global _on
    _on = False
    with _lock:
        _cache.clear()


def _cached(key: str, every: float, fn):
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < every:
            return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now, val)
    return val


# ---------------------------------------------------------------- finding servers
def runtime_dirs() -> list[Path]:
    """Where Jupyter writes its runtime files: $JUPYTER_RUNTIME_DIR, else the per-platform default."""
    if env := os.environ.get("JUPYTER_RUNTIME_DIR"):
        return [Path(env)]
    home = Path.home()
    out = [home / "Library" / "Jupyter" / "runtime"] if sys.platform == "darwin" else []
    data = os.environ.get("JUPYTER_DATA_DIR") or os.environ.get("XDG_DATA_HOME")
    out.append(Path(data) / ("runtime" if os.environ.get("JUPYTER_DATA_DIR") else "jupyter/runtime") if data
               else home / ".local" / "share" / "jupyter" / "runtime")
    return out


def _pid_alive(pid: object) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return True  # no pid given: let the request decide
    try:
        os.kill(pid, 0)
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def normalize(info: object) -> dict | None:
    """One server's info ({url, token, root_dir | notebook_dir, pid, ...}) as {base, token, root}, or None when it is
    not a local server miyagi may talk to."""
    if not isinstance(info, dict) or not isinstance(info.get("url"), str):
        return None
    u = urlparse(info["url"])
    if u.scheme not in ("http", "https") or (u.hostname or "") not in LOCAL_HOSTS or u.username or u.password:
        return None
    if not _pid_alive(info.get("pid")):
        return None
    port = u.port or (443 if u.scheme == "https" else 80)
    host = "[::1]" if u.hostname in ("::1", "[::1]") else "127.0.0.1"
    path = u.path if u.path.endswith("/") else u.path + "/"
    root = info.get("root_dir") or info.get("notebook_dir") or ""
    return {"base": f"{u.scheme}://{host}:{port}{path}", "token": str(info.get("token") or ""),
            "root": str(Path(str(root)).expanduser()) if root else ""}


def _from_runtime_files() -> list[dict]:
    out = []
    for d in runtime_dirs():
        try:
            files = sorted(d.glob("jpserver-*.json")) + sorted(d.glob("nbserver-*.json"))
        except OSError:
            continue
        for f in files:
            try:
                info = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if (s := normalize(info)) is not None:
                out.append(s)
    return out


def _from_command(runner=subprocess.run) -> list[dict]:
    exe = shutil.which("jupyter")
    if not exe:
        return []
    out = []
    for sub in (["server", "list", "--json"], ["notebook", "list", "--json"]):
        try:
            res = runner([exe, *sub], capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL, env=safe_env())
        except (OSError, subprocess.SubprocessError):
            continue
        for line in (res.stdout or "").splitlines():
            try:
                s = normalize(json.loads(line))
            except ValueError:
                continue
            if s is not None:
                out.append(s)
        if out:
            break
    return out


def servers(runner=subprocess.run) -> list[dict]:
    """Running local Jupyter servers, each {base, token, root}, de-duplicated by base URL."""
    def find() -> list[dict]:
        found = _from_runtime_files() or _from_command(runner)
        seen, out = set(), []
        for s in found:
            if s["base"] not in seen:
                seen.add(s["base"])
                out.append(s)
        return out

    return _cached("servers", SERVERS_EVERY_S, find)


# ---------------------------------------------------------------- the REST API
def _get(server: dict, path: str) -> object | None:
    """GET <base><path> with the server's token on localhost; the JSON, or None."""
    import httpx

    headers = {"Authorization": f"token {server['token']}"} if server.get("token") else {}
    try:
        with httpx.Client(trust_env=False, follow_redirects=False, timeout=TIMEOUT_S) as c:
            r = c.get(server["base"] + path, headers=headers)
        if r.status_code != 200 or len(r.content) > MAX_NOTEBOOK_BYTES:
            return None
        return r.json()
    except Exception:  # noqa: BLE001  (connection refused, a timeout, bad JSON: no live notebook)
        return None


def open_notebooks(server: dict) -> list[dict]:
    """The notebooks with a kernel session: [{path, abs, kernel_state, kernel_name, activity}], newest activity
    first. abs is the file on disk when the server says where its root is."""
    def ask() -> list[dict]:
        data = _get(server, "api/sessions")
        out = []
        for s in data if isinstance(data, list) else []:
            if not isinstance(s, dict):
                continue
            path = s.get("path") or (s.get("notebook") or {}).get("path")
            if not isinstance(path, str) or not path.endswith(".ipynb") or s.get("type", "notebook") != "notebook":
                continue
            k = s.get("kernel") if isinstance(s.get("kernel"), dict) else {}
            root = server.get("root") or ""
            out.append({"path": path, "abs": os.path.normpath(os.path.join(root, path)) if root else "",
                        "kernel_state": str(k.get("execution_state") or ""), "kernel_name": str(k.get("name") or ""),
                        "activity": str(k.get("last_activity") or "")})
        return sorted(out, key=lambda n: n["activity"], reverse=True)

    return _cached(f"sessions {server['base']}", API_EVERY_S, ask)


def _inside(path: str, folder: str) -> bool:
    if not path or not folder:
        return False
    p, f = os.path.realpath(path), os.path.realpath(folder)
    return p == f or p.startswith(f + os.sep)


def _pick(workdir: str | os.PathLike | None, names) -> tuple[dict, dict] | None:
    """(server, open notebook) for the lesson: named like the step's .ipynb (in the lesson folder first), else open
    inside the lesson folder, else None."""
    wd = str(workdir or "")
    wanted = {os.path.basename(str(n)).lower() for n in names or () if str(n).lower().endswith(".ipynb")}
    best: tuple[int, dict, dict] | None = None
    for srv in servers():
        for nb in open_notebooks(srv):
            here = _inside(nb["abs"], wd)
            named = os.path.basename(nb["path"]).lower() in wanted
            rank = 3 if (named and here) else 2 if named else 1 if here else 0
            if rank and (best is None or rank > best[0]):
                best = (rank, srv, nb)
    return (best[1], best[2]) if best else None


def live_notebook(workdir, names=()) -> Notebook | None:
    """The lesson's open notebook through the server, with its kernel's state now; None when off or none is open."""
    if not _on:
        return None
    try:
        hit = _pick(workdir, names)
        if hit is None:
            return None
        srv, nb = hit
        model = _cached(f"contents {srv['base']} {nb['path']}", API_EVERY_S,
                        lambda: _get(srv, "api/contents/" + quote(nb["path"]) + "?content=1&type=notebook"))
        content = model.get("content") if isinstance(model, dict) else None
        parsed = parse_notebook(content, nb["abs"] or nb["path"])
        if parsed is None:
            return None
        parsed.live, parsed.kernel_state = True, nb["kernel_state"]
        return parsed
    except Exception:  # noqa: BLE001
        log.exception("jupyter live read failed")
        return None


def notebook_file(workdir, names=()) -> str | None:
    """The open notebook's file on disk (an .ipynb), for a check whose notebook is not in the lesson folder."""
    if not _on:
        return None
    try:
        hit = _pick(workdir, names)
    except Exception:  # noqa: BLE001
        return None
    if hit is None or not hit[1]["abs"].endswith(".ipynb") or not os.path.isfile(hit[1]["abs"]):
        return None
    return hit[1]["abs"]

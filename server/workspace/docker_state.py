"""Docker: the containers, images, compose projects, volumes and networks on this Mac, exactly, from the Docker Engine
(Dec 6, integrations, docs/INTEGRATIONS.md #5). No plugin: Docker Desktop's own socket answers.

    snapshot()        {engine, containers, images, volumes, networks} from the Engine API on the local socket
                      (~/.docker/run/docker.sock, /var/run/docker.sock, $DOCKER_HOST unix://...), else from the docker
                      CLI (`docker ps -a --format json` ...). None: Docker is not running (or not installed).
    state_text(snap)  the snapshot as the lines a check reads (below)
    refresh(path)     write state_text to <lesson>/docker-state.txt, at most once a second (the evaluator calls it
                      before a check reads that file, like a Blender scene dump; off unless enable())

The text, one fact per line:

    docker: running (engine 27.3.1)
    container web: running, image nginx:latest, Up 3 minutes, ports 8080->80/tcp
    container job: exited (1), image alpine:3.20, Exited (1) 2 minutes ago
    compose shop: service web (container shop-web-1, running), service db (container shop-db-1, running)
    image nginx:latest
    volume pgdata
    network shop_default (bridge)

What is read, and only this: names, image tags, state, exit code, status words, published ports and the compose
project / service labels. Never a container's environment, mounts, command line, logs or files, never an image's
layers. Docker not running reads "docker: not running" (a check on a container then fails with that, which is what
the learner needs to hear). Local only: a unix socket on this Mac, or the docker CLI, which talks to that socket.
"""
from __future__ import annotations

import http.client
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path

from server.config import safe_env

log = logging.getLogger(__name__)

STATE_FILE = "docker-state.txt"
EVERY_S = 1.0
TIMEOUT_S = 2.0
MAX_ITEMS = 200  # a machine with thousands of dangling images: the newest 200 of each kind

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


# ---------------------------------------------------------------- the Engine API on a unix socket
def sockets() -> list[str]:
    out = []
    host = os.environ.get("DOCKER_HOST") or ""
    if host.startswith("unix://"):
        out.append(host[len("unix://"):])
    elif host:
        return []  # a remote / tcp Docker host: never read (local only); the CLI path is skipped too
    out += [str(Path.home() / ".docker" / "run" / "docker.sock"), "/var/run/docker.sock",
            str(Path.home() / ".colima" / "default" / "docker.sock"), str(Path.home() / ".orbstack" / "run" / "docker.sock")]
    return [p for p in dict.fromkeys(out) if os.path.exists(p)]


class _UnixConn(http.client.HTTPConnection):
    def __init__(self, path: str, timeout: float):
        super().__init__("localhost", timeout=timeout)
        self._path = path

    def connect(self) -> None:
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(self.timeout)
        s.connect(self._path)
        self.sock = s


def _api(sock: str, path: str) -> object | None:
    try:
        c = _UnixConn(sock, TIMEOUT_S)
        c.request("GET", path, headers={"Host": "docker"})
        r = c.getresponse()
        body = r.read(16 * 1024 * 1024)
        c.close()
        return json.loads(body) if r.status == 200 else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


def _from_socket(sock: str) -> dict | None:
    ver = _api(sock, "/version")
    if not isinstance(ver, dict):
        return None
    cons = _api(sock, "/containers/json?all=1") or []
    imgs = _api(sock, "/images/json") or []
    vols = (_api(sock, "/volumes") or {}).get("Volumes") or []
    nets = _api(sock, "/networks") or []
    return {
        "engine": str(ver.get("Version") or ""),
        "containers": [{
            "name": (c.get("Names") or ["?"])[0].lstrip("/"), "image": str(c.get("Image") or ""),
            "state": str(c.get("State") or ""), "status": str(c.get("Status") or ""),
            "ports": sorted({f"{p['PublicPort']}->{p['PrivatePort']}/{p.get('Type', 'tcp')}" for p in c.get("Ports") or []
                             if isinstance(p, dict) and p.get("PublicPort")}),
            "project": str((c.get("Labels") or {}).get("com.docker.compose.project") or ""),
            "service": str((c.get("Labels") or {}).get("com.docker.compose.service") or ""),
            "created": c.get("Created") or 0,
        } for c in cons if isinstance(c, dict)],
        "images": [t for i in sorted((i for i in imgs if isinstance(i, dict)), key=lambda i: -(i.get("Created") or 0))
                   for t in (i.get("RepoTags") or []) if t and t != "<none>:<none>"],
        "volumes": [str(v.get("Name")) for v in vols if isinstance(v, dict) and v.get("Name")],
        "networks": [(str(n.get("Name")), str(n.get("Driver") or "")) for n in nets if isinstance(n, dict) and n.get("Name")],
    }


# ---------------------------------------------------------------- the docker CLI
_PORT = re.compile(r"(?:[\d.]+|\[?::\]?):(\d+)->(\d+)/(\w+)")


def _cli_lines(runner, *args: str) -> list[dict] | None:
    exe = shutil.which("docker")
    if not exe:
        return None
    try:
        res = runner([exe, *args, "--format", "{{json .}}"], capture_output=True, text=True, timeout=5,
                     stdin=subprocess.DEVNULL, env=safe_env())
    except (OSError, subprocess.SubprocessError):
        return None
    if getattr(res, "returncode", 1) != 0:
        return None
    out = []
    for ln in (res.stdout or "").splitlines():
        try:
            d = json.loads(ln)
        except ValueError:
            continue
        if isinstance(d, dict):
            out.append(d)
    return out


def _labels(s: str) -> dict[str, str]:
    return dict(kv.split("=", 1) for kv in (s or "").split(",") if "=" in kv)


def _from_cli(runner=subprocess.run) -> dict | None:
    if os.environ.get("DOCKER_HOST", "").startswith(("tcp://", "ssh://")):
        return None
    cons = _cli_lines(runner, "ps", "-a", "--no-trunc")
    if cons is None:
        return None
    imgs = _cli_lines(runner, "images") or []
    vols = _cli_lines(runner, "volume", "ls") or []
    nets = _cli_lines(runner, "network", "ls") or []
    return {
        "engine": "",
        "containers": [{
            "name": str(c.get("Names") or "?").split(",")[0], "image": str(c.get("Image") or ""),
            "state": str(c.get("State") or ""), "status": str(c.get("Status") or ""),
            "ports": sorted({f"{a}->{b}/{t}" for a, b, t in _PORT.findall(str(c.get("Ports") or ""))}),
            "project": _labels(str(c.get("Labels") or "")).get("com.docker.compose.project", ""),
            "service": _labels(str(c.get("Labels") or "")).get("com.docker.compose.service", ""),
            "created": 0,
        } for c in cons],
        "images": [f"{i.get('Repository')}:{i.get('Tag')}" for i in imgs
                   if i.get("Repository") and i.get("Repository") != "<none>" and i.get("Tag") != "<none>"],
        "volumes": [str(v.get("Name")) for v in vols if v.get("Name")],
        "networks": [(str(n.get("Name")), str(n.get("Driver") or "")) for n in nets if n.get("Name")],
    }


def snapshot(runner=subprocess.run) -> dict | None:
    """What Docker has now (see the module doc), or None when Docker isn't running here."""
    for sock in sockets():
        if (snap := _from_socket(sock)) is not None:
            return snap
    return _from_cli(runner)


# ---------------------------------------------------------------- the text a check reads
_EXIT = re.compile(r"^Exited \((-?\d+)\)")


def state_text(snap: dict | None) -> str:
    if snap is None:
        return "docker: not running\n"
    lines = [f"docker: running (engine {snap['engine']})" if snap.get("engine") else "docker: running"]
    cons = sorted(snap.get("containers") or [], key=lambda c: -(c.get("created") or 0))[:MAX_ITEMS]
    for c in cons:
        state = c.get("state") or "?"
        if m := _EXIT.match(c.get("status") or ""):
            state = f"{state} ({m.group(1)})"
        bits = [state, f"image {c.get('image')}", c.get("status") or ""]
        if c.get("ports"):
            bits.append("ports " + " ".join(c["ports"]))
        lines.append(f"container {c.get('name')}: " + ", ".join(b for b in bits if b))
    projects: dict[str, list[str]] = {}
    for c in cons:
        if c.get("project"):
            projects.setdefault(c["project"], []).append(
                f"service {c.get('service') or '?'} (container {c.get('name')}, {c.get('state') or '?'})")
    lines += [f"compose {p}: " + ", ".join(sorted(s)) for p, s in sorted(projects.items())]
    lines += [f"image {t}" for t in (snap.get("images") or [])[:MAX_ITEMS]]
    lines += [f"volume {v}" for v in (snap.get("volumes") or [])[:MAX_ITEMS]]
    lines += [f"network {n} ({d})" if d else f"network {n}" for n, d in (snap.get("networks") or [])[:MAX_ITEMS]]
    return "\n".join(lines) + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike, runner=subprocess.run) -> bool:
    """Bring <lesson>/docker-state.txt up to date (at most once a second per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        text = state_text(snapshot(runner))
        p = Path(key)
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception:  # noqa: BLE001  a check reads whatever is on disk
        log.exception("docker state refresh failed")
        return False

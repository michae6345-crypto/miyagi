"""server.workspace.docker_state: Docker's containers, images, compose projects, volumes and networks as the checks
read them. Unit tests use the Engine API's and the CLI's own answer shapes; the live test (skipped without a running
Docker that can run alpine) starts real containers and a compose project."""
from __future__ import annotations

import json
import shutil
import subprocess
import uuid

import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.workspace import docker_state as ds


@pytest.fixture(autouse=True)
def _clean():
    ds.reset()
    yield
    ds.reset()


SNAP = {
    "engine": "27.3.1",
    "containers": [
        {"name": "web", "image": "nginx:latest", "state": "running", "status": "Up 3 minutes", "ports": ["8080->80/tcp"],
         "project": "", "service": "", "created": 20},
        {"name": "job", "image": "alpine:3.20", "state": "exited", "status": "Exited (1) 2 minutes ago", "ports": [],
         "project": "", "service": "", "created": 10},
        {"name": "shop-db-1", "image": "postgres:16", "state": "running", "status": "Up 1 minute", "ports": [],
         "project": "shop", "service": "db", "created": 5},
    ],
    "images": ["nginx:latest", "alpine:3.20"],
    "volumes": ["pgdata"],
    "networks": [("shop_default", "bridge")],
}


def test_state_text():
    t = ds.state_text(SNAP).splitlines()
    assert t[0] == "docker: running (engine 27.3.1)"
    assert "container web: running, image nginx:latest, Up 3 minutes, ports 8080->80/tcp" in t
    assert "container job: exited (1), image alpine:3.20, Exited (1) 2 minutes ago" in t
    assert "compose shop: service db (container shop-db-1, running)" in t
    assert {"image nginx:latest", "volume pgdata", "network shop_default (bridge)"} <= set(t)
    assert ds.state_text(None) == "docker: not running\n"


def test_cli_fallback_shapes(monkeypatch):
    monkeypatch.setattr(ds, "sockets", lambda: [])
    monkeypatch.setattr(ds.shutil, "which", lambda n: "/usr/local/bin/docker")
    answers = {
        "ps": [{"Names": "web", "Image": "nginx:latest", "State": "running", "Status": "Up 2 seconds",
                "Ports": "0.0.0.0:8080->80/tcp, :::8080->80/tcp", "Labels": "com.docker.compose.project=shop,"
                "com.docker.compose.service=web"}],
        "images": [{"Repository": "nginx", "Tag": "latest"}, {"Repository": "<none>", "Tag": "<none>"}],
        "volume": [{"Name": "pgdata"}], "network": [{"Name": "bridge", "Driver": "bridge"}],
    }

    class R:
        def __init__(self, rows):
            self.returncode, self.stdout = 0, "\n".join(json.dumps(r) for r in rows)

    snap = ds.snapshot(runner=lambda argv, **k: R(answers[argv[1]]))
    t = ds.state_text(snap)
    assert "container web: running, image nginx:latest, Up 2 seconds, ports 8080->80/tcp" in t
    assert "compose shop: service web (container web, running)" in t and "image nginx:latest" in t
    assert "<none>" not in t


def test_remote_docker_host_is_never_read(monkeypatch):
    monkeypatch.setenv("DOCKER_HOST", "tcp://10.0.0.9:2375")
    assert ds.sockets() == [] and ds._from_cli(runner=lambda *a, **k: 1 / 0) is None


def test_checks_read_a_fresh_state_file(tmp_path, monkeypatch):
    monkeypatch.setattr(ds, "snapshot", lambda runner=None: SNAP)
    step = {"id": "s2", "checks": [
        {"id": "c1", "type": "file_contains", "file": "docker-state.txt", "pattern": r"^container web: running\b.*8080->80"},
        {"id": "c2", "type": "file_contains", "file": "docker-state.txt", "pattern": r"^container job: exited \(0\)"},
    ]}
    ctx = RunContext(workdir=str(tmp_path))
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "fail", "c2": "fail"}  # off: nothing written, nothing read
    ds.enable()
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, ctx)}
    assert got == {"c1": "pass", "c2": "fail"}  # the job exited 1, not 0
    assert (tmp_path / "docker-state.txt").read_text() == ds.state_text(SNAP)


def _docker_ok() -> bool:
    if not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "image", "inspect", "alpine:3.20"], capture_output=True, timeout=10).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


@pytest.mark.skipif(not _docker_ok(), reason="no running Docker with alpine:3.20")
def test_real_docker(tmp_path):
    tag = uuid.uuid4().hex[:8]
    up, bad, proj = f"miyagi-up-{tag}", f"miyagi-bad-{tag}", f"miyagi{tag}"
    (tmp_path / "compose.yaml").write_text("services:\n  app:\n    image: alpine:3.20\n    command: sleep 300\n")
    try:
        subprocess.run(["docker", "run", "-d", "--name", up, "-p", "18080:80", "alpine:3.20", "sleep", "300"],
                       check=True, capture_output=True, timeout=60)
        subprocess.run(["docker", "run", "--name", bad, "alpine:3.20", "sh", "-c", "exit 3"], capture_output=True, timeout=60)
        subprocess.run(["docker", "compose", "-p", proj, "-f", str(tmp_path / "compose.yaml"), "up", "-d"],
                       check=True, capture_output=True, timeout=120)
        t = ds.state_text(ds.snapshot())
        assert t.startswith("docker: running (engine ")
        assert any(ln.startswith(f"container {up}: running, image alpine:3.20, Up") and "18080->80/tcp" in ln
                   for ln in t.splitlines()), t
        assert f"container {bad}: exited (3), image alpine:3.20, Exited (3)" in t
        assert f"compose {proj}: service app (container {proj}-app-1, running)" in t
        assert "image alpine:3.20" in t and f"network {proj}_default (bridge)" in t
        ds.enable()
        step = {"id": "s1", "checks": [{"id": "c1", "type": "file_contains", "file": "docker-state.txt",
                                        "pattern": rf"^compose {proj}: service app \(.*running\)"}]}
        assert evaluate_step(step, RunContext(workdir=str(tmp_path)))[0]["status"] == "pass"
        cli = ds.state_text(ds._from_cli())  # the CLI fallback reads the same facts
        assert f"container {bad}: exited (3)" in cli and f"compose {proj}: service app" in cli
    finally:
        subprocess.run(["docker", "compose", "-p", proj, "-f", str(tmp_path / "compose.yaml"), "down"], capture_output=True, timeout=120)
        subprocess.run(["docker", "rm", "-f", up, bad], capture_output=True, timeout=60)

"""server.workspace.jupyter_live: a notebook open in a browser Jupyter, read through the local Jupyter server.

The unit tests fake the server's answers. The live test (skipped without jupyter_server + ipykernel) starts a real
Jupyter Server on localhost, opens a notebook session like JupyterLab does, runs a cell in its kernel, saves the
outputs through the contents API, and checks the evaluator grades it, the notebook saved outside the lesson folder."""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time

import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.workspace import jupyter_live as jl


@pytest.fixture(autouse=True)
def _clean():
    jl.reset()
    yield
    jl.reset()


def test_only_local_servers_are_used():
    ok = jl.normalize({"url": "http://localhost:8888/", "token": "abc", "root_dir": "/r", "pid": os.getpid()})
    assert ok == {"base": "http://127.0.0.1:8888/", "token": "abc", "root": "/r"}
    assert jl.normalize({"url": "http://127.0.0.1:9000/lab-base", "token": ""})["base"] == "http://127.0.0.1:9000/lab-base/"
    assert jl.normalize({"url": "http://example.com:8888/", "token": "t"}) is None  # never off this machine
    assert jl.normalize({"url": "http://10.0.0.5:8888/", "token": "t"}) is None
    assert jl.normalize({"url": "http://u:p@localhost:8888/"}) is None
    assert jl.normalize({"url": "file:///etc/passwd"}) is None
    gone = subprocess.Popen(["true"])
    gone.wait()
    assert jl.normalize({"url": "http://localhost:8888/", "pid": gone.pid}) is None  # a stale runtime file


def test_runtime_files_and_command(tmp_path, monkeypatch):
    monkeypatch.setenv("JUPYTER_RUNTIME_DIR", str(tmp_path))
    (tmp_path / "jpserver-1.json").write_text(json.dumps({"url": "http://localhost:8890/", "token": "a", "root_dir": "/x"}))
    (tmp_path / "jpserver-2.json").write_text(json.dumps({"url": "http://evil.example:8890/", "token": "b"}))
    assert [s["base"] for s in jl.servers()] == ["http://127.0.0.1:8890/"]
    jl.reset()
    (tmp_path / "jpserver-1.json").unlink()
    monkeypatch.setattr(jl.shutil, "which", lambda n: "/usr/bin/jupyter")

    class R:
        stdout = json.dumps({"url": "http://127.0.0.1:8891/", "token": "c", "root_dir": "/y"}) + "\n"

    assert jl.servers(runner=lambda *a, **k: R())[0]["root"] == "/y"


def _fake(monkeypatch, sessions, content, root):
    monkeypatch.setattr(jl, "servers", lambda *a, **k: [{"base": "http://127.0.0.1:1/", "token": "t", "root": root}])
    seen = []

    def get(server, path):
        seen.append(path)
        return sessions if path == "api/sessions" else {"content": content}

    monkeypatch.setattr(jl, "_get", get)
    return seen


NB = {"cells": [{"cell_type": "code", "source": "print('hi')", "execution_count": 1,
                 "outputs": [{"output_type": "stream", "name": "stdout", "text": "hi\n"}]}],
      "metadata": {"kernelspec": {"display_name": "Python 3"}}, "nbformat": 4, "nbformat_minor": 5}


def test_reads_only_the_lessons_open_notebook(tmp_path, monkeypatch):
    lesson = tmp_path / "lesson"
    lesson.mkdir()
    sessions = [
        {"path": "taxes/2025.ipynb", "type": "notebook", "kernel": {"execution_state": "idle", "last_activity": "2026-12-06T10:00"}},
        {"path": "lesson/mnist.ipynb", "type": "notebook", "kernel": {"execution_state": "busy", "last_activity": "2026-12-06T09:00"}},
    ]
    seen = _fake(monkeypatch, sessions, NB, str(tmp_path))
    assert jl.live_notebook(lesson, ["mnist.ipynb"]) is None  # off unless the engine enabled it
    jl.enable()
    nb = jl.live_notebook(lesson, ["mnist.ipynb"])
    assert nb is not None and nb.live and nb.kernel_state == "busy" and nb.outputs == ["hi\n"]
    assert seen == ["api/sessions", "api/contents/lesson/mnist.ipynb?content=1&type=notebook"]  # never 2025.ipynb
    jl.reset()
    jl.enable()
    _fake(monkeypatch, sessions[:1], NB, str(tmp_path))
    assert jl.live_notebook(lesson, ["mnist.ipynb"]) is None  # another notebook open elsewhere: not the lesson's


def test_named_notebook_outside_the_lesson_folder(tmp_path, monkeypatch):
    lesson = tmp_path / "lesson"
    lesson.mkdir()
    (tmp_path / "mnist.ipynb").write_text(json.dumps(NB))
    _fake(monkeypatch, [{"path": "mnist.ipynb", "kernel": {"execution_state": "idle"}}], NB, str(tmp_path))
    jl.enable()
    assert jl.notebook_file(lesson, ["mnist.ipynb"]) == str(tmp_path / "mnist.ipynb")
    step = {"id": "s1", "code": "print('hi')",
            "checks": [{"id": "c1", "type": "file_contains", "file": "mnist.ipynb", "pattern": "print\\('hi'\\)"}]}
    assert evaluate_step(step, RunContext(workdir=str(lesson)))[0]["status"] == "pass"


def test_busy_kernel_holds_an_output_check(tmp_path, monkeypatch):
    lesson = tmp_path / "lesson"
    lesson.mkdir()
    nb = json.loads(json.dumps(NB))
    nb["cells"][0]["outputs"] = []
    _fake(monkeypatch, [{"path": "lesson/a.ipynb", "kernel": {"execution_state": "busy"}}], nb, str(tmp_path))
    jl.enable()
    step = {"id": "s1", "code": "print('hi')", "file": "a.ipynb",
            "checks": [{"id": "c1", "type": "screen_contains", "pattern": "^hi$", "label": "hi printed", "output": True}]}
    r = evaluate_step(step, RunContext(workdir=str(lesson)))[0]
    assert r["status"] == "pending" and r["detail"] == "the cell is still running"


# ---------------------------------------------------------------- a real Jupyter Server
def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


_HAS_JUPYTER = shutil.which("jupyter") is not None and all(
    subprocess.run([sys.executable, "-c", f"import {m}"], capture_output=True).returncode == 0
    for m in ("jupyter_server", "ipykernel"))


@pytest.mark.skipif(not _HAS_JUPYTER, reason="jupyter_server and ipykernel not installed")
def test_real_jupyter_server(tmp_path, monkeypatch):
    import httpx
    import websockets.sync.client as wsc

    root, lesson, runtime = tmp_path / "home", tmp_path / "home" / "lesson", tmp_path / "runtime"
    lesson.mkdir(parents=True)
    runtime.mkdir()
    port, token = _free_port(), "test-token-123"
    env = {**os.environ, "JUPYTER_RUNTIME_DIR": str(runtime)}
    proc = subprocess.Popen([sys.executable, "-m", "jupyter_server", f"--ServerApp.port={port}", "--no-browser",
                             f"--IdentityProvider.token={token}", f"--ServerApp.root_dir={root}", "--ServerApp.ip=127.0.0.1",
                             *(["--allow-root"] if hasattr(os, "geteuid") and os.geteuid() == 0 else [])],
                            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        monkeypatch.setenv("JUPYTER_RUNTIME_DIR", str(runtime))
        base, h = f"http://127.0.0.1:{port}/", {"Authorization": f"token {token}"}
        c = httpx.Client(trust_env=False, timeout=10)
        for _ in range(100):
            try:
                if c.get(base + "api/status", headers=h).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            time.sleep(0.2)
        # the learner's JupyterLab: a notebook saved in the lesson folder, a session (kernel) on it
        nb = {"cells": [{"cell_type": "code", "source": "x = 6 * 7\nprint('answer', x)", "metadata": {},
                         "execution_count": None, "outputs": []}],
              "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3"}}, "nbformat": 4, "nbformat_minor": 5}
        assert c.put(base + "api/contents/lesson/answer.ipynb", headers=h,
                     json={"type": "notebook", "content": nb}).status_code in (200, 201)
        sess = c.post(base + "api/sessions", headers=h, json={"path": "lesson/answer.ipynb", "type": "notebook",
                                                             "name": "answer.ipynb", "kernel": {"name": "python3"}}).json()
        # run the cell in that kernel, as JupyterLab does over the kernel's websocket
        kid, out = sess["kernel"]["id"], ""
        ws = wsc.connect(f"ws://127.0.0.1:{port}/api/kernels/{kid}/channels?token={token}")
        msg_id = "m1"
        ws.send(json.dumps({"header": {"msg_id": msg_id, "msg_type": "execute_request", "username": "", "session": "s",
                                       "version": "5.3"}, "parent_header": {}, "metadata": {}, "channel": "shell",
                            "content": {"code": nb["cells"][0]["source"], "silent": False}}))
        deadline = time.time() + 60
        while time.time() < deadline:
            m = json.loads(ws.recv(timeout=60))
            if m.get("parent_header", {}).get("msg_id") != msg_id:
                continue
            if m["msg_type"] == "stream":
                out += m["content"]["text"]
            if m["msg_type"] == "status" and m["content"]["execution_state"] == "idle":
                break
        ws.close()
        assert out == "answer 42\n"
        nb["cells"][0]["execution_count"] = 1
        nb["cells"][0]["outputs"] = [{"output_type": "stream", "name": "stdout", "text": out}]
        c.put(base + "api/contents/lesson/answer.ipynb", headers=h, json={"type": "notebook", "content": nb})

        jl.enable()
        live = jl.live_notebook(lesson, ["answer.ipynb"])
        assert live is not None and live.live and live.kernel_state in ("idle", "busy")
        assert live.outputs == ["answer 42\n"] and live.cells[0].executed
        step = {"id": "s2", "code": "x = 6 * 7\nprint('answer', x)", "file": "answer.ipynb",
                "checks": [{"id": "c1", "type": "screen_contains", "pattern": "answer 42", "label": "answer printed",
                            "output": True}]}
        assert evaluate_step(step, RunContext(workdir=str(lesson)))[0]["status"] == "pass"
        c.delete(base + f"api/sessions/{sess['id']}", headers=h)
    finally:
        proc.terminate()
        proc.wait(timeout=20)

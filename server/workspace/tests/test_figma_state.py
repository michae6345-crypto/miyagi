"""server.workspace.figma_state: the Figma page the miyagi plugin (server/workspace/figma_plugin/, copied to ~/.miyagi/figma-plugin/) sends, as the checks read it.
Unit tests use the plugin's own JSON shape; one test runs figma_plugin/code.js under node with a fake `figma` global
and feeds what it posts through record() (skipped without node). Not run inside real Figma."""
from __future__ import annotations

import copy
import json
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from server.config import safe_env
from server.workspace import figma_state as fs

REPO = Path(__file__).resolve().parents[3]
PLUGIN = REPO / "server" / "workspace" / "figma_plugin"


@pytest.fixture(autouse=True)
def _clean():
    fs.reset()
    yield
    fs.reset()


def _solid(hx: str, opacity: float = 1) -> dict:
    return {"type": "SOLID", "hex": hx, "opacity": opacity, "visible": True}


DOC = {
    "v": 1, "file": "Landing page", "page": "Page 1", "selection": ["1:4"], "truncated": False,
    "nodes": [{
        "id": "1:1", "name": "Home", "type": "FRAME", "x": 0, "y": 0, "width": 1440, "height": 1024, "visible": True,
        "opacity": 1, "fills": [_solid("#FFFFFF")], "strokes": [], "strokeWeight": 0, "cornerRadius": 0,
        "layout": {"mode": "VERTICAL", "gap": 24, "padding": [32, 32, 32, 32], "primaryAlign": "MIN",
                   "counterAlign": "MIN", "wrap": False},
        "children": [
            {"id": "1:2", "name": "Header", "type": "FRAME", "x": 0, "y": 0, "width": 1440, "height": 80,
             "fills": [_solid("#111111")], "children": [
                 {"id": "1:3", "name": "Title", "type": "TEXT", "x": 24, "y": 21, "width": 180, "height": 38,
                  "fills": [_solid("#FFFFFF")],
                  "text": {"characters": "Welcome", "family": "Inter", "style": "Bold", "size": 32}},
             ]},
            {"id": "1:4", "name": "Button", "type": "INSTANCE", "x": 32, "y": 136, "width": 120, "height": 40,
             "cornerRadius": 8, "component": "Button/Primary", "componentId": "5:1", "children": []},
            {"id": "1:5", "name": "Logo", "type": "RECTANGLE", "x": 0, "y": 0, "width": 40, "height": 40,
             "visible": False, "fills": [_solid("#ff5a5f")]},
        ],
    }],
}


def test_not_connected_before_anything_arrives():
    assert fs.state_text() == fs.NOT_CONNECTED + "\n"
    assert fs.received_at is None


def test_record_and_lines():
    assert fs.record(copy.deepcopy(DOC)) is True
    assert fs.received_at is not None
    lines = fs.state_text().splitlines()
    assert lines == [
        'figma: file "Landing page", page "Page 1"',
        "figma: selected Home/Button",
        "frame Home: 1440 x 1024 at (0, 0), fill #FFFFFF, auto layout vertical, gap 24, padding 32",
        "Home/Header: frame 1440 x 80 at (0, 0), fill #111111",
        'Home/Header/Title: text "Welcome" Inter Bold 32, 180 x 38 at (24, 21), fill #FFFFFF',
        "Home/Button: instance of Button/Primary 120 x 40 at (32, 136), corner radius 8",
        "Home/Logo: rectangle 40 x 40 at (0, 0), fill #FF5A5F, hidden",
    ]


def test_more_facts():
    doc = copy.deepcopy(DOC)
    home = doc["nodes"][0]
    home["layout"] = {"mode": "HORIZONTAL", "gap": 8, "padding": [16, 24, 16, 24], "primaryAlign": "SPACE_BETWEEN",
                      "counterAlign": "CENTER", "wrap": True}
    home["strokes"] = [_solid("#000000")]
    home["strokeWeight"] = 2
    home["cornerRadius"] = [8, 8, 0, 0]
    home["opacity"] = 0.5
    home["fills"] = [_solid("#FFFFFF", 0.25), {"type": "IMAGE", "opacity": 1, "visible": True},
                     {"type": "SOLID", "hex": "#123456", "opacity": 1, "visible": False}]
    home["sizing"] = {"h": "FILL", "v": "HUG"}
    home["constraints"] = {"h": "CENTER", "v": "MAX"}
    t = home["children"][0]["children"][0]
    t["text"] = {"characters": 'Say "hi"\nnow', "family": None, "style": None, "size": None}
    assert fs.record(doc)
    text = fs.state_text()
    assert ("frame Home: 1440 x 1024 at (0, 0), fills #FFFFFF 25%, image, stroke #000000 weight 2, "
            "corner radius 8/8/0/0, opacity 50%, auto layout horizontal, gap auto, padding 16 24 16 24, "
            "align cross center, wrap, width fill, height hug, constraints center, bottom") in text
    assert 'Home/Header/Title: text "Say \\"hi\\"\\nnow" mixed fonts mixed size, 180 x 38 at (24, 21)' in text


def test_truncated_line():
    doc = copy.deepcopy(DOC)
    doc["truncated"] = True
    assert fs.record(doc)
    assert "figma: truncated at 5 nodes" in fs.state_text()


@pytest.mark.parametrize("bad", [
    None, [], "x", {"nodes": "x"}, {},
    {"nodes": [{"type": "frame", "name": "lower"}]},
    {"nodes": [{"type": "FRAME", "name": 3}]},
    {"nodes": [{"type": "FRAME", "name": "a", "width": "wide"}]},
    {"nodes": [{"type": "FRAME", "name": "a", "width": float("nan")}]},
    {"nodes": [{"type": "FRAME", "name": "a", "fills": [{"type": "SOLID", "hex": "red"}]}]},
    {"nodes": [{"type": "FRAME", "name": "a", "children": "no"}]},
    {"nodes": [{"type": "FRAME", "name": "a", "layout": {"padding": [1, 2]}}]},
    {"nodes": [{"type": "FRAME", "name": "a", "cornerRadius": [1, 2]}]},
    {"nodes": [], "selection": "1:1"},
])
def test_record_refuses_and_keeps_previous(bad):
    assert fs.record(copy.deepcopy(DOC))
    before = fs.state_text()
    assert fs.record(bad) is False
    assert fs.state_text() == before


def test_node_and_depth_caps():
    many = {"nodes": [{"type": "RECTANGLE", "name": f"r{i}"} for i in range(fs.MAX_NODES + 1)]}
    assert fs.record(many) is False
    ok = {"nodes": [{"type": "RECTANGLE", "name": f"r{i}"} for i in range(fs.MAX_NODES)]}
    assert fs.record(ok) is True
    deep: dict = {"type": "FRAME", "name": "d"}
    cur = deep
    for _ in range(fs.MAX_DEPTH + 1):
        cur["children"] = [{"type": "FRAME", "name": "d"}]
        cur = cur["children"][0]
    assert fs.record({"nodes": [deep]}) is False


def test_size_cap():
    big = {"nodes": [{"type": "TEXT", "name": "x" * (fs.MAX_BYTES + 10)}]}
    assert fs.record(big) is False
    status, reply = fs.handle_post(json.dumps(big).encode(), "null")
    assert status == 413 and reply["ok"] is False


def test_long_strings_are_cut():
    assert fs.record({"nodes": [{"type": "TEXT", "name": "n" * 1000, "text": {"characters": "c" * 5000}}]})
    n = fs.document()["nodes"][0]
    assert len(n["name"]) == fs.MAX_NAME and len(n["text"]["characters"]) == fs.MAX_TEXT


def test_refresh_off_then_on(tmp_path):
    p = tmp_path / fs.STATE_FILE
    assert fs.refresh(p) is False and not p.exists()
    fs.enable()
    assert fs.enabled()
    assert fs.refresh(p) is True
    assert p.read_text() == fs.NOT_CONNECTED + "\n"
    fs.record(copy.deepcopy(DOC))
    assert fs.refresh(p) is False  # at most once a second
    fs._last.clear()
    assert fs.refresh(p) is True
    assert 'figma: file "Landing page"' in p.read_text()
    assert fs.is_state_file("lesson/Figma-State.txt") and not fs.is_state_file("docker-state.txt")


@pytest.mark.parametrize("origin", [None, "", "null", "https://www.figma.com", "https://figma.com/"])
def test_handle_post_accepts(origin):
    status, reply = fs.handle_post(json.dumps(DOC).encode(), origin)
    assert status == 200
    headers = reply.pop("headers")
    assert reply == {"ok": True, "nodes": 5}
    assert headers["Access-Control-Allow-Origin"] == "*"
    assert "POST" in headers["Access-Control-Allow-Methods"] and "OPTIONS" in headers["Access-Control-Allow-Methods"]
    assert headers["Access-Control-Allow-Headers"] == "Content-Type"
    assert "Home/Button: instance of Button/Primary" in fs.state_text()


@pytest.mark.parametrize("origin", ["https://evil.example", "https://figma.com.evil.example", "http://figma.com",
                                    "http://localhost:3000", "https://notfigma.com"])
def test_handle_post_refuses_origins(origin):
    status, reply = fs.handle_post(json.dumps(DOC).encode(), origin)
    assert status == 403 and reply["ok"] is False and reply["headers"] == {}
    assert fs.document() is None
    assert fs.preflight(origin)[0] == 403


def test_handle_post_bad_bodies():
    assert fs.handle_post(b"{not json", "null")[0] == 400
    assert fs.handle_post(b"\xff\xfe", "null")[0] == 400
    assert fs.handle_post(b"[1, 2]", "null")[0] == 400
    assert fs.handle_post(b'{"nodes": 3}', "null")[0] == 422
    assert fs.handle_post(b"x" * (fs.MAX_BYTES + 1), "null")[0] == 413
    assert fs.document() is None


def test_preflight():
    status, reply = fs.preflight("null")
    assert status == 204 and reply["headers"]["Access-Control-Allow-Origin"] == "*"
    assert reply["headers"]["Access-Control-Allow-Private-Network"] == "true"


def test_manifest():
    m = json.loads((PLUGIN / "manifest.json").read_text())
    assert m["name"] == "miyagi" and m["api"] == "1.0.0" and m["main"] == "code.js" and m["ui"] == "ui.html"
    assert m["editorType"] == ["figma"]
    na = m["networkAccess"]
    assert na["allowedDomains"] == ["none"]
    assert na["devAllowedDomains"] == ["http://localhost:8787", "http://127.0.0.1:8787"]
    ui = (PLUGIN / "ui.html").read_text()
    assert "http://localhost:8787/figma/state" in ui


# ---------------------------------------------------------------- figma_plugin/code.js under node
HARNESS = r"""
const fs = require("fs");
const vm = require("vm");
const messages = [];
const handlers = {};
const pageHandlers = {};
const mixed = Symbol("mixed");
const solid = (r, g, b, opacity) => ({ type: "SOLID", color: { r, g, b }, opacity: opacity === undefined ? 1 : opacity, visible: true });
const set = { id: "9:0", name: "Button", type: "COMPONENT_SET" };
const main = { id: "9:1", name: "Primary", type: "COMPONENT", parent: set };
const title = { id: "1:3", name: "Title", type: "TEXT", x: 24, y: 21, width: 180, height: 38, visible: true, opacity: 1,
  fills: [solid(1, 1, 1)], strokes: [], strokeWeight: 0, constraints: { horizontal: "MIN", vertical: "MIN" },
  characters: "Welcome", fontName: { family: "Inter", style: "Bold" }, fontSize: 32 };
const header = { id: "1:2", name: "Header", type: "FRAME", x: 0, y: 0, width: 1440, height: 80, visible: true, opacity: 1,
  fills: [solid(17 / 255, 17 / 255, 17 / 255)], strokes: [], strokeWeight: 0, cornerRadius: 0, layoutMode: "NONE",
  children: [title] };
const button = { id: "1:4", name: "Button", type: "INSTANCE", x: 32, y: 136, width: 120, height: 40, visible: true,
  opacity: 1, fills: [], strokes: [], strokeWeight: 0, cornerRadius: 8, layoutMode: "NONE", children: [],
  getMainComponentAsync: async () => main };
const logo = { id: "1:5", name: "Logo", type: "RECTANGLE", x: 0, y: 0, width: 40, height: 40, visible: false,
  opacity: 1, fills: [solid(1, 90 / 255, 95 / 255)], strokes: [], strokeWeight: 0, cornerRadius: mixed,
  topLeftRadius: 0, topRightRadius: 0, bottomRightRadius: 0, bottomLeftRadius: 0 };
const home = { id: "1:1", name: "Home", type: "FRAME", x: 0, y: 0, width: 1440, height: 1024, visible: true, opacity: 1,
  fills: [solid(1, 1, 1)], strokes: [], strokeWeight: 0, cornerRadius: 0, layoutMode: "VERTICAL", itemSpacing: 24,
  paddingTop: 32, paddingRight: 32, paddingBottom: 32, paddingLeft: 32, primaryAxisAlignItems: "MIN",
  counterAxisAlignItems: "MIN", layoutWrap: "NO_WRAP", layoutSizingHorizontal: "FIXED", layoutSizingVertical: "FIXED",
  constraints: { horizontal: "MIN", vertical: "MIN" }, children: [header, button, logo] };
const page = { id: "0:1", name: "Page 1", type: "PAGE", children: [home], selection: [button],
  on: (ev, fn) => { pageHandlers[ev] = fn; }, off: (ev) => { delete pageHandlers[ev]; } };
let shown = null;
globalThis.__html__ = "<html></html>";
globalThis.figma = {
  mixed, root: { name: "Landing page" }, currentPage: page,
  showUI: (html, opts) => { shown = opts; },
  ui: { postMessage: (m) => messages.push(m), onmessage: null },
  on: (ev, fn) => { handlers[ev] = fn; },
};
vm.runInThisContext(fs.readFileSync(process.argv[2], "utf8"), { filename: "code.js" });
setTimeout(() => {
  const first = messages.length;
  title.characters = "Hello";
  pageHandlers.nodechange();
  pageHandlers.nodechange();
  setTimeout(() => {
    process.stdout.write(JSON.stringify({ shown, first, messages, events: Object.keys(handlers).sort(),
      pageEvents: Object.keys(pageHandlers) }));
  }, 1300);
}, 100);
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_plugin_code_under_node(tmp_path):
    harness = tmp_path / "harness.js"
    harness.write_text(HARNESS)
    res = subprocess.run([shutil.which("node"), str(harness), str(PLUGIN / "code.js")], capture_output=True, text=True,
                         timeout=30, stdin=subprocess.DEVNULL, env=safe_env())
    assert res.returncode == 0, res.stderr
    out = json.loads(res.stdout)
    assert out["shown"] == {"visible": True, "width": 240, "height": 120}
    assert out["events"] == ["currentpagechange", "selectionchange"] and out["pageEvents"] == ["nodechange"]
    assert out["first"] == 1  # sent once on run
    assert len(out["messages"]) == 2  # two quick changes, one debounced re-send
    first = out["messages"][0]
    assert first["type"] == "state"
    payload = first["payload"]
    assert len(json.dumps(payload)) < fs.MAX_BYTES
    assert fs.record(payload) is True
    assert fs.state_text().splitlines() == [
        'figma: file "Landing page", page "Page 1"',
        "figma: selected Home/Button",
        "frame Home: 1440 x 1024 at (0, 0), fill #FFFFFF, auto layout vertical, gap 24, padding 32",
        "Home/Header: frame 1440 x 80 at (0, 0), fill #111111",
        'Home/Header/Title: text "Welcome" Inter Bold 32, 180 x 38 at (24, 21), fill #FFFFFF',
        "Home/Button: instance of Button/Primary 120 x 40 at (32, 136), corner radius 8",
        "Home/Logo: rectangle 40 x 40 at (0, 0), fill #FF5A5F, hidden",
    ]
    # the debounced re-send carries the edit
    assert fs.record(out["messages"][1]["payload"]) is True
    assert 'Home/Header/Title: text "Hello"' in fs.state_text()
    assert time.time() - fs.received_at < 5


def test_enable_installs_the_plugin_where_settings_points(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path))
    fs.reset()
    fs.enable()
    try:
        for name in fs.PLUGIN_FILES:
            assert (tmp_path / "figma-plugin" / name).read_bytes() == (fs.PLUGIN_SRC / name).read_bytes()
    finally:
        fs.reset()

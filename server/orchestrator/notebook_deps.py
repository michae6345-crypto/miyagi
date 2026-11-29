"""The lesson's packages, checked before a step that runs its Python (tester Eyuel, Nov 25: TensorFlow MNIST lesson).

VS Code's notebook said "No kernel determined": TensorFlow wasn't in the lesson's .venv. The setup gate (setup_gate.py)
holds the lesson only while an install runs or has failed; a learner who never pressed Install (the setup card is a
companion) or pressed Continue anyway walked straight into a dead notebook.

Now, when the lesson reaches a step that runs its Python (any step of a VS Code notebook lesson that isn't the setup
step, or a step whose run command runs python / a .py file), the lesson's .venv is probed offline: one `python -I -c`
with importlib.util.find_spec per required package of the lesson's setup list (pip name -> import name: scikit-learn ->
sklearn, pillow -> PIL, opencv-python -> cv2), nothing imported, a short timeout. A required package that isn't there
becomes a failed setup gate row, errorCode "not_installed", error "TensorFlow isn't installed in this lesson's Python
yet.": the gate holds the step (video paused) and the panel's Install (setup_retry) installs only those rows.

Never holds: optional packages (setup_gate.OPTIONAL_TOOLS, needed: false), no .venv, no setup list, a probe that timed
out or crashed (unknown is never "missing"), a Demo take. Each package holds once per lesson on its own (Continue anyway
is respected); a Check press on such a step always says the plain line instead of a generic "Not yet".
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from . import setup_gate

log = logging.getLogger("orchestrator.notebook_deps")

NOT_INSTALLED = "not_installed"  # the gate row's errorCode (events.ts SetupGateItem)
PROBE_TIMEOUT_S = 6.0  # find_spec never imports: a fraction of a second even for TensorFlow
# pip name -> import names, beside server.workspace.setup.import_candidates (Claude's import_name, IMPORT_ALIASES)
IMPORT_FOR_PIP = {"tensorflow": ["tensorflow"], "tensorflow-cpu": ["tensorflow"], "tensorflow-macos": ["tensorflow"],
                  "scikit-learn": ["sklearn"], "sklearn": ["sklearn"], "pillow": ["PIL"], "opencv-python": ["cv2"],
                  "opencv-python-headless": ["cv2"], "opencv-contrib-python": ["cv2"], "beautifulsoup4": ["bs4"],
                  "pyyaml": ["yaml"], "scikit-image": ["skimage"], "python-dotenv": ["dotenv"], "torch": ["torch"],
                  "pytorch": ["torch"], "keras": ["keras"]}
_PIP = re.compile(r"[\[<>=!~ ;]")
_MOD = re.compile(r"[A-Za-z_]\w*")
_RUNS_PY = re.compile(r"\bpython[\d.]*\b|\.py\b|\bipython\b|\bpytest\b", re.I)

# One interpreter, the lesson's own; find_spec on top-level names only (it never runs the package's code).
_PROBE = """
import importlib.util, json, sys
out = []
for cands in json.loads(sys.argv[1]):
    ok = False
    for m in cands:
        try:
            if importlib.util.find_spec(m) is not None:
                ok = True
                break
        except Exception:
            pass
    out.append(ok)
print(json.dumps(out), flush=True)
"""


def import_names(item: dict) -> list[str]:
    """Top-level modules that mean `item` is installed: tensorflow -> tensorflow, scikit-learn -> sklearn,
    pillow -> PIL, opencv-python -> cv2, then setup's own candidates (Claude's import_name, the pip name as a module)."""
    pip = _PIP.split((item.get("pip_name") or item.get("tool") or "").strip())[0].lower()
    out = list(IMPORT_FOR_PIP.get(pip, []))
    if (imp := str(item.get("import_name") or "").strip()) and imp not in out:
        out.insert(0, imp)
    try:
        from server.workspace.setup import import_candidates

        out += import_candidates(item)
    except Exception:  # noqa: BLE001 - the mapping above still covers the common ones
        out.append(pip.replace("-", "_"))
    seen: list[str] = []
    for m in out:
        m = m.split(".")[0]
        if m and _MOD.fullmatch(m) and m not in seen:
            seen.append(m)
    return seen[:8]


def required(items: list[dict] | None) -> list[dict]:
    """The lesson's required Python packages (pip rows of its setup list; never an optional one, never Python itself)."""
    out = []
    for it in items or []:
        if not isinstance(it, dict) or not it.get("tool") or it.get("tool") == "python":
            continue
        pip = (it.get("install") or {}).get("method") == "pip" or it.get("kind") == "python_package"
        if pip and not setup_gate.optional(it) and import_names(it):
            out.append(it)
    return out


def missing_in(py: str, items: list[dict], *, run: Any = None, timeout: float = PROBE_TIMEOUT_S) -> list[dict] | None:
    """Which of `items` the interpreter `py` can't find. None: the probe didn't answer (timeout, crash): unknown."""
    if not items:
        return []
    from server.workspace import setup as ws_setup

    argv = [py, "-I", "-c", _PROBE, json.dumps([import_names(it) for it in items])]
    code, out = (run or ws_setup._run)(argv, timeout=timeout)
    for line in reversed((out or "").splitlines()):
        try:
            found = json.loads(line)
        except ValueError:
            continue
        if isinstance(found, list) and len(found) == len(items):
            return [it for it, ok in zip(items, found) if not ok]
    log.info("package probe in %s gave no answer (exit %s)", py, code)
    return None


def probe(folder: str | None, items: list[dict]) -> list[dict] | None:
    """The required packages missing from the lesson's .venv. None: no .venv (or the probe couldn't tell). Blocking."""
    from server.workspace import setup as ws_setup

    py = ws_setup.venv_python(folder) if folder else None
    if not py:
        return None
    return missing_in(py, items)


def name(item: dict) -> str:
    """TensorFlow, scikit-learn, Pillow, OpenCV: the plain name a learner knows."""
    from .missing_module import PRETTY

    for m in import_names(item):
        if m in PRETTY:
            return PRETTY[m]
    return str(item.get("label") or item.get("tool") or "This package")


def line(item: dict) -> str:
    return f"{name(item)} isn't installed in this lesson's Python yet."


def runs_python(s: Any, step: dict | None) -> bool:
    """Does this step run the lesson's Python: a VS Code notebook lesson's step (not its setup step), or a step whose run
    command runs python / a .py file?"""
    if not step or step.get("setup"):
        return False
    from . import lesson_notebook

    try:
        if lesson_notebook.name(s):
            return True
        rc = s._run_command(step) if hasattr(s, "_run_command") else (step.get("run_command") or "")
    except Exception:  # noqa: BLE001 - only decides whether to probe
        return False
    return bool(rc and _RUNS_PY.search(rc))


async def find_missing(s: Any, step: dict | None) -> list[dict]:
    """The lesson's required packages missing from its .venv, when `step` runs its Python. [] when nothing applies."""
    if not setup_gate.applies(s) or not runs_python(s, step):
        return []
    items = required(getattr(s, "reqs", None))
    folder = getattr(s, "workdir", None)
    if not items or not folder:
        return []
    try:
        miss = await asyncio.to_thread(probe, str(folder), items)
    except Exception:  # noqa: BLE001 - a probe that broke is unknown, never "missing"
        log.exception("package probe failed")
        return []
    return miss or []


async def hold(s: Any, miss: list[dict]) -> list[str]:
    """Failed gate rows for the missing packages (not ones already queued or installing): the lesson waits, the panel's
    Install installs only these. -> the tools held."""
    g = setup_gate.gate(s)
    tools = []
    for it in miss:
        t = str(it["tool"])
        r = g.rows.get(t)
        if r is not None and r.status in (setup_gate.QUEUED, setup_gate.INSTALLING):
            continue
        g.missing(t, it.get("label") or t, line(it), NOT_INSTALLED)
        tools.append(t)
    if tools:
        log.info("step needs packages missing from the lesson's .venv: %s", tools)
        await setup_gate.publish(s)
    return tools


async def before_step(s: Any, gen: int, step: dict) -> list[str]:
    """Step start (in the background): a step that runs the lesson's Python waits for its missing packages. Each
    package holds once per lesson (a Continue anyway past it stands). -> the tools held."""
    miss = await find_missing(s, step)
    if not miss or gen != getattr(s, "step_gen", gen) or getattr(s, "step", step) is not step:
        return []
    held = s.__dict__.setdefault("_deps_held", {})
    ep = getattr(s, "lesson_epoch", 0)
    done = held.setdefault(ep, set())
    fresh = [it for it in miss if it["tool"] not in done]
    tools = await hold(s, fresh)
    done.update(tools)
    return tools


async def on_check(s: Any, step: dict) -> bool:
    """Check on a step that didn't pass and runs the lesson's Python: a required package missing from the .venv gets
    its plain line (and the gate's Install), never a generic "Not yet" or VS Code's "No kernel". True when answered."""
    miss = await find_missing(s, step)
    if not miss or getattr(s, "step", step) is not step or getattr(s, "passed", False):
        return False
    tools = await hold(s, miss)
    s.__dict__.setdefault("_deps_held", {}).setdefault(getattr(s, "lesson_epoch", 0), set()).update(tools)
    first = line(miss[0])
    more = len(miss) - 1
    body = "Press Install. It goes into this lesson's .venv." if not more else \
        f"{more} more {'package is' if more == 1 else 'packages are'} missing too. Press Install."
    card = {"stepId": step["id"], "kind": "answer", "title": first.rstrip("."), "body": body,
            "actions": ["skip_step"], "checkedAt": s._wall_ms(), "verdict": "not_done"}
    log.info("check_step: %s waits for %s", step["id"], [it["tool"] for it in miss])
    await s._emit_card(card, window_s=0.0)
    return True


def check_soon(s: Any, step: dict) -> None:
    """start_step's hook: probe in the background (the step's start never waits on a subprocess)."""
    spawn = getattr(s, "_spawn", None)
    if spawn is None or not runs_python(s, step) or not getattr(s, "reqs", None):
        return
    spawn(before_step(s, s.step_gen, step))

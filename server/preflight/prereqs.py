"""Prerequisites of a video lesson: a short list (2-5) of what the learner should already know, shown on the preflight
card as "I know this" checkboxes, each with a one-click warm-up.

    parse(raw)                      Claude's `prerequisites` array -> clean items (junk dropped, <= 5)
    fallback(libraries, text)       offline: the video's detected libraries / tools -> their basics (>= 2 or nothing)
    pick(raw, libraries, text)      Claude's list when it has >= 2 clean items, else the fallback
    unknown(items)                  the items this learner has not marked as known
    mark_known(id) / known_ids()    kept per learner in ~/miyagi/state/prereqs.json (MIYAGI_STATE_DIR); never raises
    warmup_goal(item)               the typed goal the warm-up lesson is built from

An item is a contract Prerequisite {id, title (<= 5 words), why (<= 12 words), status "unknown"}. No model call lives here: the prompt asks for the list in
server/preflight/core.py (CLASSIFY_SCHEMA), this module only validates it and supplies the offline fallback.
"""

from __future__ import annotations

import logging
import re
import threading
from typing import Any

from server.sessions import store

log = logging.getLogger("server.preflight.prereqs")

MAX_ITEMS, MIN_ITEMS = 5, 2
TITLE_WORDS, WHY_WORDS = 5, 12
_ID = re.compile(r"[a-z0-9][a-z0-9\-]{0,39}")
_lock = threading.Lock()

# detected tool -> (id, title, why). Ids are stable so "I know this" carries over to every later lesson.
BASICS: dict[str, tuple[str, str, str]] = {
    "python": ("python-basics", "Python basics", "The code is Python: variables, loops, functions."),
    "pandas": ("pandas-basics", "Pandas for cleaning data", "You will load, filter and clean tables with pandas."),
    "numpy": ("numpy-basics", "NumPy arrays", "Arrays and vectorised maths show up throughout."),
    "matplotlib": ("matplotlib-basics", "Plotting with matplotlib", "The video plots results to check them."),
    "tensorflow": ("tensorflow-basics", "TensorFlow basics", "Models are built and trained with TensorFlow."),
    "keras": ("tensorflow-basics", "TensorFlow basics", "Models are built and trained with Keras."),
    "pytorch": ("pytorch-basics", "PyTorch tensors", "Models are built from PyTorch tensors and modules."),
    "torch": ("pytorch-basics", "PyTorch tensors", "Models are built from PyTorch tensors and modules."),
    "scikit-learn": ("sklearn-basics", "scikit-learn workflow", "Fit, predict and score models the sklearn way."),
    "sklearn": ("sklearn-basics", "scikit-learn workflow", "Fit, predict and score models the sklearn way."),
    "jupyter": ("jupyter-basics", "Jupyter notebooks", "You will run code cell by cell in a notebook."),
    "vs code": ("vscode-basics", "How VS Code works", "You will edit and run files in VS Code."),
    "vscode": ("vscode-basics", "How VS Code works", "You will edit and run files in VS Code."),
    "javascript": ("javascript-basics", "JavaScript basics", "The code is JavaScript: values, functions, objects."),
    "react": ("react-basics", "React components", "The app is built from React components and props."),
    "git": ("git-basics", "Git basics", "You will commit and branch your changes."),
    "sql": ("sql-basics", "SQL queries", "You will select and filter rows with SQL."),
}
_ALIASES = {"py": "python", "scikit learn": "scikit-learn", "visual studio code": "vs code", "js": "javascript",
            "node": "javascript", "reactjs": "react", "tf": "tensorflow", "plt": "matplotlib"}
# import / install lines inside a description or transcript: "import pandas as pd", "pip install tensorflow"
_IMPORT = re.compile(r"(?:^|\n|\s)(?:import|from|pip3? install|conda install)\s+([a-zA-Z][\w\-]*)", re.I)


def _words(s: str, n: int) -> str:
    return " ".join(s.split()[:n]).rstrip(".,;:")


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def parse(raw: Any) -> list[dict]:
    """Claude's array -> clean items: {id, title <= 5 words, why <= 12 words}; non-dicts, empty titles, bad or repeated
    ids and anything past 5 are dropped. A title or why that is too long is cut, never refused."""
    out: list[dict] = []
    seen: set[str] = set()
    for it in raw if isinstance(raw, list) else []:
        if not isinstance(it, dict):
            continue
        title = _words(" ".join(str(it.get("title") or "").split()), TITLE_WORDS)
        if not title or len(title) > 60 or "<" in title or "http" in title.lower():
            continue
        pid = str(it.get("id") or "").strip().lower()
        pid = pid if _ID.fullmatch(pid) else _slug(title)
        if not _ID.fullmatch(pid) or pid in seen:
            continue
        seen.add(pid)
        out.append({"id": pid, "title": title, "why": _words(" ".join(str(it.get("why") or "").split()), WHY_WORDS),
                    "status": "unknown"})
        if len(out) == MAX_ITEMS:
            break
    return out


def fallback(libraries: list[str] | None, text: str = "") -> list[dict]:
    """Offline list from what the video uses: the libraries Claude / the metadata named, plus imports and installs in
    `text` (description, chapter titles). Python comes first when any Python library was seen. Fewer than 2 -> []."""
    tools: list[str] = []
    for name in [*(libraries or []), *_IMPORT.findall(text or "")]:
        k = " ".join(str(name).lower().replace("_", " ").split())
        k = _ALIASES.get(k, k)
        if k in BASICS and k not in tools:
            tools.append(k)
    py = {"pandas", "numpy", "matplotlib", "tensorflow", "keras", "pytorch", "torch", "scikit-learn", "sklearn", "jupyter"}
    if "python" not in tools and py & set(tools):
        tools.insert(0, "python")
    items: list[dict] = []
    for k in tools:
        pid, title, why = BASICS[k]
        if all(i["id"] != pid for i in items):
            items.append({"id": pid, "title": title, "why": why, "status": "unknown"})
    return items[:MAX_ITEMS] if len(items) >= MIN_ITEMS else []


def pick(raw: Any, libraries: list[str] | None, text: str = "") -> list[dict]:
    """Claude's own list when it gave at least 2 clean items, else the offline fallback."""
    got = parse(raw)
    return got if len(got) >= MIN_ITEMS else fallback(libraries, text)


# ---------------------------------------------------------------------------- what this learner already knows
def _file():
    return store.state_dir() / "prereqs.json"


def known_ids() -> set[str]:
    data = store._read(_file())
    ids = data.get("known") if isinstance(data, dict) else None
    return {i for i in ids or [] if isinstance(i, str) and _ID.fullmatch(i)}


def mark_known(pid: str) -> bool:
    """Remember "I know this" for good (one learner per Mac). False for a bad id or a disk that refuses."""
    pid = (pid or "").strip().lower()
    if not _ID.fullmatch(pid):
        return False
    try:
        with _lock:
            ids = known_ids() | {pid}
            store._write_atomic(_file(), {"version": 1, "known": sorted(ids)})
        return True
    except OSError as e:
        log.info("prereqs not saved: %s", e)
        return False


def unknown(items: list[dict] | None) -> list[dict]:
    known = known_ids()
    return [i for i in items or [] if i.get("id") not in known]


WARMUP_MINUTES = 10


def warmup_goal(item: dict) -> str:
    """The typed goal for the one-click warm-up lesson (built by the same route as a launcher goal)."""
    return f"{item.get('title') or item.get('id')}, basics, {WARMUP_MINUTES} minutes"

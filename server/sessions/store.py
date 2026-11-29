"""On-disk progress of the active lesson: ~/miyagi/state/current.json (+ graph-<lessonId>.json).

current.json holds the progress (small, rewritten often) and names its graph file; graph-<lessonId>.json
is the step graph the builder produced, so a restarted engine can resume without rebuilding.
Each file is written atomically (temp file + os.replace), and the pair is committed as a unit: the
graph file is written first, then current.json (the commit point) is replaced to point at it; older
graph files are removed only after that. clear() removes current.json first. So a reader never sees
progress without its graph. A missing, unreadable or corrupt file reads as "none".
history.json lists the lessons finished on this Mac (what each covered): a later lesson's prerequisites read
"passed" from it (prerequisite_status). v2: each entry also keeps its skillMap and result {passed, skipped, total}
(the Progress window, server/sessions/progress.py). recent.json lists the last RECENT_MAX unfinished lessons a newer one replaced
(the launcher's "Continue: Build a tiny weather CLI · 2/7", E11). Override the folder with MIYAGI_STATE_DIR (tests do).
"""

from __future__ import annotations

import json
import re
import logging
import os
import tempfile
import time
from pathlib import Path
from typing import Any

log = logging.getLogger("sessions")

VERSION = 1
STATE_FIELDS = ("lessonId", "sourceUrl", "title", "mode", "stepIndex", "stepCount", "stepId", "stepTitle", "passedSteps",
                "skippedSteps", "checks", "videoT", "workdir", "editorOpen", "startedAt", "lastActiveAt",
                "stopped")  # stopped: kept by the bar's End (sessions/resume.py KEEP_END): restored only by Continue


def state_dir() -> Path:
    return Path(os.environ.get("MIYAGI_STATE_DIR") or Path.home() / "miyagi" / "state")


def _current() -> Path:
    return state_dir() / "current.json"


def _legacy_graph_path() -> Path:
    return state_dir() / "current.graph.json"  # before graph-<lessonId>.json (still read)


def _graph_name(lesson_id: str) -> str:
    return "graph-" + (re.sub(r"[^A-Za-z0-9._-]", "_", lesson_id)[:120] or "lesson") + ".json"


def _graph_files() -> list[Path]:
    d = state_dir()
    return sorted(d.glob("graph-*.json")) + ([_legacy_graph_path()] if _legacy_graph_path().exists() else [])


def _write_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        log.warning("ignoring unreadable %s: %s", path, e)
        return None


def save(state: dict, graph: dict | None = None) -> dict:
    """Persist progress (and, when given, the lesson's step graph). Returns what was written."""
    out = {k: state.get(k) for k in STATE_FIELDS if k in state}
    out["version"] = VERSION
    out.setdefault("startedAt", time.time())
    out["lastActiveAt"] = state.get("lastActiveAt") or time.time()
    lid = str(out.get("lessonId") or "lesson")
    name = _graph_name(lid)
    if graph is not None:
        prev = load()
        if prev is not None and prev.get("lessonId") != out.get("lessonId"):
            try:  # another lesson replaces this save: keep it on the recent list
                remember(prev)
            except OSError as e:
                log.warning("could not update the recent lessons: %s", e)
        _write_atomic(state_dir() / name, graph)  # 1. the graph, under its own name
    if (state_dir() / name).exists():
        out["graphFile"] = name
    elif _legacy_graph_path().exists():
        out["graphFile"] = _legacy_graph_path().name
    _write_atomic(_current(), out)  # 2. commit: progress + which graph it belongs to
    keep = out.get("graphFile")
    for p in _graph_files():  # 3. only now drop graphs nothing points at
        if p.name != keep:
            try:
                p.unlink()
            except OSError:
                pass
    return out


def load() -> dict | None:
    """The saved progress, or None (no file, corrupt file, or no lesson id in it)."""
    data = _read(_current())
    if not isinstance(data, dict) or not data.get("lessonId") or not isinstance(data.get("stepIndex"), int):
        return None
    return data


def load_graph(state: dict | None = None) -> dict | None:
    """The cached step graph for the saved lesson (None if missing, corrupt or for another lesson)."""
    if state is None:
        state = load()
    candidates: list[Path] = []
    if state is not None:
        if isinstance(state.get("graphFile"), str) and "/" not in state["graphFile"]:
            candidates.append(state_dir() / state["graphFile"])
        if state.get("lessonId"):
            candidates.append(state_dir() / _graph_name(str(state["lessonId"])))
    candidates.append(_legacy_graph_path())
    g = None
    for p in dict.fromkeys(candidates):
        g = _read(p)
        if isinstance(g, dict) and (state is None or (g.get("lesson") or {}).get("id") == state.get("lessonId")):
            break
        g = None
    if not isinstance(g, dict) or not isinstance(g.get("steps"), list) or not g["steps"]:
        return None
    if state is not None and (g.get("lesson") or {}).get("id") != state.get("lessonId"):
        return None
    from server.lesson.schema import validate_untrusted_lesson

    for note in validate_untrusted_lesson(g, (state or {}).get("workdir")):  # LLM06: a stored graph is untrusted
        log.warning("saved lesson %s: %s", (g.get("lesson") or {}).get("id"), note)
    return g


def clear() -> None:
    for p in [_current(), *_graph_files()]:  # current.json first: no progress is ever left without its graph
        try:
            p.unlink()
        except FileNotFoundError:
            pass
        except OSError as e:
            log.warning("could not remove %s: %s", p, e)


# ---------------------------------------------------------------- recent unfinished lessons (E11)
RECENT_MAX = 5
RECENT_FIELDS = ("lessonId", "title", "mode", "sourceUrl", "stepIndex", "stepCount", "stepTitle", "workdir",
                 "lastActiveAt")


def _recent_path() -> Path:
    return state_dir() / "recent.json"  # not a graph-*.json file: clear() never removes it


def recent() -> list[dict]:
    """Unfinished lessons a newer lesson replaced, newest first: {lessonId, title, mode, sourceUrl, stepIndex,
    stepCount, stepTitle, workdir, lastActiveAt}. Their step graphs aren't kept: a rebuild (E2's cache) brings one
    back."""
    data = _read(_recent_path())
    return [e for e in data if isinstance(e, dict) and e.get("lessonId")] if isinstance(data, list) else []


def saved_for(lesson_id: str | None) -> dict | None:
    """The learner's place in `lesson_id`, for the library's Continue row (library.start): the active save
    (current.json, also one the bar's End kept `stopped`), else that lesson's entry on the recent list (another lesson
    replaced it). None when there is neither. The recent entry has no graph: the library's copy is used."""
    if not lesson_id:
        return None
    done = [e.get("finishedAt") for e in finished_rows() if e.get("lessonId") == lesson_id and not e.get("manual")
            and isinstance(e.get("finishedAt"), (int, float))]

    def finished_since(row: dict) -> bool:  # finished after this save was last active: nothing to continue
        t = row.get("lastActiveAt")
        return bool(done) and (not isinstance(t, (int, float)) or max(done) >= t)

    cur = load()
    if cur is not None and cur.get("lessonId") == lesson_id:
        return None if finished_since(cur) else cur
    row = next((e for e in recent() if e.get("lessonId") == lesson_id), None)
    if (row is None or not isinstance(row.get("stepIndex"), int) or isinstance(row.get("stepIndex"), bool)
            or finished_since(row)):
        return None
    return dict(row)


def remember(state: dict) -> None:
    """Put an unfinished lesson's save on the recent list (newest first, one entry per lesson)."""
    entry = {k: state.get(k) for k in RECENT_FIELDS if state.get(k) is not None}
    if not entry.get("lessonId"):
        return
    rest = [e for e in recent() if e.get("lessonId") != entry["lessonId"]]
    _write_atomic(_recent_path(), ([entry] + rest)[:RECENT_MAX])


# ---------------------------------------------------------------- finished lessons (prerequisite evidence)
HISTORY_MAX = 50
_STOP = {"a", "an", "the", "and", "or", "of", "in", "on", "to", "for", "with", "your", "how", "what", "basic", "intro",
         "introduction", "using", "use", "simple", "first", "write", "build", "make", "create", "add"}


def _history() -> Path:
    return state_dir() / "history.json"  # not a graph-*.json file: clear() never removes it


def completed() -> list[dict]:
    """Lessons finished on this Mac, oldest first: {lessonId, title, covered: [phrases], finishedAt}."""
    data = _read(_history())
    return [e for e in data if isinstance(e, dict) and e.get("lessonId")] if isinstance(data, list) else []


def lesson_result(graph: dict, skipped: set[str] | frozenset[str] | list[str] = frozenset()) -> dict:
    """{passed, skipped, total} for a finished lesson: every step counts once, a skipped step is a skip, never a pass
    (BUILD-PLAN E3 / A8: the completion and the Progress window count skips honestly)."""
    ids = [st.get("id") for st in graph.get("steps") or [] if isinstance(st, dict) and st.get("id")]
    skip = set(skipped or ())
    n_skipped = sum(1 for i in ids if i in skip)
    return {"passed": len(ids) - n_skipped, "skipped": n_skipped, "total": len(ids)}


def _skill_map_for(graph: dict, skipped: set[str] | frozenset[str]) -> dict | None:
    """The lesson's skill map from the steps it passed / skipped (server.lesson.skillmap: pure, no model call).
    None when it can't be made: a history entry is never lost over its map."""
    try:
        from server.lesson.skillmap import skill_map

        ids = [st.get("id") for st in graph.get("steps") or [] if isinstance(st, dict) and st.get("id")]
        return skill_map(graph, {"passed": [i for i in ids if i not in skipped], "skipped": [i for i in ids if i in skipped]})
    except Exception as e:  # noqa: BLE001
        log.warning("no skill map for the finished lesson: %s", e)
        return None


def record_completed(graph: dict, skipped: set[str] | frozenset[str] = frozenset(), *, skill_map: dict | None = None,
                     result: dict | None = None) -> dict | None:
    """The lesson's last step passed: remember what it covered (title, goal, concept titles, the steps the learner
    passed; skipped steps don't count) so a later lesson can mark its prerequisites passed.
    v2 (BUILD-PLAN E3): the entry also keeps the lesson's `skillMap` (the SkillMap its completion card drew; made from
    the passed / skipped steps when not given) and `result` {passed, skipped, total}, which the Progress window
    (server.sessions.progress) reads. Nothing is invented: no map when none could be made."""
    les = graph.get("lesson") or {}
    skipped = frozenset(skipped or ())
    passed = [st for st in graph.get("steps") or [] if isinstance(st, dict) and st.get("id") not in skipped]
    if not les.get("id") or not passed:
        return None
    covered = [les.get("title"), les.get("goal")] + [p.get("title") for p in les.get("primer") or [] if isinstance(p, dict)]
    covered += [st.get(k) for st in passed for k in ("title", "what")]
    entry = {"lessonId": les["id"], "title": les.get("title") or "a lesson",
             "covered": [c.strip() for c in covered if isinstance(c, str) and c.strip()], "finishedAt": time.time()}
    smap = skill_map if isinstance(skill_map, dict) else _skill_map_for(graph, skipped)
    before = next((e for e in reversed(completed()) if e.get("lessonId") == entry["lessonId"]), None)
    # G4: a replay never lowers a skill. Only the PREVIOUS run's stored map counts (an earlier run's own _prevMap when
    # its card never came); the card's map (attach_completion) is raised against the same, never against this one.
    prev = (before.get("_prevMap") or before.get("skillMap")) if before else None
    prev = prev if isinstance(prev, dict) else None
    smap = keep_best(prev, smap)
    if smap:
        entry["skillMap"] = smap
    if prev:
        entry["_prevMap"] = prev  # private: read by attach_completion, dropped there
    entry["result"] = _clean_result(result) or lesson_result(graph, skipped)
    _write_atomic(_history(), ([e for e in completed() if e["lessonId"] != entry["lessonId"]] + [entry])[-HISTORY_MAX:])
    return entry


def finished_rows() -> list[dict]:
    """completed() without the entries the learner un-marked (lesson menu "Mark as not done"): what Library, Progress and
    plans show as finished. The skill tree, reviews and prerequisites keep reading completed(): a mark never changes them."""
    return [e for e in completed() if not e.get("unmarked")]


def mark_finished(lesson_id: str, title: str, done: bool) -> bool:
    """Nov 28 (lesson menu v2): the learner's own done / not done on a lesson. Never a counted pass: a manual entry has no
    skillMap, no result and covers nothing, so skills, reviews, prerequisites and bon stay as they were.
    done: an un-marked real finish comes back as it was; a lesson never finished gets a manual entry ({manual: true}).
    not done: a manual entry goes; a real finish stays in the history (its skill map is the learner's) with unmarked: true.
    A real finish later (record_completed) replaces either. True when the history changed."""
    if not isinstance(lesson_id, str) or not lesson_id:
        return False
    rows = completed()
    mine = [e for e in rows if e.get("lessonId") == lesson_id]
    changed = False
    if done:
        for e in mine:
            if e.pop("unmarked", None) is not None:
                changed = True
        if not mine:
            rows.append({"lessonId": lesson_id, "title": (title or "a lesson")[:200], "covered": [],
                         "finishedAt": time.time(), "manual": True})
            changed = True
    else:
        keep = []
        for e in rows:
            if e.get("lessonId") != lesson_id:
                keep.append(e)
            elif e.get("manual"):
                changed = True
            else:
                if not e.get("unmarked"):
                    e["unmarked"] = True
                    changed = True
                keep.append(e)
        rows = keep
    if changed:
        while len(rows) > HISTORY_MAX:  # a manual mark never pushes a real finish out: the oldest manual one goes first
            i = next((k for k, e in enumerate(rows) if e.get("manual")), 0)
            rows.pop(i)
        _write_atomic(_history(), rows)
    return changed


_MAP_RANK = {"next": 0, "learning": 1, "mastered": 2}


def keep_best(old: Any, new: Any) -> dict | None:
    """Nov 28 (G4): the history keeps one entry per lesson, so a replay's skill map (say an assisted run: "learning")
    used to replace the earlier one (8 skills "mastered") and Skills dropped to 0 of 13. The new map, with each node
    raised to the best state the earlier map of the same lesson had (by label, any case). Nothing else changes."""
    if not isinstance(new, dict):
        return old if isinstance(old, dict) else None
    if not isinstance(old, dict) or (old.get("track") or "").lower() != (new.get("track") or "").lower():
        return new
    best = {str(n.get("label") or "").lower(): n.get("state") for n in old.get("nodes") or [] if isinstance(n, dict)}
    nodes = []
    raised = False
    for n in new.get("nodes") or []:
        if isinstance(n, dict):
            had = best.get(str(n.get("label") or "").lower())
            if _MAP_RANK.get(had, -1) > _MAP_RANK.get(n.get("state"), -1):
                n = {**n, "state": had}
                raised = True
        nodes.append(n)
    out = {**new, "nodes": nodes}
    if raised and isinstance(new.get("headline"), str):  # the tally follows the raised states ("8 mastered, 5 up next")
        words = (("mastered", "mastered"), ("learning", "learning"), ("next", "up next"))
        counts = [(sum(isinstance(n, dict) and n.get("state") == s for n in nodes), w) for s, w in words]
        tally = ", ".join(f"{c} {w}" for c, w in counts if c)
        out["headline"] = re.sub(r"\d+ (?:mastered|learning|up next)(?:, \d+ (?:mastered|learning|up next))*", tally,
                                 new["headline"], count=1)
    return out


def _clean_result(result: Any) -> dict | None:
    """{passed, skipped, total} (+ minutes when known) with whole, non-negative counts; None when it isn't one."""
    if not isinstance(result, dict):
        return None
    out = {}
    for k in ("passed", "skipped", "total", "minutes"):
        v = result.get(k)
        if isinstance(v, int) and not isinstance(v, bool) and v >= 0:
            out[k] = v
    return out if all(k in out for k in ("passed", "skipped", "total")) else None


def attach_completion(lesson_id: str | None, skill_map: dict | None = None, result: dict | None = None) -> bool:
    """The completion card went out: put the skill map it drew (assisted steps shown as practiced, its proof in the
    headline) and its result on the lesson's newest history entry, so the Progress window shows exactly what the card
    did. Only an entry finished in the last hour is updated (never an older run of the same lesson). -> updated."""
    if not lesson_id or not (isinstance(skill_map, dict) or isinstance(result, dict)):
        return False
    rows = completed()
    for e in reversed(rows):
        if e.get("lessonId") != lesson_id:
            continue
        t = e.get("finishedAt")
        if not isinstance(t, (int, float)) or time.time() - t > 3600:
            return False
        if isinstance(skill_map, dict) and skill_map:
            # the card's map, raised only to the previous run's (never to the map record_completed computed: it
            # counts assisted steps as passed, so a first run would read 8 of 13 while its card said 1 of 13)
            e["skillMap"] = keep_best(e.get("_prevMap"), skill_map)
            e.pop("_prevMap", None)
        if (r := _clean_result(result)) is not None:
            e["result"] = r
        _write_atomic(_history(), rows)
        return True
    return False


def _stems(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z0-9]+", (text or "").lower()):
        if w.endswith("ies") and len(w) > 4:
            w = w[:-3] + "y"
        elif w.endswith("sses"):
            w = w[:-2]
        elif w.endswith("s") and not w.endswith("ss") and len(w) > 3:
            w = w[:-1]
        if len(w) >= 2 and w not in _STOP:
            out.add(w)
    return out


def _lesson_name(title: str) -> str:
    t = re.sub(r"^(build|make|create|write|code)\s+(a|an|the|your)?\s*", "", (title or "").strip(), flags=re.I)
    return t[:1].upper() + t[1:] if t else "an earlier lesson"


def prerequisite_status(prereqs: list[dict], lesson_id: str | None = None) -> list[dict]:
    """Each prerequisite with status "passed" + evidence ("Passed in Python Calculator") when a finished lesson (not
    this one) covered every word of its title, else "unknown". New dicts; the input is not changed.
    E23: after the finished lessons, the steps passed so far in unfinished ones (mastery.py): a `def` passed in the
    weather lesson makes the dice lesson's "Python functions" read "Passed in Weather CLI"."""
    from . import mastery

    rows = list(reversed(completed())) + mastery.entries()  # each newest first; a finished lesson is the better evidence
    done = [(e, _stems(" ".join(e.get("covered") or []))) for e in rows if e.get("lessonId") != lesson_id]
    out = []
    for p in prereqs:
        if not isinstance(p, dict):
            continue
        q = {k: v for k, v in p.items() if k != "evidence"}
        q["status"] = "unknown"
        need = _stems(p.get("title") or "")
        hit = next((e for e, have in done if need and need <= have), None)  # newest first
        if hit is not None:
            q["status"], q["evidence"] = "passed", f"Passed in {_lesson_name(hit.get('title') or '')}"
        out.append(q)
    return out

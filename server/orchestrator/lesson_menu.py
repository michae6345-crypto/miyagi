"""Nov 28 (lesson menu): the "..." menu on a lesson card. Testers found starting a lesson over, or dropping one, hard.

    library.reset {id?, lessonId?}  -> library (+ plans when a plan lesson links it)   start one lesson over at step 1
    library.remove {id}             -> library                                         take a cached lesson off the list
    library.restore {id}            -> library                                         the Undo after a remove (v2)
    library.open_folder {id?, lessonId?} -> library                                    the lesson's folder in VS Code (v2)
    library.mark {id?, lessonId?, done} -> library + progress (+ plans when linked)    the learner's own done mark (v2)

The blocking file work lives here (run it in a thread); orchestrator/main.py ends a running lesson first and replies.
Nothing is ever deleted: the learner's files are set aside (the curated lesson's nn.py under <lessons root>/.miyagi-state/
attempts/, any other lesson's files under <folder>/.miyagi-previous/<time>/), a removed lesson's cache file moves to the
sibling <cache>-removed folder. Skills, bon, proofs and finished-lesson history are the learner's and stay.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

log = logging.getLogger("lesson_menu")

UNKNOWN = "That lesson isn't on this Mac any more."


def forget_place(lesson_id: str, *, keep_current: bool = False) -> bool:
    """Drop the lesson's save (current.json, when it is this lesson) and its recent.json entry, so the library shows no
    Continue row for it and the next start begins at step 1 with no resume card. keep_current: leave current.json (the
    lesson is running and saves itself). True when something went."""
    from server.sessions import store

    dropped = False
    try:
        saved = store.load()
        if not keep_current and saved is not None and saved.get("lessonId") == lesson_id:
            store.clear()
            dropped = True
        rows = store.recent()
        rest = [r for r in rows if r.get("lessonId") != lesson_id]
        if len(rest) != len(rows):
            store._write_atomic(store._recent_path(), rest)
            dropped = True
    except Exception:  # noqa: BLE001 - a bad state file never breaks the menu
        log.exception("lesson menu: could not drop the saved place of %s", lesson_id)
    return dropped


def restart_place(lesson_id: str, graph: dict | None = None) -> bool:
    """Nov 28 (G4): Restart from step 1 keeps the lesson in Recent. Its save (current.json) goes, so nothing resumes a
    later step; its place stays on the recent list moved back to step 1 (stepIndex 0, now), so the Library's Continue
    row and the sidebar's Recent keep it. A lesson with no place at all gets none. True when a row was written."""
    import time

    from server.sessions import store

    try:
        saved = store.load()
        cur = saved if saved is not None and saved.get("lessonId") == lesson_id else None
        if cur is not None:
            store.clear()
        src = cur or next((r for r in store.recent() if r.get("lessonId") == lesson_id), None)
        if src is None:
            return False
        steps = [s for s in ((graph or {}).get("steps") or []) if isinstance(s, dict)]
        row = {k: src.get(k) for k in store.RECENT_FIELDS if src.get(k) is not None}
        row.update({"lessonId": lesson_id, "stepIndex": 0, "lastActiveAt": time.time()})
        if steps:
            row["stepCount"] = len(steps)
            if isinstance(steps[0].get("title"), str):
                row["stepTitle"] = steps[0]["title"][:200]
        else:
            row.pop("stepTitle", None)
        if not row.get("title"):
            row["title"] = lesson_title(graph, "Lesson")
        store.remember(row)
        return True
    except Exception:  # noqa: BLE001 - a bad state file never breaks the menu
        log.exception("lesson menu: could not keep the place of %s", lesson_id)
        return False


def saved_graph(lesson_id: str) -> dict | None:
    """The saved lesson's own graph, when current.json is this lesson (a lesson not in the library)."""
    from server.sessions import store

    try:
        saved = store.load()
        if saved is not None and saved.get("lessonId") == lesson_id:
            return store.load_graph(saved)
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: could not read the saved lesson")
    return None


def known(lesson_id: str) -> bool:
    """A lesson this Mac has a place for (current.json or recent.json), library or not."""
    from server.sessions import store

    try:
        saved = store.load()
        if saved is not None and saved.get("lessonId") == lesson_id:
            return True
        return any(r.get("lessonId") == lesson_id for r in store.recent())
    except Exception:  # noqa: BLE001
        return False


def set_aside_files(graph: dict | None) -> str | None:
    """Put the learner's files in the lesson's own folder aside so the next start begins clean. The curated lesson:
    forget_saved + prepare_folder(fresh=True) (the clean nn.py back, the last attempt in .miyagi-state/attempts). Any
    other lesson: workspace.set_aside_previous on its own folder (moved to .miyagi-previous/<time>/; the starter files and
    .venv stay). Never a folder that is not the lesson's own. Returns where the files went (or the folder), else None."""
    if not isinstance(graph, dict):
        return None
    from . import curated
    from . import workspace as wsmod

    try:
        if curated.is_curated(graph):
            curated.forget_saved(graph)
            return curated.prepare_folder(graph, fresh=True)
        folder = wsmod.lesson_folder(graph)
        if not folder or not Path(folder).is_dir():
            return None
        return wsmod.set_aside_previous(folder, graph)
    except Exception:  # noqa: BLE001 - the save is dropped either way: the next start is step 1
        log.exception("lesson menu: could not set the learner's files aside")
        return None


def plan_links(library_id: str | None, lesson_id: str | None) -> bool:
    """A plan lesson started as this lesson (plans.json started.<i>.libraryId / lessonId): its plan card changes."""
    try:
        from server.plans import progress as plans_progress

        for rec in plans_progress._load()["plans"].values():
            started = rec.get("started") if isinstance(rec.get("started"), dict) else {}
            for ent in started.values():
                if isinstance(ent, dict) and ((library_id and ent.get("libraryId") == library_id)
                                              or (lesson_id and ent.get("lessonId") == lesson_id)):
                    return True
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: could not read the plans")
    return False


def resolve(library_mod: Any, lid: str | None, lesson_id: str | None) -> tuple[str | None, str | None, dict | None]:
    """(library id, engine lesson id, the cached graph) from either id. Blocking."""
    graph = library_mod.load_graph(lid) if lid and library_mod is not None else None
    if graph is not None and not lesson_id:
        les = (graph.get("lesson") or {}).get("id")
        lesson_id = les if isinstance(les, str) and les else None
    if lid is None and lesson_id and library_mod is not None:
        lid = library_mod.index_by_lesson_id().get(lesson_id)
        graph = library_mod.load_graph(lid) if lid else None
    return lid, lesson_id, graph


KEPT = "This lesson stays in your library. Reset it to start over."


def keeps_in_library(graph: dict | None) -> bool:
    """library.remove leaves the curated NN lesson in place: it is the demo and first-run lesson (an Undo needs the
    toast still up, so the demo lesson is never one press from gone). Reset still works on it."""
    from . import curated

    return curated.is_curated(graph)


# ------------------------------------------------------------------------------------------------ lesson menu v2
NOT_OPENED = "VS Code didn't open. Try again."


def curated_folder(graph: dict) -> str | None:
    """The curated lesson's folder by curated.prepare_folder's rule, made if missing, but never its nn.py reset (only
    an empty one gets the starter, as a first start would). Blocking."""
    import os

    from . import config, curated

    try:
        if os.environ.get("TUT_WORKDIR"):
            folder = Path(config.default_workdir())
        else:
            from server.workspace import paths

            folder = paths.lessons_root() / paths.folder_name(graph)
        folder = folder.expanduser().resolve()
        folder.mkdir(parents=True, exist_ok=True)
        p = folder / curated.FILE
        if not p.exists():
            p.write_text(curated._starter(), encoding="utf-8")
        return str(folder)
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: no folder for the curated lesson")
        return None


def saved_folder(lesson_id: str | None) -> str | None:
    """The folder of the learner's save of this lesson (current.json or recent.json), when it is still there."""
    from server.sessions import store

    try:
        saved = store.saved_for(lesson_id)
        if saved is None:
            cur = store.load()
            saved = cur if cur is not None and cur.get("lessonId") == lesson_id else None
        folder = (saved or {}).get("workdir")
        return str(folder) if folder and Path(folder).is_dir() else None
    except Exception:  # noqa: BLE001
        return None


def open_in_vscode(folder: str) -> bool:
    """Open `folder` in VS Code, frontmost, with no window arranging (server.workspace.editor: VS Code only). Tests
    patch server.workspace.editor.open_editor: nothing here ever opens a real window in a test. Blocking."""
    from server.workspace import editor

    try:
        return bool(editor.open_editor(folder, arrange_windows=False))
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: could not open %s", folder)
        return False


def lesson_title(graph: dict | None, fallback: str = "a lesson") -> str:
    les = (graph or {}).get("lesson") or {}
    t = les.get("title") or les.get("goal")
    return str(t)[:200] if isinstance(t, str) and t.strip() else fallback


def mark(lesson_id: str, title: str, done: bool) -> bool:
    """The learner's done / not done (sessions.store.mark_finished: never a counted pass). Blocking."""
    from server.sessions import store

    try:
        return store.mark_finished(lesson_id, title, done)
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: could not mark %s", lesson_id)
        return False


def mark_plans(library_id: str | None, lesson_id: str | None, done: bool) -> bool:
    """Every plan lesson started as this lesson gets the same mark (plans.progress.mark_done, the plan card's own).
    True when one did. Blocking."""
    hit = False
    try:
        from server.plans import progress as plans_progress

        for key, rec in list(plans_progress._load()["plans"].items()):
            started = rec.get("started") if isinstance(rec.get("started"), dict) else {}
            for k, ent in started.items():
                if not isinstance(ent, dict):
                    continue
                if (library_id and ent.get("libraryId") == library_id) or (lesson_id and ent.get("lessonId") == lesson_id):
                    try:
                        index = int(k)
                    except (TypeError, ValueError):
                        continue
                    if plans_progress.mark_done(key, index, done) is not None:
                        hit = True
    except Exception:  # noqa: BLE001
        log.exception("lesson menu: could not mark the plan lessons")
    return hit

"""step.started.lineNotes: what each line of a code step does (server/lesson/linenotes.py writes and validates them).

Sent when the learner wants them: their own choice (config.keys.lineNotes, kept on the session as `line_notes_pref`),
else on, except when they replay a lesson they already finished (Eyuel, Dec 7: redoing a lesson he knows, he does not
want the comments again). Whether the lesson was finished is read once, when its first step starts, so finishing it
now does not switch the notes off for the steps still to come.
"""
from __future__ import annotations

from typing import Any

from server.lesson import linenotes


def replaying(session: Any) -> bool:
    """This lesson was already finished on this Mac when this run began (sessions.store history; never for a Demo take)."""
    graph = getattr(session, "graph", None) or {}
    lid = (graph.get("lesson") or {}).get("id")
    cached = getattr(session, "_line_notes_replay", None)
    if cached is not None and cached[0] == lid:
        return cached[1]
    try:
        from server.sessions import store

        done = bool(lid) and store.finished_before(lid)
    except Exception:  # noqa: BLE001  a history that can't be read is "not finished": the notes stay on
        done = False
    session._line_notes_replay = (lid, done)
    return done


def for_step(session: Any, step: dict) -> list[dict]:
    """The notes to send with this step (already valid for its code), or []."""
    if not step.get("lineNotes") or not linenotes.learner_wants(getattr(session, "line_notes_pref", None), replaying(session)):
        return []
    return linenotes.clean_line_notes(step["lineNotes"], step.get("code"))

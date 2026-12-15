"""Line notes: a short plain-English note for each meaningful line of a code step ("Eyuel, Dec 7: the lessons don't
explain line by line what you're writing").

A step carries `lineNotes: [{line, note}]` next to its `code`. The model writes them with the step (textlesson's
STEP_SCHEMA); `clean_line_notes` keeps only the ones that are safe to show: the note's `line` must be a line of the
step's own code (whitespace ignored), the note short (<= 12 words), one per line, in the code's order. A note that
fails is dropped, never the step. Nothing here calls a model.

    clean_line_notes(raw, code)       -> the valid notes (maybe [])
    apply_to_step(step)               validate step["lineNotes"] against step["code"] in place (drops the key when empty)
    learner_wants(pref, replay)       the learner's choice, or the default (on; off when replaying a finished lesson)
"""
from __future__ import annotations

import re

MAX_WORDS = 12  # a note is one short sentence
MAX_CHARS = 90
MAX_NOTES = 30  # a step's code is a few lines to a screenful; more notes than that is noise

LINE_NOTES_RULE = (
    "- lineNotes (code steps only; [] for a run step): one pair of `line` and `note` for each MEANINGFUL line of `code`, in order. "
    "`line` is that line copied exactly from `code`. `note` says in plain words what THIS line does, <= 12 words, "
    "using the learner's real names from the code (\"`W1` starts as small random numbers\"), never what the "
    "language does in general. Skip blank lines, comments, a lone bracket and `pass`; a few lines may share one note's "
    "line (give the first). No jargon the lesson has not taught, no emoji."
)


def _norm(line: str) -> str:
    return re.sub(r"\s+", "", line or "")


def _meaningful(line: str) -> bool:
    s = line.strip()
    return bool(s) and not s.startswith("#") and not re.fullmatch(r"[\[\]{}()),:;]+", s)


def clean_line_notes(raw: object, code: str | None) -> list[dict]:
    """The notes of `raw` ([{line, note}], from the model or a file) that belong to `code`: each `line` is a meaningful
    line of the code (compared without whitespace), each `note` a non-empty single line of <= 12 words, one per code
    line, in the code's order. Anything else is dropped. The `line` kept is the code's own text, stripped."""
    if not isinstance(raw, list):
        return []
    lines = {}
    for pos, ln in enumerate(str(code or "").splitlines()):
        key = _norm(ln)
        if key and _meaningful(ln):
            lines.setdefault(key, (pos, ln.strip()))
    got: dict[int, dict] = {}
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("line"), str) or not isinstance(item.get("note"), str):
            continue
        hit = lines.get(_norm(item["line"]))
        note = " ".join(item["note"].split())
        if hit is None or hit[0] in got or not note or len(note) > MAX_CHARS or len(note.split()) > MAX_WORDS:
            continue
        got[hit[0]] = {"line": hit[1], "note": note}
    return [got[p] for p in sorted(got)][:MAX_NOTES]


def apply_to_step(step: dict) -> dict:
    """step["lineNotes"] kept only where valid for step["code"]; the key goes when nothing is left (or the step runs a
    command: its `code` is the command, not code to understand line by line)."""
    code = (step.get("code") or "").strip()
    is_run = step.get("kind") == "run" or (bool(code) and code == (step.get("run_command") or "").strip())
    notes = [] if is_run else clean_line_notes(step.get("lineNotes"), code)
    if notes:
        step["lineNotes"] = notes
    else:
        step.pop("lineNotes", None)
    return step


def learner_wants(pref: bool | None, replay: bool) -> bool:
    """Whether to send the notes. pref True / False is the learner's own choice; None (never chosen) is on, except when
    they replay a lesson they already finished: they know what each line does, so it is off."""
    if pref is not None:
        return bool(pref)
    return not replay

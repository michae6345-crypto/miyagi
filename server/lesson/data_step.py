"""The step that loads a course's data is never left out of a lesson (MIC-174).

Luke Barousse's "SQL for Data Analytics" (7mz73uXD9DA) builds tables, then loads the job postings CSV files into them,
and every later query reads those rows. The lesson built on Dec 16 had no step for the load, so a learner's first
query returned nothing. The segment prompt now asks for a data step, and this is the deterministic backstop: when the
video loads data and no step says so, a step is added at that moment (or the step that holds the moment is split).

Only for data lessons (the video talks about SQL, tables or a database), so a Python video that merely mentions a
CSV file is left alone. No model call."""

from __future__ import annotations

import re

from .transcript import _mmss, parse_ts

# the narration (auto-captions: lower case, no punctuation) or a chapter title saying data is loaded into tables
_LOAD_SPOKEN = re.compile(
    r"\\?copy\b[^.]{0,60}\b(from|csv)\b"
    r"|\b(load|loading|import|importing|insert|inserting)\b[^.]{0,30}\b(the |our |all the |this )?"
    r"(csv|data\s*set|dataset|data|job postings?|rows)\b(?![-\s]*types?\b)"
    r"|\bcsv\s+files?\b[^.]{0,40}\b(into|tables?)\b",
    re.I)
_LOAD_CHAPTER = re.compile(r"\b(load|loading|import|importing)\b.*\b(data|csv|tables?)\b|\b(data|csv)\b.*\b(load|import)", re.I)
_DATA_LESSON = re.compile(r"\b(sql|postgres(ql)?|psql|sqlite|mysql|database|create\s+table)\b", re.I)
_STEP_LOADS = re.compile(r"\b(load|loads|loading|import|imports|importing|\\?copy)\b|\bcsv\b", re.I)

MIN_HALF_S = 60.0  # a step is split at the load moment only when both halves keep at least this much video
STEP_S = 180.0  # an added step's length when the next step is far away
TITLE = "Load the course data"
INSTRUCTIONS = ("Get the CSV files the video uses (it says where to find them) and load them into the tables you made, "
                "the way the video does. Later queries read these rows.")


def _text(step: dict) -> str:
    return " ".join(str(step.get(k) or "") for k in ("title", "instructions", "code"))


def load_moment(info: dict) -> float | None:
    """When the video loads its data: a chapter titled that way, else the first narration line saying so. None when
    it is not a data lesson or never loads data."""
    lines = info.get("transcript") or []
    head = " ".join([str(info.get("title") or "")] + [str(c.get("title") or "") for c in info.get("chapters") or []])
    if not _DATA_LESSON.search(head) and not any(_DATA_LESSON.search(str(ln.get("text") or "")) for ln in lines):
        return None
    for c in info.get("chapters") or []:
        if _LOAD_CHAPTER.search(str(c.get("title") or "")) and isinstance(c.get("t"), (int, float)):
            return float(c["t"])
    for ln in lines:
        if _LOAD_SPOKEN.search(str(ln.get("text") or "")) and isinstance(ln.get("t"), (int, float)):
            return float(ln["t"])
    return None


def ensure(steps: list[dict], info: dict) -> list[dict]:
    """`steps` (the segment call's list: start/end MM:SS, title, instructions) with a data-loading step when the video
    loads data and no step mentions it. Never reorders or drops a step; times stay in order with no overlap."""
    if not steps or any(_STEP_LOADS.search(_text(s)) for s in steps):
        return steps
    t = load_moment(info)
    if t is None:
        return steps
    out = [dict(s) for s in steps]
    spans = [(parse_ts(s.get("start")), parse_ts(s.get("end"))) for s in out]
    if any(a is None or b is None for a, b in spans):
        return steps
    new = {"title": TITLE, "instructions": INSTRUCTIONS}
    for k, (a, b) in enumerate(spans):
        if a <= t < b:  # inside a step: split it there, when both halves stay real steps
            if t - a >= MIN_HALF_S and b - t >= MIN_HALF_S:
                out[k]["end"] = _mmss(t)
                out.insert(k + 1, {**new, "start": _mmss(t), "end": _mmss(b)})
            else:  # too close to an edge: the step itself says it, so its detail call writes the load's checks
                out[k]["instructions"] = (str(out[k].get("instructions") or "").rstrip() + " Then load the CSV files"
                                          " into the tables, as the video does.").strip()
            return out
    k = next((i for i, (a, _b) in enumerate(spans) if a > t), len(out))  # in a gap (or after the last step)
    nxt = spans[k][0] if k < len(spans) else t + STEP_S
    end = min(nxt, t + STEP_S)
    if end - t < 20:  # no room before the next step: that step says it instead
        if k < len(out):
            out[k]["instructions"] = ("First load the CSV files into the tables, as the video does. "
                                      + str(out[k].get("instructions") or "")).strip()
        return out
    out.insert(k, {**new, "start": _mmss(t), "end": _mmss(end)})
    return out

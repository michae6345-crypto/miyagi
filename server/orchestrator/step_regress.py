"""A passed step whose code the learner then deletes (beta tester Eyuel, Dec 7: "Now it says 'Step done' as I typed the
last piece of code. If I deleted that code, it doesn't matter. The step is already done.").

    observe(s, type_, payload)   every outgoing step.passed: remembers the steps this lesson passed (skips are not)
    check(s, trigger)            evaluate() on a file save / Check: when most of a passed step's code lines are gone from
                                 its file, ONE neutral card + `step.reopened` {stepId} (the app shows it as not done);
                                 when the code is back, a quiet `step.passed` {already: true}
    reopened(s)                  step ids currently reopened: the lesson is not finished while any is
    reset(s)                     a new lesson

No model call. Code lines are matched like session._code_progress: whitespace squashed, `#` comment lines ignored, the
file read from VS Code's unsaved buffer when the companion has it, else the disk. A line counts as present when its
squashed text is in the file, or one file line is nearly it (a few characters changed is an edit, not a deletion).
Only lesson code steps of a code lesson: never run-command, setup, notebook or app (Blender) lessons.
"""

from __future__ import annotations

import difflib
import logging
import re
from pathlib import Path
from typing import Any

log = logging.getLogger("orchestrator.step_regress")

GONE = 0.5  # fewer than this share of the step's lines still in the file: the code is gone
BACK = 0.8  # at least this share again: it is back (the gap keeps a half-restored file from flapping)
NEAR = 0.8  # a file line this similar to a step line is that line, edited a little
THROTTLE_S = 1.0  # a file event cheaper than this since the last look is skipped (a Check always looks)
MAX_FILE = 200_000  # a bigger file is not read
MAX_LINES = 400  # fuzzy matching looks at this many file lines at most


def _state(s: Any) -> dict:
    st = getattr(s, "_regress", None)
    if st is None:
        st = s._regress = {"passed": {}, "open": [], "last_t": None}
    return st


def reset(s: Any) -> None:
    s._regress = {"passed": {}, "open": [], "last_t": None}


def reopened(s: Any) -> list[str]:
    return list((getattr(s, "_regress", None) or {}).get("open") or [])


def observe(s: Any, type_: str, payload: dict | None) -> None:
    """Called for every outgoing event: a counted pass is remembered, a skip forgotten."""
    if type_ != "step.passed" or not payload or not payload.get("stepId"):
        return
    st, sid = _state(s), payload["stepId"]
    if payload.get("skipped"):
        st["passed"].pop(sid, None)
        return
    st["passed"][sid] = True
    if sid in st["open"]:
        st["open"].remove(sid)  # the engine passed it again (Back, then a save)


def _sq(t: str) -> str:
    return re.sub(r"\s+", "", t)


def _code_lines(step: dict) -> list[str]:
    """The step's non-comment code lines, squashed; one- or two-character lines (`)`, `pass`-like) say nothing."""
    out = [_sq(ln) for ln in (step.get("code") or "").splitlines() if ln.strip() and not ln.strip().startswith("#")]
    return [x for x in out if len(x) > 2]


def _eligible(s: Any, step: dict) -> str | None:
    """The step's file when this step is a plain code step we may watch, else None."""
    if step.get("setup") or not (step.get("code") or "").strip():
        return None
    if s._run_command(step):
        return None
    f = (s._step_file(step) or "").strip()
    if not f or not s._real_file(f) or f.lower().endswith(".ipynb"):
        return None
    return f


def _read(s: Any, file: str) -> str | None:
    """The file's text now: VS Code's unsaved buffer when it has one, else the disk. None: not readable (no signal)."""
    from . import workspace as wsmod

    p = wsmod.resolve_file(s.workdir, file)
    if p is None:
        return None
    try:
        unsaved = s._unsaved_texts([p])[0]
        if unsaved is not None:
            return unsaved
        if not p.is_file() or p.stat().st_size > MAX_FILE:
            return None
        return p.read_text(errors="replace")
    except OSError:
        return None


def share(step: dict, text: str, lines: list[str] | None = None) -> float | None:
    """The share (0..1) of the step's code lines still in `text`; None when the step has no usable line."""
    want = lines if lines is not None else _code_lines(step)
    if not want:
        return None
    file_lines = [_sq(ln) for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    flat = "".join(file_lines)
    near = [ln for ln in file_lines if len(ln) > 2][:MAX_LINES]

    def has(w: str) -> bool:
        if w in flat:
            return True
        for ln in near:
            sm = difflib.SequenceMatcher(None, w, ln, autojunk=False)
            if sm.real_quick_ratio() >= NEAR and sm.quick_ratio() >= NEAR and sm.ratio() >= NEAR:
                return True
        return False

    return sum(1 for w in want if has(w)) / len(want)


async def check(s: Any, trigger: str) -> None:
    """evaluate()'s cheap look (file / check triggers only). Never raises."""
    try:
        await _check(s, trigger)
    except Exception:  # noqa: BLE001 - a missed regression must never cost the evaluation
        log.exception("step_regress failed")


async def _check(s: Any, trigger: str) -> None:
    if trigger not in ("file", "check"):
        return
    st = getattr(s, "_regress", None)
    if not st or not st["passed"]:
        return
    if (not s.lesson_mode or s.notebook_lesson or s.graph is None or s.phase not in ("active", "done")
            or s.awaiting_resume or s.awaiting_start):
        return
    from . import onscreen_coach

    if onscreen_coach.is_app_lesson(s):
        return
    now = s.clock()
    if trigger == "file":
        if st["last_t"] is not None and now - st["last_t"] < THROTTLE_S:
            return
        if s.typing():
            return  # mid-typing: the next save looks (the code of a passed step is not what they are typing now)
    st["last_t"] = now
    texts: dict[str, str | None] = {}
    for i, step in enumerate(s.steps):
        sid = step.get("id")
        if sid not in st["passed"] or sid in (getattr(s, "skipped_steps", None) or ()):
            continue
        file = _eligible(s, step)
        if file is None:
            continue
        if file not in texts:
            texts[file] = _read(s, file)
        text = texts[file]
        frac = None if text is None else share(step, text)
        if frac is None:
            continue
        if sid in st["open"]:
            if frac >= BACK:
                await _restore(s, st, sid)
        elif frac < GONE:
            await _reopen(s, st, sid, i, file)
            return  # one at a time: the next look handles another


async def _reopen(s: Any, st: dict, sid: str, i: int, file: str) -> None:
    st["open"].append(sid)
    n = i + 1
    log.info("step %d (%s): its code is gone from %s: reopened", n, sid, file)
    await s.emit("step.reopened", {"stepId": sid})
    cur = s.step or {}
    await s._emit_card({"stepId": cur.get("id") or sid, "kind": "step", "title": f"Step {n}'s code is gone",
                        "body": f"It was in {Path(file).name}. Put it back, or go back to step {n}."}, window_s=0.0)


async def _restore(s: Any, st: dict, sid: str) -> None:
    st["open"].remove(sid)
    log.info("step %s: its code is back: done again", sid)
    await s.emit("step.passed", {"stepId": sid, "already": True})
    if not st["open"] and s.phase == "done" and s.passed:
        s._spawn_lesson_end()  # the ending waited for it

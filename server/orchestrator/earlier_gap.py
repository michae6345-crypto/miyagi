"""A later step that fails on a line an earlier step typed names that step and, after a few tries, shows the line.

MIC-173 (Luke Barousse, Dec 16, an Intro to Python video lesson): "I was supposed to write two lines and only wrote one.
It didn't flag it until much later, then blocked me from continuing without showing me the right answer. I had to go
all the way back to the beginning to get the line I missed, then go back to paste in results to continue." The step
that types a line now checks it (lesson/coverage.py cover_video_steps). This is the other half: a later step's
"Not yet" (Check) or Hint whose cause is an earlier step's line says so.

    find(s, step, rows)     the earlier step the failure comes from and its lines, else None. Two signals, no model call:
                            a failing check whose pattern matches an earlier step's code and not this step's own
                            (a check on the line it needs), or a NameError on screen / in the last run for a name an
                            earlier step defines.
    card(s, step, gap)      the card for one more try on that gap: the first ANSWER_AFTER tries name the step and the
                            line (with a jump to that step's clip in a video lesson), the next shows the line(s) to
                            copy (card.output). Tries count per step visit and gap, Check and Hint alike.
    hint(s, step)           Hint's answer when a gap is known: True = answered.
"""

from __future__ import annotations

import ast
import logging
import os
import re
from typing import Any

from server.lesson import coverage

log = logging.getLogger("orchestrator.earlier_gap")

ANSWER_AFTER = int(os.environ.get("ORCH_GAP_ANSWER_AFTER", "2"))  # pointer tries before the answer (the 3rd shows it)
NAME_ERROR = re.compile(r"NameError:\s*name\s*['\"‘’]?([A-Za-z_]\w*)['\"‘’]?\s*is not defined")


def _code(st: dict) -> str:
    return (st.get("code") or "") if not st.get("setup") else ""


def _whole(code: str, d: dict) -> str:
    """The source a learner types for definition d: a def's whole block (its key expression is only the return)."""
    if d["kind"] != "def":
        return d["key"]
    try:
        for node in ast.parse(code).body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == d["name"]:
                return ast.get_source_segment(code, node) or d["key"]
    except (SyntaxError, ValueError):
        pass
    return d["key"]


def _gap(steps: list[dict], k: int, defs: list[dict], why: str) -> dict:
    st = steps[k]
    code = _code(st)
    return {"index": k, "stepId": st.get("id"), "title": st.get("title") or "", "why": why,
            "labels": [coverage.label_for(d) for d in defs], "lines": [_whole(code, d) for d in defs]}


def _by_pattern(steps: list[dict], pos: int, step: dict, failing: list[dict]) -> dict | None:
    own = _code(step)
    for c in failing:
        pat = c.get("pattern")
        if not pat or (own and coverage._matches(pat, own)):
            continue  # this step's own line: its usual "Not yet"
        for k in range(pos - 1, -1, -1):  # the nearest earlier step that typed it
            code = _code(steps[k])
            spans = coverage._spans(pat, code) if code.strip() else []
            if not spans:
                continue
            defs = [d for d in coverage.definitions(code, calls=True)
                    if any(min(b, d["end"]) > max(a, d["start"]) for a, b in spans)]
            if not defs:  # not a top-level line (inside a block, not Python): the matched lines themselves
                a, b = spans[0]
                lo, hi = code.rfind("\n", 0, a) + 1, code.find("\n", b)
                text = code[lo:hi if hi >= 0 else len(code)].strip("\n")
                defs = [{"kind": "call", "name": "", "key": text, "value": text}]
            return _gap(steps, k, defs, f"check {c.get('id')}")
    return None


def _error_text(s: Any) -> str:
    parts: list[str] = []
    try:
        for lines in (s._screen_lines() or {}).values():
            parts.extend(str(x) for x in lines or [])
    except Exception:  # noqa: BLE001 - the screen is a bonus here
        pass
    for r in list(getattr(s, "step_runs", None) or [])[-1:]:
        parts.append(str(getattr(r, "output_tail", "") or ""))
    return "\n".join(parts)


def _by_name_error(s: Any, steps: list[dict], pos: int, step: dict) -> dict | None:
    names = list(dict.fromkeys(NAME_ERROR.findall(_error_text(s))))
    if not names:
        return None
    own = {d["name"] for d in coverage.definitions(_code(step)) if d["kind"] in ("def", "assign")}
    for name in names:
        if name in own:
            continue  # this step defines it: its own line
        for k in range(pos):  # the step that first defines it
            code = _code(steps[k])
            defs = [d for d in coverage.definitions(code) if d["kind"] in ("def", "assign") and d["name"] == name]
            if defs:
                return _gap(steps, k, defs[:1], f"NameError {name}")
    return None


def find(s: Any, step: dict | None, rows: list[dict] | None = None) -> dict | None:
    """The earlier step this step's failure comes from (see the module doc), or None."""
    try:
        steps = s.steps
        if step is None or step not in steps:
            return None
        pos = steps.index(step)
        if pos <= 0:
            return None
        rows = rows if rows is not None else [r for r in s.last_results if r.get("status") != "pass"]
        ids = {r.get("checkId") for r in rows if r.get("status") != "pass" and r.get("checkId")}
        failing = [c for c in (step.get("checks") or []) + (step.get("precision_checks") or []) if c.get("id") in ids]
        return _by_pattern(steps, pos, step, failing) or _by_name_error(s, steps, pos, step)
    except Exception:  # noqa: BLE001 - the step's usual Not yet / Hint answers instead
        log.exception("earlier gap lookup failed")
        return None


def _jump(s: Any, k: int) -> dict | None:
    if getattr(s, "lesson_mode", False):
        return None
    seg = s._segment(s.steps[k]) if 0 <= k < len(s.steps) else None
    if not seg:
        return None
    t = float(seg["start"])
    return {"t": t, "label": f"step {k + 1} · {int(t) // 60}:{int(t) % 60:02d}"}


def card(s: Any, step: dict, gap: dict, **extra: Any) -> dict:
    """One more try on `gap`: the pointer, or (past ANSWER_AFTER tries) the line(s) to add. Counts the try."""
    key = (s.step_gen, step.get("id"), gap["stepId"], tuple(gap["lines"]))
    tries = getattr(s, "_gap_tries", None)
    if tries is None or tries.get("gen") != s.step_gen:
        tries = s._gap_tries = {"gen": s.step_gen}
    n = tries[key] = tries.get(key, 0) + 1
    num, title = gap["index"] + 1, gap["title"]
    where = f"step {num}, “{title}”" if title else f"step {num}"
    what = " and ".join(gap["labels"][:3]) or "a line"
    out: dict[str, Any] = {"stepId": step["id"], **extra}
    if n <= ANSWER_AFTER:
        lead = "This comes from" if n == 1 else "Still needed from"
        out.update(kind="answer", title="Not yet", verdict="not_done",
                   body=f"{lead} {where}: {what} isn't in your code. Add it, then check again.",
                   actions=["hint", "check_step", "skip_step"])
        if (vj := _jump(s, gap["index"])) is not None:
            out["videoJump"] = vj
    else:  # never a dead end: the line itself, ready to copy
        many = len(gap["lines"]) > 1
        out.update(kind="answer", title=f"Add this from step {num}",
                   body=(f"{where[0].upper()}{where[1:]} typed {'these lines' if many else 'this line'}. "
                         f"Add {'them' if many else 'it'} above this step's code, then check again."),
                   output="\n".join(gap["lines"]), actions=["check_step", "skip_step"])
    log.info("earlier gap: %s fails on %s's %s (%s), try %d", step.get("id"), gap["stepId"], gap["labels"],
             gap["why"], n)
    return out


async def hint(s: Any, step: dict) -> bool:
    """Hint on a step whose failure is an earlier step's line: the same ladder as Check (a try each). True = answered."""
    gap = find(s, step)
    if gap is None:
        return False
    c = card(s, step, gap)
    if c.get("title") == "Not yet":  # a Hint press: a hint tile, not a judge "Not yet"
        c = {**c, "kind": "hint", "title": f"From step {gap['index'] + 1}", "actions": ["check_step", "skip_step"]}
        c.pop("verdict", None)
    await s._emit_card(c)
    return True

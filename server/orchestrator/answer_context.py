"""What the learner is doing right now, for an answer (answers lane, Dec 6). No model call.

An answer used to see the top 80 lines of the step's file, no run output, no check results and no earlier question,
so a learner at line 150 asking "why does this crash?" got a textbook paragraph. gather() adds, for Explain, a typed
ask and talk to bon:

  code + code_start   the file around the learner's place (VS Code's cursor, else the step's target line), numbered
                      from its real first line; the whole file when it is short
  focus_line          that line
  run                 the last command they ran in VS Code's terminal: command line, exit code, output tail
  failing             this step's checks that do not pass now, with their detail
  history             the last few questions and answers of this lesson, oldest first

    ctx.update(await answer_context.gather(session, step, ctx))
    answer_context.remember(session, question, answer)          # after the answer went out

Every part is best effort: no companion, no file, no history -> that part is simply absent.
"""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from pathlib import Path
from typing import Any

log = logging.getLogger("orchestrator.answer_context")

HISTORY = 3  # question-and-answer pairs an answer sees
ANSWER_CHARS = 400  # each earlier answer, cut
QUESTION_CHARS = 300
STATE_TIMEOUT_S = 0.5  # the companion's /state; a slow one is skipped, never waited for
WINDOW_BEFORE = 40  # lines above the learner's place
WINDOW_LINES = 100  # the most lines an answer sees
FULL_FILE_CHARS = 200_000  # read this much of the step's file before windowing it
RUN_LINES = 15  # the end of the last command's output
_ATTR = "_answer_history"


# ------------------------------------------------------------------ history
def remember(session: Any, question: str | None, answer: str | None, step: dict | None = None) -> None:
    """Keep one question and its answer for the next ones (a follow-up "why?" means the last answer)."""
    a = " ".join(str(answer or "").split())[:ANSWER_CHARS]
    if not a:
        return
    q = " ".join(str(question or "").split())[:QUESTION_CHARS] or "Explain this step."
    hist = session.__dict__.setdefault(_ATTR, deque(maxlen=HISTORY))
    hist.append({"q": q, "a": a, "stepId": (step or {}).get("id")})


def history(session: Any) -> list[dict]:
    """The kept pairs, oldest first: this lesson's only (forget() runs when a lesson starts or ends)."""
    return list(session.__dict__.get(_ATTR) or [])


def forget(session: Any) -> None:
    session.__dict__.pop(_ATTR, None)


# ------------------------------------------------------------------ the learner's place
def window(text: str, focus: int | None, before: int = WINDOW_BEFORE, size: int = WINDOW_LINES) -> tuple[str, int]:
    """(lines, first line number): the whole text when it is short, else `size` lines from `before` above `focus`
    (from the top when there is no focus)."""
    lines = (text or "").splitlines()
    if len(lines) <= size:
        return "\n".join(lines), 1
    start = 0 if not focus else max(0, min(int(focus) - 1 - before, len(lines) - size))
    return "\n".join(lines[start:start + size]), start + 1


async def _state(session: Any) -> dict | None:
    workdir = getattr(session, "workdir", None)
    if not workdir:
        return None
    try:
        from server.workspace import vscode_ext as vx

        return await asyncio.wait_for(asyncio.to_thread(vx.state, folder=workdir), STATE_TIMEOUT_S)
    except Exception:  # noqa: BLE001 - no companion, a slow one: the answer goes without
        log.debug("answer context: no companion state")
        return None


def _same(a: Any, b: Any) -> bool:
    if not a or not b:
        return False
    try:
        return Path(str(a)).resolve() == Path(str(b)).resolve() or Path(str(a)).name == Path(str(b)).name
    except OSError:
        return False


def _focus(session: Any, step: dict, file: str | None, st: dict | None) -> int | None:
    """VS Code's cursor line when the editor shows the step's file, else the step's target line."""
    cur = (st or {}).get("cursor") or {}
    if cur.get("line") and _same(st.get("file"), file):
        return int(cur["line"])
    try:
        from .workspace import target_location

        loc = target_location(session.workdir, step)
    except Exception:  # noqa: BLE001 - a step without targets
        loc = None
    if loc and _same(loc[0], file) and loc[1] > 1:
        return int(loc[1])
    return None


def _run(st: dict | None) -> dict | None:
    cmd = (st or {}).get("lastCommand") or {}
    tail = [str(x) for x in cmd.get("outputTail") or []][-RUN_LINES:]
    if not cmd.get("commandLine") or not tail:
        return None
    return {"command": str(cmd["commandLine"])[:200], "exit": cmd.get("exitCode"), "tail": tail}


def _failing(session: Any, step: dict) -> list[dict]:
    out = []
    for r in getattr(session, "last_results", None) or []:
        if not isinstance(r, dict) or r.get("status") not in ("fail", "error"):
            continue
        if r.get("stepId") not in (None, step.get("id")):
            continue
        out.append({k: r[k] for k in ("label", "checkId", "status", "detail") if r.get(k)})
    return out[:6]


async def gather(session: Any, step: dict | None, ctx: dict | None = None) -> dict:
    """The extra context for one answer (see the module doc). `ctx`: what the caller already has (code, file)."""
    out: dict[str, Any] = {}
    if hist := history(session):
        out["history"] = hist
    if step is None:
        return out
    ctx = ctx or {}
    st = await _state(session)
    file = ctx.get("file")
    if file and not str(file).lower().endswith(".ipynb") and callable(getattr(session, "_coach_excerpt", None)):
        try:
            full, f2 = session._coach_excerpt(step, limit=FULL_FILE_CHARS)  # a secret file: its values hidden
        except Exception:  # noqa: BLE001 - the step's file went away: keep the caller's excerpt
            full, f2 = "", None
        if full and _same(f2, file):
            focus = _focus(session, step, file, st)
            out["code"], out["code_start"] = window(full, focus)
            if focus:
                out["focus_line"] = focus
    if run := _run(st):
        out["run"] = run
    if failing := _failing(session, step):
        out["failing"] = failing
    return out

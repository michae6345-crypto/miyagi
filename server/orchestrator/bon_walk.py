"""bon explains code line by line (answers lane, Dec 6): "explain this line by line" -> bon circles each line in turn
and says what it does in its bubble.

Asked through talk to bon (bon.ask, spoken or typed) with words like "line by line" / "each line" / "walk me through".
The lines are the highlighted code (a held selection.seen with its file and lines), else the block of the step's file
around VS Code's cursor (orchestrator/answer_context.py), at most coach.walk.MAX_LINES.

    one Sonnet call (coach/walk.py), streamed: a note per line, as soon as its JSON is complete
    each note's line found on screen with no model call (Accessibility, else the OCR'd gutter: run_pointing), after
    one scroll of VS Code to the block (the companion's /open, focus kept) when its first line is off screen
    bon.walk {askId, index, step: {line, end, text, rect?}} per note, then {askId, done, total, title}

The app (features/bon-walk) turns the steps into bon's tour: one loop at a time, "n of N", Next / Done, the note in
bon's bubble. A step without a rect (no screen reader, a line still off screen) still carries its words.
"""

from __future__ import annotations

import asyncio
import logging
import re
from pathlib import Path
from typing import Any
from collections.abc import Awaitable, Callable

from . import answer_context

log = logging.getLogger("orchestrator.bon_walk")

WANTS = re.compile(r"\b(line[\s-]+by[\s-]+line|each\s+line|every\s+line|walk\s+me\s+through|step\s+through|"
                   r"one\s+line\s+at\s+a\s+time)\b", re.IGNORECASE)
Reply = Callable[[str, dict], Awaitable[None]]


def wants(question: str | None) -> bool:
    """Did the learner ask for a line-by-line walk?"""
    return bool(WANTS.search(question or ""))


def _block(lines: list[str], focus: int, size: int) -> tuple[int, int]:
    """(first, last) 0-based: the block around `focus` (0-based), at most `size` lines, never across a blank line.
    Up to the line that opens it (the first one above with less indentation: def / for / with ...); down while the
    lines stay inside that opener (deeper than it), or, with no opener, at the focus line's indentation or deeper."""
    def indent(s: str) -> int:
        return len(s) - len(s.lstrip())

    if not lines:
        return 0, -1
    focus = max(0, min(focus, len(lines) - 1))
    while focus > 0 and not lines[focus].strip():
        focus -= 1
    base = indent(lines[focus])
    first = focus
    while first > 0 and focus - first < size - 1 and lines[first - 1].strip():
        first -= 1
        if indent(lines[first]) < base:
            break  # the opener
    opened = indent(lines[first]) < base
    last = focus
    while last + 1 < len(lines) and last - first < size - 1:
        nxt = lines[last + 1]
        if not nxt.strip() or (indent(nxt) <= indent(lines[first]) if opened else indent(nxt) < base):
            break
        last += 1
    return first, last


def pick(sel: dict | None, ctx: dict, max_lines: int) -> tuple[str, int, str | None] | None:
    """(code, first line number, file) to walk through: the highlight, else the block around the cursor."""
    if sel and (sel.get("text") or "").strip():
        start = int(sel.get("startLine") or 1)
        return "\n".join(sel["text"].splitlines()[:max_lines]), start, sel.get("file") or sel.get("relPath")
    code, start = ctx.get("code") or "", int(ctx.get("code_start") or 1)
    if not code.strip():
        return None
    lines = code.splitlines()
    focus = int(ctx.get("focus_line") or start) - start
    a, b = _block(lines, focus, max_lines)
    if b < a:
        return None
    return "\n".join(lines[a:b + 1]), start + a, ctx.get("file")


async def _rect(session: Any, path: Path | None, first: int, last: int) -> dict | None:
    if path is None:
        return None
    from . import run_pointing

    try:
        r1, r2 = await run_pointing._rows(session, path, first, last)
        return run_pointing._span_rect(r1, r2, first, last)
    except Exception:  # noqa: BLE001 - no rect: bon says the line's words where it is
        log.debug("bon walk: line %d not located", first, exc_info=True)
        return None


def _path(session: Any, file: str | None) -> Path | None:
    if not file:
        return None
    p = Path(str(file))
    if p.is_absolute():
        return p
    from . import workspace as wsmod

    try:
        return wsmod.resolve_file(session.workdir, str(file)) if getattr(session, "workdir", None) else None
    except Exception:  # noqa: BLE001
        return None


async def walk(session: Any, ask_id: str, step: dict | None, sel: dict | None, ctx: dict, reply: Reply,
               started: asyncio.Future | None = None) -> dict:
    """Run one walk; -> {title, lines} for the bon.answer that closes the ask, also set on `started` as soon as the
    first line went out. Raises when nothing can be walked or Claude can't answer (the ask then says "failed", as any
    bon answer)."""
    from server.coach import walk as coach_walk

    picked = pick(sel, ctx, coach_walk.MAX_LINES)
    if picked is None:
        raise RuntimeError("no code to walk through")
    code, first, file = picked
    last = first + len(code.splitlines()) - 1
    name = Path(str(file)).name if file else "your code"
    span = f"line {first}" if last == first else f"lines {first} to {last}"
    summary = {"title": "Line by line", "lines": [f"Walking through {span} of {name}."]}
    path = _path(session, file)
    if path is not None:  # the block's first line off screen: one scroll of VS Code to the block, focus kept
        from . import run_pointing

        try:
            r1, _ = await run_pointing._rows(session, path, first, first)
            if r1 is None and await run_pointing.reveal(session, path, (first + last) // 2):
                await asyncio.sleep(run_pointing.REVEAL_WAIT_S)
        except Exception:  # noqa: BLE001 - no scroll: the lines on screen still get their loops, the rest words only
            log.debug("bon walk: reveal failed", exc_info=True)
    index = 0

    async def on_note(note: dict) -> None:
        nonlocal index
        step_out = dict(note)
        if (rect := await _rect(session, path, note["line"], note["end"])) is not None:
            step_out["rect"] = rect
        await reply("bon.walk", {"askId": ask_id, "index": index, "step": step_out})
        index += 1
        if started is not None and not started.done():
            started.set_result(summary)  # the ask is answered: bon is on line 1

    res = await session.m.explain_lines(step, code, first, ctx, file, on_note)
    await reply("bon.walk", {"askId": ask_id, "done": True, "total": index, "title": res.get("title") or ""})
    answer_context.remember(session, "Explain these lines one by one.",
                            " ".join(f"Line {n['line']}: {n['text']}" for n in res.get("notes") or []), step)
    return {**summary, "title": res.get("title") or summary["title"]}

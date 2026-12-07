"""Talk to bon (Nov 28, opt-in): the learner asks bon a question, spoken with push to talk (the words are turned into
text on the Mac; no audio reaches the engine) or typed, and bon answers in the right-side panel.

  bon.ask {askId, question, selId?, style?, source?}
      -> bon.answer {askId, pending, question} at once (plus stepId / stepTitle in a lesson)
      -> bon.answer {askId, question, title, lines (1-4), style, selId?, stepId?, stepTitle?}, or {askId, error}

The context, gathered here and handed to coach/bon_ask.py (one call; Haiku, Sonnet for a plain question about a
highlight; never Opus):
  - the current step (none outside a lesson; the answer still comes);
  - the highlighted code, when selId names a selection the app's Explain what I highlight is holding for THIS
    connection (selection_watch.py), with the lines around it the companion sent;
  - else the step's file around the code the step is about (session._coach_excerpt: secret files are masked);
  - what the lesson already saw (server/context memory), when memory is on.

Never a `card` and never a `status` change: the island, the lesson panel and the step's state stay as they are, so a
passed step stays passed and an answer that lands after Next step still shows (stepId / stepTitle say which step it was
about). The engine does nothing until the app sends bon.ask: there is no background work and nothing is kept. At most
BON_ASKS_PER_HOUR asks a rolling hour per engine (past it, error "cap" and no model call). A second bon.ask with an
askId already in flight on the same connection shares that one call (the app's ids are unique per run, and another
connection's id is another question).
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import deque
from collections.abc import Awaitable, Callable
from typing import Any

from . import answer_context, bon_walk
from .selection_watch import STYLES, to_lines

log = logging.getLogger("orchestrator.bon_ask")

COMMANDS = ("bon.ask",)
MAX_CHARS = 500  # shared/contracts BON_ASK_MAX_CHARS
PER_HOUR = 30  # shared/contracts BON_ASKS_PER_HOUR
WINDOW_S = 3600.0
ANSWER_TIMEOUT_S = 30.0  # the app gives up at 35 s (features/voice-ask ASK_MAX_MS)
Reply = Callable[[str, dict], Awaitable[None]]

_CTRL = re.compile(r"[\u0000-\u001f\u007f]+")


def clean_question(text: Any) -> str:
    """One line, no control characters, cut at MAX_CHARS on a word boundary when it can."""
    q = " ".join(_CTRL.sub(" ", str(text or "")).split())
    if len(q) <= MAX_CHARS:
        return q
    cut = q[:MAX_CHARS]
    sp = cut.rfind(" ")
    return (cut[:sp] if sp > MAX_CHARS // 2 else cut).rstrip()


class BonAsk:
    def __init__(self, session: Any, selwatch: Any = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.session = session
        self.selwatch = selwatch
        self.clock = clock
        self._asked: deque[float] = deque()  # when each answered-for ask started (the hourly cap)
        self._inflight: dict[tuple[Any, str], asyncio.Future] = {}  # (connection, askId)
        self._walks: set[asyncio.Future] = set()  # line-by-line walks still sending their lines (bon_walk.py)

    async def handle(self, type_: str, p: Any, ws: Any, reply: Reply) -> None:
        if type_ == "bon.ask":
            await self.ask(ws, str(p.askId), getattr(p, "question", "") or "", getattr(p, "selId", None),
                           getattr(p, "style", None) or "plain", getattr(p, "source", None), reply)

    # ------------------------------------------------------------------ the cap
    def _under_cap(self) -> bool:
        now = self.clock()
        while self._asked and now - self._asked[0] > WINDOW_S:
            self._asked.popleft()
        return len(self._asked) < PER_HOUR

    # ------------------------------------------------------------------ bon.ask
    def _selection(self, ws: Any, sel_id: str | None) -> dict | None:
        """The held highlight, only for a connection that has Explain what I highlight on (else never used)."""
        sw = self.selwatch
        if not sel_id or sw is None or not getattr(sw, "conns", {}).get(ws):
            return None
        return getattr(sw, "held", {}).get(sel_id)

    def _context(self, step: dict | None, sel: dict | None) -> dict:
        s = self.session
        ctx: dict[str, Any] = {"lesson": (getattr(s, "graph", None) or {}).get("lesson", {})}
        if step is None:
            return ctx
        file = None
        if sel is None:
            excerpt = getattr(s, "_coach_excerpt", None)
            if callable(excerpt):
                try:
                    code, file = excerpt(step)
                    if code:
                        ctx["code"], ctx["file"] = code, file
                except Exception:  # noqa: BLE001 - no file yet: the question is answered from the step alone
                    log.debug("bon.ask: no step excerpt")
        mem = getattr(s, "_memory_kw", None)
        if callable(mem):
            try:
                ctx.update(mem(step, "explain", {file} if file else None))
            except Exception:  # noqa: BLE001 - memory never blocks the answer
                log.debug("bon.ask: memory failed")
        return ctx

    async def ask(self, ws: Any, ask_id: str, question: Any, sel_id: str | None, style: str, source: str | None,
                  reply: Reply) -> None:
        style = style if style in STYLES else "plain"
        q = clean_question(question)
        base: dict[str, Any] = {"askId": ask_id}
        if not q:
            await reply("bon.answer", {**base, "error": "empty"})
            return
        step = getattr(self.session, "step", None)
        where: dict[str, Any] = {}
        if isinstance(step, dict) and step.get("id"):
            where["stepId"] = str(step["id"])
            if step.get("title"):
                where["stepTitle"] = str(step["title"])[:120]
        else:
            step = None
        key = (ws, ask_id)
        fut = self._inflight.get(key)
        if fut is None:
            if not self._under_cap():
                log.info("bon.ask: hourly cap reached (%d)", PER_HOUR)
                await reply("bon.answer", {**base, "question": q, "style": style, **where, "error": "cap"})
                return
            self._asked.append(self.clock())
            sel = self._selection(ws, sel_id)
            await reply("bon.answer", {**base, "pending": True, "question": q, "style": style, **where})
            self._record(step, q, style, source, sel is not None)
            fut = asyncio.ensure_future(self._answer(step, q, sel, sel_id if sel is not None else None, style,
                                                     ask_id=ask_id, reply=reply))
            self._inflight[key] = fut
            fut.add_done_callback(lambda f, k=key: self._inflight.pop(k, None) if self._inflight.get(k) is f else None)
        else:
            await reply("bon.answer", {**base, "pending": True, "question": q, "style": style, **where})
        try:
            out = await asyncio.wait_for(asyncio.shield(fut), ANSWER_TIMEOUT_S)
        except Exception as e:  # noqa: BLE001 - Claude unreachable, the module missing, too slow: the panel says so
            log.warning("bon.ask: answer failed (%s)", type(e).__name__)
            await reply("bon.answer", {**base, "question": q, "style": style, **where, "error": "failed"})
            return
        await reply("bon.answer", {**base, "question": q, "style": style, **where, **out})

    async def _walk(self, step: dict | None, sel: dict | None, ctx: dict, ask_id: str, reply: Reply) -> dict:
        """Start a line-by-line walk (bon_walk.py). The ask is answered as soon as the first line is out, so the voice
        bubble's "thinking" never sits on top of bon's notes; the rest of the walk goes on in the background."""
        started: asyncio.Future = asyncio.get_running_loop().create_future()
        task = asyncio.ensure_future(bon_walk.walk(self.session, ask_id, step, sel, ctx, reply, started))
        self._walks.add(task)
        task.add_done_callback(self._walks.discard)
        task.add_done_callback(lambda t: t.cancelled() or (t.exception() and log.warning(
            "bon.walk: failed (%s)", type(t.exception()).__name__)))
        await asyncio.wait({task, started}, return_when=asyncio.FIRST_COMPLETED)
        if started.done():
            return started.result()
        return task.result()  # it ended before its first line went out: its summary, or its exception

    def _record(self, step: dict | None, q: str, style: str, source: str | None, with_sel: bool) -> None:
        rec = getattr(self.session, "_record", None)
        if not callable(rec):
            return
        try:  # the learning stats count it like a typed ask (the first 300 characters, as every ask)
            rec("question", {"kind": "ask", "via": "bon", "source": source or "voice", "style": style,
                             "selection": with_sel, "text": q[:300]}, step)
        except Exception:  # noqa: BLE001 - stats never block the answer
            log.debug("bon.ask: record failed")

    async def _answer(self, step: dict | None, q: str, sel: dict | None, sel_id: str | None, style: str, *,
                      ask_id: str = "", reply: Reply | None = None) -> dict:
        ctx = self._context(step, sel)
        try:  # Dec 6: the code around the cursor, the last run, failing checks, the last questions (no model call)
            ctx.update(await answer_context.gather(self.session, step, ctx))
        except Exception:  # noqa: BLE001 - extra context never blocks the answer
            log.debug("bon.ask: answer context failed", exc_info=True)
        if reply is not None and bon_walk.wants(q) and (sel is not None or ctx.get("code")):
            out = await self._walk(step, sel, ctx, ask_id, reply)  # "explain this line by line": bon walks the lines
            return {**out, **({"selId": sel_id} if sel_id else {})}
        card = dict(await self.session.m.ask_bon(step, q, sel, ctx, style))
        lines = to_lines(card.get("body") or "")
        if not lines:
            raise RuntimeError("empty answer")
        answer_context.remember(self.session, q, card.get("body"), step)
        out: dict[str, Any] = {"title": str(card.get("title") or "")[:80] or "bon", "lines": lines}
        if sel_id:
            out["selId"] = sel_id
        return out

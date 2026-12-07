"""Explain what I highlight (Nov 28, opt-in): the learner selects text in VS Code, bon offers "Explain?", and the answer
opens in a small panel on the right, in every lesson state (a step done, between steps) and outside a lesson.

  selection.watch {on}                 per connection; the engine starts with it off. While no connection has it on,
                                       the companion's `selection` events are dropped here (nothing kept, nothing sent).
  /vscode/event {type: "selection"}    the companion (0.0.9+) reports the editor selection ~350 ms after it settles, or
                                       {cleared: true} when it goes. -> selection.seen to every watching connection
                                       (hub.send_to: never in /events history, never logged), with the lines' rect on
                                       screen when Accessibility can tell (workspace.line_rect)
  selection.explain {selId, askId, style}
                                       -> selection.explanation {pending} at once, then {title, lines} or {error}. One coach
                                       call (explain_selection, Sonnet; never Opus) through the same module path as
                                       VS Code's "Explain this", with the current step as context when there is one.
                                       Not a `card`: the island, the lesson panel and the lesson status are left alone, so a
                                       passed step stays passed and an answer that lands after Next step is still shown.

Nothing here is written to disk (a click is counted for the learning stats with the first 300 characters of the
selection, like VS Code's "Explain this"). Selections are redacted (selection._safe: .env values, keys, tokens) before they are held.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
import re
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from typing import Any

from . import answer_context
from . import selection as sel_mod

log = logging.getLogger("orchestrator.selection_watch")

COMMANDS = ("selection.watch", "selection.explain")
STYLES = ("plain", "simpler", "more")
HELD = 8  # the last selections kept for selection.explain (the panel's Simpler / More ask about the shown one)
MIN_CHARS = 2
MAX_LINES = 4
RECT_TIMEOUT_S = 0.6  # the AX read for the chip's place; the chip shows without a rect after this
Reply = Callable[[str, dict], Awaitable[None]]

_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9`'\"(])")


def to_lines(body: str, max_lines: int = MAX_LINES) -> list[str]:
    """The coach's prose as 1..max_lines short lines: one sentence each, the rest folded into the last line."""
    text = " ".join(str(body or "").split())
    if not text:
        return []
    parts = [p.strip() for p in _SENTENCE.split(text) if p.strip()]
    if len(parts) > max_lines:
        parts = parts[: max_lines - 1] + [" ".join(parts[max_lines - 1:])]
    return parts


def _union(a: dict | None, b: dict | None) -> dict | None:
    rs = [r for r in (a, b) if isinstance(r, dict) and all(isinstance(r.get(k), (int, float)) for k in ("x", "y", "w", "h"))]
    if not rs:
        return None
    x0 = min(r["x"] for r in rs)
    y0 = min(r["y"] for r in rs)
    x1 = max(r["x"] + r["w"] for r in rs)
    y1 = max(r["y"] + r["h"] for r in rs)
    return {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}


def _rect_now(sel: dict) -> dict | None:
    """Where the selection's lines are on screen (blocking AX reads: run in a thread). None when it can't tell."""
    path = sel.get("file")
    if not isinstance(path, str) or not path.startswith("/"):
        return None  # a notebook cell / untitled buffer (a URI, not a file path): its lines are the cell's, so no rect, no OCR
    start, end = sel.get("startLine"), sel.get("endLine") or sel.get("startLine")
    if not path or not start:
        return None
    from . import workspace

    first = workspace.line_rect(path, int(start))
    last = workspace.line_rect(path, int(end)) if end and end != start else None
    return _union(first, last)


ASK_WORDS = {"plain": "Explain the highlighted code", "simpler": "Explain it more simply",
             "more": "Go one level deeper on"}  # how a highlight ask reads in the answer history (Dec 6)


class SelectionWatch:
    def __init__(self, hub: Any, session: Any, rect_fn: Callable[[dict], dict | None] = _rect_now) -> None:
        self.hub = hub
        self.session = session
        self.rect_fn = rect_fn
        self.conns: dict[Any, bool] = {}  # ws -> on
        self.held: OrderedDict[str, dict] = OrderedDict()
        self._ids = itertools.count(1)
        self._inflight: dict[tuple[str, str], asyncio.Future] = {}
        self._latest = 0  # the newest selection event's number: an older one finishing its AX read late is dropped
        self._tasks: set[asyncio.Task] = set()  # its own, never the lesson's session._tasks (the thinking pill waits on those)

    # ------------------------------------------------------------------ state
    def on(self) -> bool:
        return any(self.conns.values())

    def watching(self) -> list[Any]:
        return [ws for ws, on in self.conns.items() if on]

    async def handle(self, type_: str, p: Any, ws: Any, reply: Reply) -> None:
        if type_ == "selection.watch":
            self.set(ws, bool(getattr(p, "on", False)))
        elif type_ == "selection.explain":
            await self.explain(ws, str(p.selId), str(p.askId), getattr(p, "style", None) or "plain", reply)

    def set(self, ws: Any, on: bool) -> None:
        self.conns[ws] = on
        log.info("selection: explain what I highlight %s", "on" if on else "off")
        if not self.on():
            self.held.clear()  # off everywhere: nothing is kept

    def drop(self, ws: Any) -> None:
        """A connection closed."""
        if self.conns.pop(ws, None) is not None and not self.on():
            self.held.clear()

    async def _send(self, payload: dict) -> None:
        for ws in self.watching():
            try:
                await self.hub.send_to(ws, "selection.seen", payload)
            except Exception:  # noqa: BLE001 - a closed socket goes through hub.drop
                log.debug("selection.seen to a closed app")

    # ------------------------------------------------------------------ the companion's selection events
    def offer(self, body: dict) -> None:
        """POST /vscode/event {type: "selection"}: nothing at all while no app has it on (not kept, no task); else
        on_vscode in the background (the extension waits 300 ms at most)."""
        if not self.on():
            return
        t = asyncio.get_running_loop().create_task(self.on_vscode(body))
        self._tasks.add(t)
        t.add_done_callback(self._tasks.discard)

    async def on_vscode(self, body: dict) -> None:
        if not self.on():
            return
        n = self._latest = self._latest + 1
        raw = body.get("text")
        if body.get("cleared") or not isinstance(raw, str) or len(raw.strip()) < MIN_CHARS:
            await self._send({"cleared": True})
            return
        sel = sel_mod.from_vscode(body)
        if len(sel["text"].strip()) < MIN_CHARS:
            await self._send({"cleared": True})
            return
        sel_id = f"sel-{next(self._ids)}"
        self.held[sel_id] = sel
        while len(self.held) > HELD:
            self.held.popitem(last=False)
        rect = None
        try:
            rect = await asyncio.wait_for(asyncio.to_thread(self.rect_fn, sel), RECT_TIMEOUT_S)
        except Exception:  # noqa: BLE001 - no rect: the app puts the chip at the right edge
            rect = None
        if n != self._latest or not self.on():
            return  # a newer selection (or off) came while the AX read ran
        out: dict[str, Any] = {"selId": sel_id, "source": "vscode", "title": sel["title"], "text": sel["text"],
                               "chars": len(sel["text"])}  # what is held (the companion cuts at SELECTION_MAX_CHARS)
        for k in ("file", "relPath", "startLine", "endLine", "languageId"):
            if sel.get(k) is not None:
                out[k] = sel[k]
        if rect:
            out["rect"] = rect
        await self._send(out)

    # ------------------------------------------------------------------ selection.explain
    async def explain(self, ws: Any, sel_id: str, ask_id: str, style: str, reply: Reply) -> None:
        style = style if style in STYLES else "plain"
        base = {"askId": ask_id, "selId": sel_id, "style": style}
        if not self.conns.get(ws):
            await reply("selection.explanation", {**base, "error": "off"})
            return
        sel = self.held.get(sel_id)
        if sel is None:
            await reply("selection.explanation", {**base, "error": "gone"})
            return
        await reply("selection.explanation", {**base, "pending": True})
        key = (sel_id, style)
        fut = self._inflight.get(key)
        if fut is None:  # a double press shares one coach call
            fut = asyncio.ensure_future(self._answer(sel, style))
            self._inflight[key] = fut
            fut.add_done_callback(lambda f, k=key: self._inflight.pop(k, None) if self._inflight.get(k) is f else None)
        try:
            out = await asyncio.shield(fut)
        except Exception as e:  # noqa: BLE001 - Claude unreachable, the module missing: the panel says so
            log.warning("selection: explain failed (%s)", type(e).__name__)
            await reply("selection.explanation", {**base, "error": "failed"})
            return
        await reply("selection.explanation", {**base, **out})

    async def _answer(self, sel: dict, style: str) -> dict:
        s = self.session
        step = getattr(s, "step", None)
        rec = getattr(s, "_record", None)
        if callable(rec):
            try:
                rec("question", {"kind": "explain_selection", "source": "highlight", "style": style,
                                 "text": sel["text"][:300]}, step)
            except Exception:  # noqa: BLE001 - stats never block the answer
                log.debug("selection: record failed")
        ctx: dict[str, Any] = {"lesson": (getattr(s, "graph", None) or {}).get("lesson", {})}
        if hist := answer_context.history(s):  # Dec 6: Simpler / More see the first answer
            ctx["history"] = hist
        card = dict(await s.m.explain_selection(step, {**sel, "style": style}, ctx))
        lines = to_lines(card.get("body") or "")
        if not lines:
            raise RuntimeError("empty explanation")
        if card.get("_meta", {}).get("source") != "glossary":
            answer_context.remember(s, f"{ASK_WORDS.get(style, 'Explain')}: {sel['text'][:200]}", card.get("body"), step)
        return {"title": sel["title"], "lines": lines}

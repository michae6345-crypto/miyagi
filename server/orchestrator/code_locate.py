"""Architecture map (Nov 29): where a diagram part's code is on screen, so bon can draw a branch from the part to it.

Michael: on the NN lesson's diagram, bon circles the input x, hidden layer 1, the weights, hidden layer 2 and the output,
and draws a branch from each to where it lives in nn.py. The parts and their code anchors are hand-written per step
(the lesson JSON's `diagram_parts` / `diagram_focus`, sent on step.started as diagramParts / diagramFocus); the app asks
here where those lines are on screen:

  code.locate {reqId, parts: [{id, code: {file, match, lines?, until?}}], reveal?}
    -> code.located {reqId, parts: [{id, line?, endLine?, rect?, reason?, direction?}]}   (to the asking app only)

- Read-only, no model call, no OCR of its own. The file as VS Code holds it (the companion's unsaved buffer,
  session._unsaved_texts), else the file on disk, always inside the lesson folder (workspace.resolve_file).
- The anchor is found with workspace.anchor_line (plain text first, then one bounded regex search), never a line number,
  so an edited nn.py still finds `W1 = np.random.randn`. `until` (text, then regex) ends the span, else `lines`.
- On screen: workspace.line_location for the span's first and last line (Accessibility, else E6's screen reader); both
  visible -> their union; one visible -> that line alone (never a box past the editor's edge); width cut to the text
  (box_fit's rule) so a ring hugs the code, not the whole editor row.
- reveal: that part's lines scrolled away, or a span with only one end on screen -> session.workspace.goto (the
  companion's reveal, preserveFocus; never a new window; it also puts VS Code's caret on the anchor line),
  REVEAL_SETTLE_S, then every part is measured again (the scroll moved them all). Never when the editor can't be read
  at all (unavailable, no_editor, file_not_active): a scroll can't help there.

Why not just a rect from the app: only the engine reads Accessibility and the companion's buffers. Never a branch to
nowhere: a part that can't be seen comes back with a reason and no rect, and the app draws no branch for it.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

log = logging.getLogger("orchestrator.code_locate")

COMMANDS = ("code.locate",)
SPAN_MAX = 20  # shared/contracts CODE_SPAN_MAX
PARTS_MAX = 12  # shared/contracts CODE_LOCATE_MAX
REVEAL_SETTLE_S = 0.45  # the companion's reveal lands in ~0.3 s (box_follow: 0.3-1 s for a `code -g`)
PAD = 12.0  # right of the longest line's last glyph (box_fit.PAD)
MIN_W = 96.0
CHAR_PER_LH = 0.42  # a mono glyph is about this share of the row pitch (VS Code 12/18, 14/20), when no text_x2 is known
Reply = Callable[[str, dict], Awaitable[None]]
Locate = Callable[[str, int], dict]


def step_fields(step: dict) -> dict:
    """step.started's diagramParts / diagramFocus from a lesson step (`diagram_parts` / `diagram_focus`, or the camelCase
    names). Only well-formed parts (id + label), at most PARTS_MAX; focus only ids that are parts. {} when none."""
    raw = step.get("diagram_parts", step.get("diagramParts"))
    if not isinstance(raw, list):
        return {}
    parts: list[dict] = []
    for p in raw[:PARTS_MAX]:
        if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not isinstance(p.get("label"), str):
            continue
        part = {k: p[k] for k in ("id", "label", "note", "element", "region", "code") if p.get(k) is not None}
        part.setdefault("note", "")
        if part.get("code") is not None and _invalid(_contract().CodeAnchor, part["code"]):
            part.pop("code")  # the app echoes the anchor back in code.locate: only one the contract accepts
        if part.get("region") is not None and _invalid(_contract().DiagramRegion, part["region"]):
            part.pop("region")
        if _invalid(_contract().DiagramPart, part):
            continue  # an id / label / note the contract refuses (too long, wrong type): the part is left out
        parts.append(part)
    if not parts:
        return {}
    out: dict[str, Any] = {"diagramParts": parts}
    ids = {p["id"] for p in parts}
    focus = step.get("diagram_focus", step.get("diagramFocus"))
    if isinstance(focus, list):
        f = [x for x in focus if isinstance(x, str) and x in ids]
        if f:
            out["diagramFocus"] = f
    return out


def _contract() -> Any:
    from shared.contracts import events

    return events


def _invalid(model: Any, value: Any) -> bool:
    try:
        model.model_validate(value)
        return False
    except Exception:  # noqa: BLE001 - pydantic's ValidationError (and a wrong type)
        return True


def span(lines: list[str], code: dict) -> tuple[int, int] | None:
    """(first, last) 1-based lines of an anchor in the file's lines, or None when its first line isn't there."""
    from . import workspace as wsmod

    match = str(code.get("match") or "")
    if not match.strip():
        return None
    first = wsmod.anchor_line("\n".join(lines), match)
    if first is None:
        return None
    last = first
    until = code.get("until")
    if isinstance(until, str) and until.strip():
        window = lines[first - 1: first - 1 + SPAN_MAX]
        rel = wsmod.anchor_line("\n".join(window), until)
        if rel is not None:
            last = first + rel - 1
    else:
        n = code.get("lines")
        if isinstance(n, int) and n > 1:
            last = first + min(n, SPAN_MAX) - 1
    return first, max(first, min(last, len(lines)))


def _union(a: dict, b: dict) -> dict:
    x0, y0 = min(a["x"], b["x"]), min(a["y"], b["y"])
    x1, y1 = max(a["x"] + a["w"], b["x"] + b["w"]), max(a["y"] + a["h"], b["y"] + b["h"])
    return {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}


def _cols(text: str) -> int:
    return len(text.rstrip().expandtabs(4))


def fit_width(rect: dict, where: list[dict], texts: list[str], text_of: dict[int, str]) -> dict:
    """The span box as wide as its longest line (+ PAD), never wider than the row: the glyph width from a measured row
    (text_x2 - x over that row's columns), else CHAR_PER_LH of the row pitch."""
    widest = max((_cols(t) for t in texts), default=0)
    if widest <= 0:
        return rect
    glyph = None
    for w in where:
        r, x2, ln = w.get("rect"), w.get("text_x2"), w.get("line")
        cols = _cols(text_of.get(int(ln), "")) if ln is not None else 0
        if r and x2 is not None and cols > 0 and float(x2) > float(r["x"]):
            glyph = (float(x2) - float(r["x"])) / cols
            break
    if glyph is None:
        lh = next((float(w["rect"]["h"]) for w in where if w.get("rect")), 0.0)
        if lh <= 0:
            return rect
        glyph = lh * CHAR_PER_LH
    w = min(float(rect["w"]), max(MIN_W, widest * glyph + PAD))
    return {**rect, "w": round(w, 1)}


_REASONS = {"no_editor": "no_editor", "file_not_active": "file_not_active", "not_visible": "off_screen"}


def measure(path: str, first: int, last: int, lines: list[str], locate: Locate) -> dict:
    """{rect} or {reason, direction?} for lines first..last of path. Blocking (AX reads): run it in a thread."""
    a = dict(locate(path, first) or {})
    b = dict(locate(path, last) or {}) if last != first else a
    a.setdefault("line", first)
    b.setdefault("line", last)
    ra, rb = a.get("rect"), b.get("rect")
    partial = False
    if ra and rb:
        rect = _union(ra, rb)
    elif ra or rb:
        rect = dict(ra or rb)  # only one end on screen: that line alone, never a box past the editor's edge
        partial = True
    else:
        reason = a.get("reason") or b.get("reason")
        direction = a.get("direction") or b.get("direction")
        out: dict[str, Any] = {"reason": "off_screen" if direction else _REASONS.get(str(reason), "unavailable")}
        if direction in ("up", "down"):
            out["direction"] = direction
        return out
    rect = {k: round(float(rect[k]), 1) for k in ("x", "y", "w", "h")}
    texts = lines[first - 1: last] if ra and rb else [lines[(first if ra else last) - 1]]
    text_of = {first: lines[first - 1], last: lines[last - 1]}
    out = {"rect": fit_width(rect, [a, b], texts, text_of)}
    if partial:
        out["_partial"] = True  # internal: the span runs off screen (a reveal can bring all of it in); never sent
    return out


class CodeLocate:
    """code.locate, answered beside the lesson queue (main.py CODE_INSTANT). One at a time."""

    def __init__(self, session: Any, locate: Locate | None = None, sleep: Callable[[float], Awaitable[None]] = asyncio.sleep) -> None:
        self.session = session
        self._locate = locate
        self._sleep = sleep
        self._lock = asyncio.Lock()

    def locate_fn(self) -> Locate:
        if self._locate is not None:
            return self._locate
        from . import workspace as wsmod

        return wsmod.line_location

    async def handle(self, type_: str, p: Any, reply: Reply) -> None:
        if type_ != "code.locate":
            return
        req = str(getattr(p, "reqId", "") or "")
        asks = [(str(a.id), a.code.model_dump(exclude_none=True) if hasattr(a.code, "model_dump") else dict(a.code))
                for a in (getattr(p, "parts", None) or [])][:PARTS_MAX]
        reveal = getattr(p, "reveal", None)
        async with self._lock:
            try:
                parts = await self.locate(asks, reveal if isinstance(reveal, str) else None)
            except Exception:  # noqa: BLE001 - never a broken socket over a map: every part "unavailable"
                log.exception("code.locate failed")
                parts = [{"id": i, "reason": "unavailable"} for i, _ in asks]
        await reply("code.located", {"reqId": req, "parts": parts})

    def _lesson(self) -> tuple[Path | None, bool]:
        s = self.session
        wd = getattr(s, "workdir", None)
        live = bool(wd) and getattr(s, "graph", None) is not None
        return (Path(str(wd)) if wd else None), live

    def _file(self, folder: Path, name: str) -> tuple[Path | None, list[str]]:
        from . import workspace as wsmod

        p = wsmod.resolve_file(folder, name)
        if p is None or not p.is_file():
            return None, []
        try:
            unsaved = self.session._unsaved_texts([p])[0] if hasattr(self.session, "_unsaved_texts") else None
        except Exception:  # noqa: BLE001 - the companion is a refinement: the file on disk
            unsaved = None
        try:
            return p, (unsaved if unsaved is not None else p.read_text(errors="replace")).splitlines()
        except OSError:
            return p, []

    async def locate(self, asks: list[tuple[str, dict]], reveal: str | None = None) -> list[dict]:
        folder, live = self._lesson()
        if folder is None or not live:
            return [{"id": i, "reason": "no_lesson"} for i, _ in asks]
        found = await asyncio.to_thread(self._spans, folder, asks)  # file reads + anchor search off the event loop
        out = await asyncio.to_thread(self._measure_all, found)
        hit = next((o for o in out if o["id"] == reveal), None) if reveal else None
        if hit is not None and "line" in hit and (hit.get("reason") == "off_screen" or hit.get("_partial")):
            if self._reveal(found, reveal):
                await self._sleep(REVEAL_SETTLE_S)
                out = await asyncio.to_thread(self._measure_all, found)
        for o in out:
            o.pop("_partial", None)
        return out

    def _spans(self, folder: Path, asks: list[tuple[str, dict]]) -> list[tuple[str, Path | None, tuple[int, int] | None, list[str]]]:
        """Each ask's file (read once per file name) and its span. Blocking: run in a thread."""
        files: dict[str, tuple[Path | None, list[str]]] = {}
        found = []
        for pid, code in asks:
            name = str(code.get("file") or "")
            if name not in files:
                files[name] = self._file(folder, name)
            path, lines = files[name]
            found.append((pid, path, span(lines, code) if path is not None else None, lines))
        return found

    def _measure_all(self, found: list[tuple[str, Path | None, tuple[int, int] | None, list[str]]]) -> list[dict]:
        locate = self.locate_fn()
        out: list[dict] = []
        for pid, path, sp, lines in found:
            if path is None or sp is None:
                out.append({"id": pid, "reason": "not_in_file"})
                continue
            first, last = sp
            try:
                m = measure(str(path), first, last, lines, locate)
            except Exception:  # noqa: BLE001 - an AX surprise for one part: that part only
                log.debug("code.locate measure failed for %s", pid, exc_info=True)
                m = {"reason": "unavailable"}
            out.append({"id": pid, "line": first, "endLine": last, **m})
        return out

    def _reveal(self, found: list, pid: str) -> bool:
        """Scroll the part's first line into view in the lesson's VS Code (the companion; never a new window)."""
        s = self.session
        ws = getattr(s, "workspace", None)
        if ws is None or not getattr(s, "editor_open", False):
            return False
        for fid, path, sp, _ in found:
            if fid == pid and path is not None and sp is not None:
                try:
                    ws.goto(str(path), sp[0])
                    return True
                except Exception:  # noqa: BLE001
                    log.debug("code.locate reveal failed", exc_info=True)
                    return False
        return False

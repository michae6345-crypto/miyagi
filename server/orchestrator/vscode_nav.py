"""Where is it in VS Code? (Eyuel, Dec 7: "show me where to click instead of doing all menial tasks for me ... going to
extensions, opening up the terminal, seeing what my extensions are, seeing what my settings are".)

A question to bon about getting around VS Code ("where are extensions", "how do I open the terminal", "open settings",
"where's the run button", "command palette", "file explorer") is answered with NO model call, from the table below:

  match(question) -> Intent | None      the words, never a model; a question that merely mentions a word ("what is a
                                        terminal?", "how do I install pandas in the terminal") is not one
  answer(session, ask_id, intent)       finds the control on screen (the Activity Bar icon, the Run ▷, the panel's Terminal
                                        tab, the View menu: Accessibility, then OCR, as every spotlight) and returns
                                        {"line", "marks"}: ONE short line ("Click here to open Extensions, or press ⇧⌘X")
                                        and the annotate mark (why "point", text + keys) that circles the control.

bon only POINTS: the click is the learner's. When the control isn't on screen (the sidebar is hidden, VS Code isn't in
front, no Accessibility) the line says the keyboard shortcut, and the mark, when the engine already knows where the
learner's mouse is (inputs.cursor), sits by the cursor so the words are where they are looking. bon_ask.BonAsk.ask calls
this in front of the model; the events are the ones bon already uses (bon.answer + annotate), no contract change.
"""
from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass
from typing import Any

log = logging.getLogger("orchestrator.bon_ask")

MAX_WORDS = 16  # a longer question is a real question, not "where is X"
HOLD_MS = 12000
CURSOR_BOX = 56.0  # the box around the learner's mouse when the control isn't found
ZOOM_PT = 32.0
_VSCODE_FRONT = ("code", "cursor", "vscodium")  # frontmost app names that are VS Code (Code, Code - Insiders, ...)


@dataclass(frozen=True)
class Intent:
    id: str
    name: str  # "Extensions": what the line calls it
    regions: tuple[str, ...]  # screen.region names to try in order ("ui:activity:extensions", "run_button", "menu:View")
    key: str | None  # the Mac shortcut as one keycap label ("⇧⌘X"), None when VS Code has none
    verb: str = "open"  # "open Extensions" / "run your file"
    via: str = ""  # a menu path when the target is a menu bar item ("View, then Command Palette")


_O = r"(?:the |my |all my |all the |me the |me |a |an |what |which )*"
_OPEN = (r"(?:open(?:ing)?|show(?: me)?|see|view|find|get to|get into|go to|access|bring up|pull up|launch|reach|toggle|"
         r"locate)")
_END = r"(?:\s+(?:please|again|now|for me|in (?:vs ?code|vscode)))?$"  # the question ENDS at the control: "check the terminal for the error" is a real question
_WHERE = r"where(?:'s|s| is| are| can i (?:find|see|open)| do i (?:find|see|open|go|click|get to)| to find)?"

# id -> (Intent, object regex, extra full-question regexes)
_TABLE: list[tuple[Intent, str, tuple[str, ...]]] = [
    (Intent("extensions", "Extensions", ("ui:activity:extensions",), "⇧⌘X"),
     r"(?:extensions?(?: (?:tab|panel|icon|view|sidebar|marketplace|store|i (?:have(?: installed)?|installed)|installed))?|plug-?ins?)", ()),
    (Intent("explorer", "the Explorer", ("ui:activity:explorer",), "⇧⌘E"),
     r"(?:(?:file )?explorer|file (?:tree|browser|list|sidebar|panel)|files (?:panel|sidebar|tab))", ()),
    (Intent("search", "Search", ("ui:activity:search",), "⇧⌘F"),
     r"(?:search (?:panel|tab|icon|sidebar|view|bar|across (?:all )?(?:my )?files|(?:all |through )?(?:my )?files)|"
     r"find in files)", (r"\bwhere(?:'s| is) (?:the )?search\b(?! for| a )",
                                  r"\bhow (?:do|can) i search (?:across|through|in) (?:all )?(?:my )?(?:files|project)\b")),
    (Intent("scm", "Source Control", ("ui:activity:scm",), "⌃⇧G"),
     r"(?:source control|git (?:panel|tab|view|sidebar)|version control)", ()),
    (Intent("debug", "Run and Debug", ("ui:activity:debug",), "⇧⌘D"),
     r"(?:run and debug|debug(?:ger)? (?:panel|tab|view|sidebar))", ()),
    (Intent("terminal", "the terminal", ("ui:terminal_tab", "ui:toggle_panel"), "⌃`"),
     r"(?:(?:integrated )?terminal)", ()),
    (Intent("settings", "Settings", ("ui:activity:manage",), "⌘,", via="the gear, then Settings"),
     r"(?:settings|preferences|the gear|settings (?:page|menu|gear))", ()),
    (Intent("run", "the Run button", ("run_button",), None, verb="run"),
     r"(?:run (?:button|icon|arrow)|play (?:button|icon)|run python file|(?:green )?(?:run|play) (?:arrow|triangle)|▷)",
     (r"\bhow (?:do|can|would) i run (?:this|my|the|a) (?:file|code|program|script)\b",
      r"\bwhere (?:do|can) i (?:run|press run)\b")),
    (Intent("palette", "the Command Palette", ("menu:View",), "⇧⌘P", via="the View menu, then Command Palette"),
     r"(?:command palette|commands? menu)", ()),
]


def _compile() -> list[tuple[Intent, list[re.Pattern]]]:
    out = []
    for it, obj, extra in _TABLE:
        pats = [rf"\b{_WHERE}\s+{_O}{obj}{_END}", rf"\b{_OPEN}\b(?: up)?\s+{_O}{obj}{_END}", rf"^{_O}{obj}\s*$",
                rf"\b(?:shortcut|hotkey|keys?) (?:for|to open) {_O}{obj}{_END}", *extra]
        out.append((it, [re.compile(p, re.I) for p in pats]))
    return out


_PATTERNS = _compile()
_TRAIL = re.compile(r"[\s?!.,]+$")
_LEAD = re.compile(r"^(?:hey |ok |okay |hi |so |um |uh )*(?:bon|miyagi)[,:]?\s*", re.I)


def match(question: str) -> Intent | None:
    """The VS Code navigation intent a question asks for, or None (it goes to the model as before)."""
    q = _LEAD.sub("", _TRAIL.sub("", " ".join(str(question or "").lower().replace("’", "'").split())))
    if not q or len(q.split()) > MAX_WORDS:
        return None
    for it, pats in _PATTERNS:
        if any(p.search(q) for p in pats):
            return it
    return None


# ---------------------------------------------------------------------------------------------- the words

def line_for(it: Intent, found: bool, in_front: bool = True) -> str:
    """The one line of the bubble: "Click here to open Extensions, or press ⇧⌘X" (found), else the shortcut."""
    key = f"press {it.key}" if it.key else ""
    if it.id == "run":
        return "Click here to run your file." if found else "Look for the ▷ at the top right of the editor."
    if it.id == "palette":
        return f"Open the View menu, then Command Palette, or press {it.key}." if found else \
            f"Press {it.key} to open the Command Palette."
    if it.id == "settings":
        return f"Click the gear, then Settings, or press {it.key}." if found else f"Press {it.key} to open Settings."
    if it.id == "terminal":
        if found == "panel":  # only the Toggle Panel button was found: it opens the last-used panel, not always Terminal
            return f"Click here to open the panel, then pick Terminal, or press {it.key}."
        return f"Click here to open the terminal, or press {it.key}." if found else f"Press {it.key} to open the terminal."
    if found:
        return f"Click here to open {it.name}, or {key}."
    return f"Press {it.key} to open {it.name}." if in_front else f"Switch to VS Code, then {key} to open {it.name}."


# ---------------------------------------------------------------------------------------------- finding it

def _in_front(s: Any) -> bool:
    """VS Code is the frontmost app, or the engine can't tell (then the lookup is tried: it finds nothing when absent)."""
    fn = getattr(s, "_live_front", None)
    try:
        front = str(fn() or "").lower() if callable(fn) else ""
    except Exception:  # noqa: BLE001
        front = ""
    return not front or any(n in front for n in _VSCODE_FRONT)


async def _find(s: Any, region: str) -> dict | None:
    fn = getattr(getattr(s, "screen", None), "region", None)
    if fn is None:
        return None
    try:
        return await asyncio.to_thread(fn, region)
    except Exception:  # noqa: BLE001 - no pointing, never a crash: the shortcut is said
        log.exception("vscode nav: %s lookup failed", region)
        return None


def _rect(r: dict) -> dict:
    """The element's rect as the mark's box: a tiny icon is padded to a 28-pt square (as the Run ▷)."""
    r = {k: float(r[k]) for k in ("x", "y", "w", "h")}
    if max(r["w"], r["h"]) >= ZOOM_PT:
        return r
    side = max(28.0, r["w"], r["h"])
    cx, cy = r["x"] + r["w"] / 2, r["y"] + r["h"] / 2
    return {"x": cx - side / 2, "y": cy - side / 2, "w": side, "h": side}


def _cursor(s: Any) -> tuple[float, float] | None:
    inp = getattr(s, "inputs", None)
    fn = getattr(inp, "cursor", None)
    try:
        p = fn() if callable(fn) else None
    except Exception:  # noqa: BLE001
        return None
    return (float(p[0]), float(p[1])) if p else None


async def answer(s: Any, ask_id: str, it: Intent) -> dict:
    """-> {"line": str, "marks": [mark] (empty when nothing can be circled), "found": bool}. Never performs the action."""
    front = _in_front(s)
    rect: dict | None = None
    hit = ""
    if front:
        for name in it.regions:
            if (rect := await _find(s, name)) is not None:
                hit = name
                break
    mark: dict[str, Any] = {"id": f"nav-{ask_id}-{it.id}", "why": "point", "askId": ask_id}
    if it.key:
        mark["keys"] = [it.key]
    if rect is not None:
        box = _rect(rect)
        mark.update(box, label=it.name.replace("the ", "").title()[:30])  # no text: a timed mark (holdMs), never dropped by quiet()
        found: Any = "panel" if (it.id == "terminal" and hit == "ui:toggle_panel") else True
        return {"line": line_for(it, found), "marks": [mark], "found": True}
    line = line_for(it, False, front)
    cur = _cursor(s)
    if cur is None:
        return {"line": line, "marks": [], "found": False}
    half = CURSOR_BOX / 2
    mark.update({"x": cur[0] - half, "y": cur[1] - half, "w": CURSOR_BOX, "h": CURSOR_BOX, "label": it.key or it.name.replace("the ", "").title()[:30]})
    return {"line": line, "marks": [mark], "found": False}

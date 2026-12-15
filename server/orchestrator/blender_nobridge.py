"""A Blender step that waits on a scene miyagi cannot see (Dec 14).

A learner who opens Blender from the Dock has no miyagi bridge in it, so a step's scene check (file_contains on
"donut.scene.json") never gets a live scene and waits forever. Once per step, about 3 s after it starts, and only
while the step has a scene check that is not green yet, this looks (never a model call):

  - Blender runs without the bridge: a step card "Quit Blender, then Open in Blender" with the open_in_app button
    (open_in_app.act already says why when Blender still runs; it opens the lesson's scene with the bridge once it
    has quit);
  - no Blender runs at all: a "Not yet" card that says why, with the same button.

A Blender with the bridge, a lesson that is not a Blender lesson, a step without a scene check, a scene check that
already passes: nothing. The hook is `await blender_nobridge.tick(self)` in LessonSession.tick (~1/s).
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from server.lesson.app_lesson import is_scene_check

from . import open_in_app as oia

log = logging.getLogger("orchestrator.blender_nobridge")

AFTER_S = 3.0  # the step must be this old before the first look (the card lands within ~5 s of the step)
EVERY_S = 2.0  # then a look at most this often until the card went out
RUNNING_TITLE = "Quit Blender, then Open in Blender"
RUNNING_BODY = "miyagi can only see your scene when it opens Blender."
CLOSED_TITLE = "Not yet"
CLOSED_BODY = "Blender isn't open, so miyagi can't see your scene."
LABELS = {"open_in_app": oia.LABEL_OPEN}


def scene_checks(step: dict) -> list[dict]:
    return [c for c in step.get("checks") or [] if is_scene_check(c) and str(c.get("file") or "").lower().endswith(".scene.json")]


def _probe() -> str:
    """"bridge" (a Blender answers for the bridge), "running" (Blender runs without it), "closed" (no Blender)."""
    found = oia._instances()
    if found:
        return "bridge"
    return "running" if oia.running_without_bridge(found) else "closed"


def _state(s: Any) -> dict:
    st = getattr(s, "_nobridge", None)
    key = (getattr(s, "lesson_epoch", None), getattr(s, "step_gen", None))
    if not isinstance(st, dict) or st.get("key") != key:
        st = {"key": key, "looked": None, "done": False}
        s._nobridge = st
    return st


def _applies(s: Any, step: Any) -> bool:
    if step is None or getattr(s, "passed", False) or getattr(s, "phase", "active") != "active":
        return False
    if getattr(s, "awaiting_start", False) or getattr(s, "awaiting_resume", False) or step.get("setup"):
        return False
    if not oia.is_blender_lesson(s) or oia.blend_path(s) is None:
        return False
    rows = scene_checks(step)
    if not rows:
        return False
    state = getattr(s, "check_state", None) or {}
    return not any((state.get(c.get("id")) or {}).get("status") == "pass" for c in rows)


def _launching(s: Any) -> bool:
    last = oia._state(s)["launched"].get(str(oia.blend_path(s)))
    return last is not None and oia._now(s) - last < oia.LAUNCH_GRACE_S


def card_for(step: dict, kind: str) -> dict | None:
    if kind == "running":
        title, body = RUNNING_TITLE, RUNNING_BODY
    elif kind == "closed":
        title, body = CLOSED_TITLE, CLOSED_BODY
    else:
        return None
    return {"stepId": step["id"], "kind": "step", "title": title, "body": body, "actions": ["open_in_app"],
            "setup": {"editorNeeded": False, "items": [], "actionLabels": LABELS, "holdVideo": False}}


async def tick(s: Any, probe: Any = None) -> bool:
    """One look when it is due. -> True when the card went out. Never raises."""
    try:
        step = getattr(s, "step", None)
        if not _applies(s, step):
            return False
        st = _state(s)
        now = s.clock()
        if _launching(s):  # the learner just pressed Open in Blender: the bridge is still coming up
            return False
        if st["done"] or now - getattr(s, "step_t0", now) < AFTER_S:
            return False
        if st["looked"] is not None and now - st["looked"] < EVERY_S:
            return False
        st["looked"] = now
        kind = await asyncio.to_thread(probe or _probe)
        card = card_for(step, kind)
        if card is None or getattr(s, "step", None) is not step or getattr(s, "passed", False):
            return False
        if await s._emit_card(card, window_s=60.0):
            st["done"] = True
            log.info("blender_nobridge: %s -> %r", kind, card["title"])
            return True
    except Exception:  # noqa: BLE001  a hint about the bridge never breaks the lesson
        log.exception("blender_nobridge failed")
    return False

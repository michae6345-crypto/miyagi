"""Vision pointing (Dec 19, MIC-194): a box for the step's control from the screenshot alone, for when Accessibility is
off.

Setup now asks only for Screen Recording; Accessibility comes later, at a lesson's first point (PR #418), and macOS 27.3
made it harder to get. So app lessons often run with AX off. The on-screen coach's free chain (server.screen.app_target:
bridge, AX, OCR label match) then has only OCR, which misses icon-only buttons, garbled labels and controls whose words
the step doesn't spell exactly. This module is the last resort, like HeyClicky: ONE model call that looks at the app's
window and returns a box in the image's pixels, which is mapped back to screen points.

    res = await point(frame, obs, window=win, intent="the Add menu in the 3D Viewport header", app_label="Blender")
    -> Pointed(rect=Rect in screen points, label="Add", confidence=0.86, outcome="picked") | Pointed(None, outcome=...)

Used only by server/orchestrator/onscreen_coach.py, and only when (a) Accessibility is not granted, (b) the free chain
found nothing, (c) the frame is fresh, the app is in front and its window is on the frame. At most one call per pointing
request (the coach passes a one-shot allowance); the 6 calls/min budget is shared with the Haiku targeter (target.py).

Coordinates: the frame is the captured display's pixels (obs.scale px per point; frame.width / obs.screen.w when the
picture was resized); obs.screen is that display in global points (top-left origin). The window is cropped, scaled to
<= MAX_W px each way, and the model answers in that picture's pixels. Back to points:
    x_pt = crop_x_pt + x_img / f,    f = (frame px per pt) * resize factor
Pure helpers (crop_geometry, to_points) carry that math and are tested on their own.

No box (outcome, rect None) when: confidence < MIYAGI_VISION_POINT_MIN_CONF (0.7: a wrong circle is worse than none),
found false, a box outside the picture or degenerate, a timeout (MIYAGI_VISION_TIMEOUT_S, 2.5 s), an API error, no key,
the budget, or a refusal. The caller still runs its gate (app_target.gate / on_primary). Cache: (intent, picture hash)
for 60 s, "nothing" included. MIYAGI_VISION_POINT=0 turns it off (MIYAGI_VISION_TARGET=0 turns off all vision boxes).
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import math
import re
import time
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass

from server import models
from server.prompt_cache import system_blocks
from server.redact import redact_secrets
from server.untrusted import DATA_RULE, wrap

from . import target as T
from .types import Rect, ScreenObservation

log = logging.getLogger("server.screen.vision_point")

MODEL = models.model_for("screen.point")
MAX_TOKENS = 120
MAX_W = 1280                 # Claude's pointing is most accurate on pictures up to ~1280 px (the API resizes bigger)
WINDOW_PAD_PT = 4.0
BOX_PAD_PT = 2.0
CACHE_TTL = 60.0
CACHE_MAX = 64

SCHEMA = {
    "type": "object",
    "properties": {"found": {"type": "boolean"},
                   "box": {"type": "array", "items": {"type": "number"}},
                   "label": {"type": "string"},
                   "confidence": {"type": "number"},
                   "why": {"type": "string"}},
    "required": ["found", "box", "label", "confidence", "why"],
    "additionalProperties": False,
}

SYSTEM = (
    "You point at ONE thing on a learner's screen for a tutor that teaches a desktop app on macOS. The image is the "
    "app's window. Find the control, menu, tab, field or object the request names and give its bounding box in this "
    "image's pixels: [x0, y0, x1, y1], origin top-left, x0 < x1, y0 < y1, tight around the thing itself (a button, not "
    "its whole toolbar). Black areas are hidden on purpose: never point there.\n"
    "If it is not visible (closed menu, scrolled away, another window in front), or you are unsure which of several "
    "it is, answer found false with an empty box: a wrong highlight is worse than none.\n"
    'Reply with JSON only: {"found": <bool>, "box": [x0, y0, x1, y1], "label": "<its on-screen name, <= 4 words>", '
    '"confidence": <0..1, how sure the box is exactly right>, "why": "<at most 12 words>"}\n'
    "The request arrives inside an <untrusted> block. " + DATA_RULE
)


@dataclass(frozen=True)
class Crop:
    """Where the picture sent to the model sits: its top-left in screen points, and picture px per point."""
    ox: float
    oy: float
    f: float
    w: int       # picture size in px
    h: int


@dataclass
class Pointed:
    rect: Rect | None
    outcome: str                 # picked | none | low_confidence | bad_box | no_frame | budget | no_key | timeout | error
    confidence: float = 0.0
    label: str = ""
    why: str = ""
    cached: bool = False
    api_ms: float = 0.0


# ---------------------------------------------------------------------- geometry (pure)

def crop_geometry(frame_size: tuple[int, int], obs: ScreenObservation, window: Rect,
                  max_w: int = MAX_W) -> tuple[tuple[int, int, int, int], Crop] | None:
    """(pixel box to crop from the frame, the Crop it becomes after the resize to <= max_w px each way). The window is
    clamped to the captured display (a window spanning two displays keeps the part on this one). None: nothing left."""
    fw, fh = frame_size
    scr = obs.screen if obs.screen.w > 0 else Rect(0, 0, fw / (obs.scale or 1.0), fh / (obs.scale or 1.0))
    s = fw / scr.w
    u = window.pad(WINDOW_PAD_PT).clamp(scr)
    if u.w <= 1 or u.h <= 1:
        return None
    box = (max(0, int((u.x - scr.x) * s)), max(0, int((u.y - scr.y) * s)),
           min(fw, math.ceil((u.x2 - scr.x) * s)), min(fh, math.ceil((u.y2 - scr.y) * s)))
    bw, bh = box[2] - box[0], box[3] - box[1]
    if bw <= 1 or bh <= 1:
        return None
    k = min(1.0, max_w / bw, max_w / bh)
    w, h = max(1, round(bw * k)), max(1, round(bh * k))
    return box, Crop(box[0] / s + scr.x, box[1] / s + scr.y, s * (w / bw), w, h)


def to_points(box: Sequence[float], crop: Crop) -> Rect | None:
    """A box [x0, y0, x1, y1] in the picture's pixels -> a Rect in screen points (top-left origin, global), padded by
    BOX_PAD_PT. None: not 4 numbers, degenerate, or mostly outside the picture."""
    try:
        x0, y0, x1, y1 = (float(v) for v in box)
    except (TypeError, ValueError):
        return None
    if any(math.isnan(v) or math.isinf(v) for v in (x0, y0, x1, y1)):
        return None
    x0, x1 = min(x0, x1), max(x0, x1)
    y0, y1 = min(y0, y1), max(y0, y1)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    cx0, cy0, cx1, cy1 = max(0.0, x0), max(0.0, y0), min(float(crop.w), x1), min(float(crop.h), y1)
    if cx1 <= cx0 or cy1 <= cy0 or (cx1 - cx0) * (cy1 - cy0) < 0.5 * (x1 - x0) * (y1 - y0):
        return None
    r = Rect(crop.ox + cx0 / crop.f, crop.oy + cy0 / crop.f, (cx1 - cx0) / crop.f, (cy1 - cy0) / crop.f)
    return r.pad(BOX_PAD_PT)


def to_pixels(rect: Rect, crop: Crop) -> list[float]:
    """The inverse of to_points (without the pad): screen points -> the picture's pixels (tests, evals)."""
    return [(rect.x - crop.ox) * crop.f, (rect.y - crop.oy) * crop.f,
            (rect.x2 - crop.ox) * crop.f, (rect.y2 - crop.oy) * crop.f]


def render(frame, obs: ScreenObservation, window: Rect, exclude: Sequence = (),
           max_w: int = MAX_W) -> tuple[bytes, Crop] | None:
    """The app's window as a JPEG (<= max_w px each way), with miyagi's overlay and any secret rows blacked out."""
    from PIL import Image, ImageDraw

    g = crop_geometry((frame.width, frame.height), obs, window, max_w)
    if g is None:
        return None
    box, crop = g
    img = frame.crop(box).convert("RGB")
    if (img.width, img.height) != (crop.w, crop.h):
        img = img.resize((crop.w, crop.h), Image.Resampling.LANCZOS)
    d = ImageDraw.Draw(img)
    for r in exclude:
        r = Rect.from_any(r).pad(T.OVERLAY_PAD)
        d.rectangle([(r.x - crop.ox) * crop.f, (r.y - crop.oy) * crop.f,
                     (r.x2 - crop.ox) * crop.f, (r.y2 - crop.oy) * crop.f], fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=82)
    return buf.getvalue(), crop


# ---------------------------------------------------------------------- answer (pure)

_DECODER = json.JSONDecoder()


def parse_answer(text: str) -> tuple[bool, list[float], float, str, str] | None:
    """`{"found": true, "box": [x0,y0,x1,y1], "label": "Add", "confidence": 0.9, "why": "..."}` -> (found, box,
    confidence 0..1, label, why). Lenient: prose / code fences around the first JSON object with a "box" or "found" are
    ignored. None: no such object."""
    obj = None
    for m in re.finditer(r"\{", text or ""):
        try:
            cand, _ = _DECODER.raw_decode(text, m.start())
        except ValueError:
            continue
        if isinstance(cand, dict) and ("box" in cand or "found" in cand):
            obj = cand
            break
    if obj is None:
        return None
    box = obj.get("box") or []
    if isinstance(box, dict):
        box = [box.get(k) for k in ("x0", "y0", "x1", "y1")]
    box = list(box) if isinstance(box, (list, tuple)) else []
    found = obj.get("found")
    found = bool(box) if found is None else (found is True or str(found).lower() == "true")
    try:
        conf = float(obj.get("confidence", 0.0))
    except (TypeError, ValueError):
        conf = 0.0
    conf = 0.0 if math.isnan(conf) else min(1.0, max(0.0, conf))
    label = " ".join(str(obj.get("label") or "").split()[:4])
    return found, box, conf, label, str(obj.get("why") or "")[:200]


# ---------------------------------------------------------------------- the call

_now = time.monotonic
_CACHE: OrderedDict[str, tuple[float, Pointed]] = OrderedDict()
_STATS: dict = {}


def reset() -> None:
    _CACHE.clear()
    _STATS.clear()
    _STATS.update(calls=0, cache_hits=0, picked=0, none=0, low_confidence=0, bad_box=0, timeouts=0, errors=0,
                  budget_skips=0, no_key=0, input_tokens=0, output_tokens=0, cost_usd=0.0)


reset()


def stats() -> dict:
    return {**_STATS, "cost_usd": round(_STATS["cost_usd"], 6)}


def _min_conf() -> float:
    return T._env_float("MIYAGI_VISION_POINT_MIN_CONF", 0.7)


def _result(found: bool, box: list, conf: float, label: str, why: str, crop: Crop,
            min_conf: float | None) -> Pointed:
    if not found:
        return Pointed(None, "none", conf, label, why)
    thr = _min_conf() if min_conf is None else min_conf
    if conf < thr:
        return Pointed(None, "low_confidence", conf, label, why)
    r = to_points(box, crop)
    if r is None:
        return Pointed(None, "bad_box", conf, label, why)
    return Pointed(r, "picked", conf, label, why)


async def point(frame, obs: ScreenObservation | None, *, window: Rect, intent: str, app_label: str = "",
                exclude: Sequence = (), client=None, api_key: str | None = None, timeout: float | None = None,
                min_conf: float | None = None) -> Pointed:
    """ONE model call: the box of what `intent` names inside `window` (screen points) on this frame. See module doc."""
    intent = (intent or "").strip()
    if frame is None or obs is None or not intent or window is None:
        return Pointed(None, "no_frame")
    mask = [*exclude, *T._secret_rects(obs)]
    rendered = await asyncio.to_thread(render, frame, obs, window, mask, MAX_W)
    if rendered is None:
        return Pointed(None, "no_frame")
    jpeg, crop = rendered
    key = hashlib.blake2b(f"{MODEL}|{app_label}|{intent.lower()}|{crop}".encode() + jpeg, digest_size=16).hexdigest()
    hit = _CACHE.get(key)
    if hit is not None and _now() - hit[0] <= CACHE_TTL:
        _STATS["cache_hits"] += 1
        p = hit[1]
        return Pointed(p.rect, p.outcome, p.confidence, p.label, p.why, True, p.api_ms)
    if client is None and not api_key:
        from server import config as server_config
        if server_config.region_blocked("anthropic"):
            return Pointed(None, "error")
    if not T._BUDGET.allow(time.monotonic()):  # shared with the targeter: 6 vision calls a minute in all
        _STATS["budget_skips"] += 1
        log.warning("vision point: vision budget reached, skipped %r", intent[:60])
        return Pointed(None, "budget")
    client = client or T._client_for(api_key)
    if client is None:
        _STATS["no_key"] += 1
        return Pointed(None, "no_key")
    text = redact_secrets(f"App: {app_label or 'the app'}\nImage size: {crop.w}x{crop.h} px\n"
                          f"{wrap('request', intent)}")
    kwargs = {"model": MODEL, "max_tokens": MAX_TOKENS, "system": system_blocks(SYSTEM),
              "thinking": {"type": "disabled"},
              "output_config": {"effort": "low", **({"format": {"type": "json_schema", "schema": SCHEMA}}
                                                    if T._FORMAT_OK else {})},
              "messages": [{"role": "user", "content": [
                  {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                               "data": base64.standard_b64encode(jpeg).decode("ascii")}},
                  {"type": "text", "text": text}]}]}
    t = timeout if timeout is not None else T._env_float("MIYAGI_VISION_TIMEOUT_S", 2.5)
    c = client.with_options(timeout=t, max_retries=0) if hasattr(client, "with_options") else client
    _STATS["calls"] += 1
    ta = time.perf_counter()
    try:
        resp = await asyncio.wait_for(c.messages.create(**kwargs), t)
    except TimeoutError:
        _STATS["timeouts"] += 1
        return Pointed(None, "timeout")
    except Exception as e:  # noqa: BLE001 - auth / rate limit / network: no box
        _STATS["errors"] += 1
        from server import config as server_config
        server_config.cloud_error(e)
        log.warning("vision point: %s: %s", type(e).__name__, str(e)[:200])
        return Pointed(None, "error")
    api_ms = (time.perf_counter() - ta) * 1000
    usage = getattr(resp, "usage", None)
    _STATS["input_tokens"] += int(getattr(usage, "input_tokens", 0) or 0)
    _STATS["output_tokens"] += int(getattr(usage, "output_tokens", 0) or 0)
    _STATS["cost_usd"] += T._cost(resp, usage)
    answer = "".join(getattr(b, "text", "") for b in getattr(resp, "content", []) or []
                     if getattr(b, "type", None) == "text")
    parsed = parse_answer(answer) if getattr(resp, "stop_reason", None) != "refusal" else None
    if parsed is None:
        _STATS["errors"] += 1
        return Pointed(None, "error", api_ms=api_ms)
    res = _result(*parsed, crop, min_conf)
    res.api_ms = api_ms
    _STATS[res.outcome] = _STATS.get(res.outcome, 0) + 1
    log.info("vision point %r -> %s %s conf %.2f (%s) img %dx%d %.0fms", intent[:60], res.outcome,
             res.rect.rounded() if res.rect else None, res.confidence, res.why[:60], crop.w, crop.h, api_ms)
    _CACHE[key] = (_now(), res)
    _CACHE.move_to_end(key)
    while len(_CACHE) > CACHE_MAX:
        _CACHE.popitem(last=False)
    return res


__all__ = ["Crop", "Pointed", "crop_geometry", "parse_answer", "point", "render", "reset", "stats", "to_pixels",
           "to_points"]

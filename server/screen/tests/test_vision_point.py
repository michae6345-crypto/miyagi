"""server.screen.vision_point (MIC-194): a box from the screenshot alone when Accessibility is off. OFFLINE: a stub
client, recorded fixtures, no network.

What these tests can say: the picture sent (crop to the app's window, <= 1280 px, overlay blacked out), the request
(model, tokens, schema), how a box in the picture's pixels maps back to screen points (Retina, a resized frame, a
display that is not at the origin), and the refusals (low confidence, found false, a bad box, budget, timeout, cache).
What they can't say: how often the real model's box is right. `test_offline_eval_*` measure the plumbing with a
"perfect pointer" stub that finds a painted marker in the picture it was actually sent.
"""
import asyncio
import io
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

PIL = pytest.importorskip("PIL")
from PIL import Image, ImageDraw

from server.screen import app_target as AT
from server.screen import target as T
from server.screen import vision_point as VP
from server.screen.types import Rect, ScreenObservation, Window

FIX = Path(__file__).resolve().parent.parent / "fixtures"
MAGENTA = (255, 0, 255)


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    for k in ("MIYAGI_VISION_MAX_CALLS_PER_MIN", "MIYAGI_VISION_POINT_MIN_CONF", "MIYAGI_VISION_TIMEOUT_S"):
        monkeypatch.delenv(k, raising=False)
    T.reset()
    VP.reset()
    yield
    T.reset()
    VP.reset()


class Stub:
    """AsyncAnthropic look-alike; `answer` is a string or fn(kwargs, picture) -> string."""

    def __init__(self, answer=None, delay=0.0, exc=None, stop_reason="end_turn"):
        self.answer, self.delay, self.exc, self.stop_reason = answer, delay, exc, stop_reason
        self.calls: list[dict] = []
        self.messages = self

    def with_options(self, **kw):
        return self

    async def create(self, **kw):
        self.calls.append(kw)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.exc:
            raise self.exc
        pic = picture(kw)
        text = self.answer(kw, pic) if callable(self.answer) else self.answer
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)], stop_reason=self.stop_reason,
                               usage=SimpleNamespace(input_tokens=1500, output_tokens=30), model="claude-haiku-5-5")


def picture(kw) -> Image.Image:
    import base64

    data = kw["messages"][0]["content"][0]["source"]["data"]
    return Image.open(io.BytesIO(base64.standard_b64decode(data))).convert("RGB")


def ans(box, conf=0.9, found=True, label="Add"):
    return json.dumps({"found": found, "box": box, "label": label, "confidence": conf, "why": "ok"})


def marker_box(pic: Image.Image) -> list[float] | None:
    """The bbox of the magenta marker in the picture (JPEG-tolerant): what a perfect pointer would answer."""
    from PIL import ImageChops

    r, g, b = pic.split()
    m = ImageChops.multiply(ImageChops.multiply(r.point(lambda v: 255 if v > 200 else 0),
                                                b.point(lambda v: 255 if v > 200 else 0)),
                            g.point(lambda v: 255 if v < 80 else 0))
    bb = m.getbbox()
    return list(bb) if bb else None


def perfect(kw, pic):
    b = marker_box(pic)
    return ans(b) if b else ans([], found=False)


def obs_for(screen: Rect, scale: float, windows=(), app="Blender", blocks=()) -> ScreenObservation:
    import time

    return ScreenObservation(t=time.time(), app=app, windows=list(windows), blocks=list(blocks), screen=screen,
                             scale=scale)


def frame_with_marker(screen: Rect, scale: float, target: Rect, size: tuple[int, int] | None = None) -> Image.Image:
    """A frame of the display (scale px per pt, or resized to `size`) with the target painted magenta, placed with
    the plain formula px = (pt - display origin) * px_per_pt (independent of vision_point's crop math)."""
    w, h = size or (round(screen.w * scale), round(screen.h * scale))
    s = w / screen.w
    img = Image.new("RGB", (w, h), (40, 40, 40))
    d = ImageDraw.Draw(img)
    d.rectangle([(target.x - screen.x) * s, (target.y - screen.y) * s,
                 (target.x2 - screen.x) * s - 1, (target.y2 - screen.y) * s - 1], fill=MAGENTA)
    return img


def run(coro):
    return asyncio.run(coro)


def near(a: Rect, b: Rect, tol: float) -> bool:
    return all(abs(x - y) <= tol for x, y in ((a.x, b.x), (a.y, b.y), (a.x2, b.x2), (a.y2, b.y2)))


# ---------------------------------------------------------------------- geometry

@pytest.mark.parametrize("screen,scale,window", [
    (Rect(0, 0, 1728, 1117), 2.0, Rect(0, 33, 1320, 1000)),          # Retina laptop, window at the origin
    (Rect(0, 0, 1920, 1080), 1.0, Rect(200, 100, 1000, 700)),        # 1x external display
    (Rect(1728, 0, 2560, 1440), 2.0, Rect(1900, 120, 1400, 900)),    # a display right of the primary
    (Rect(-1440, -900, 1440, 900), 2.0, Rect(-1300, -800, 1000, 700)),  # left of and above the primary
])
def test_to_points_inverts_to_pixels_on_any_display(screen, scale, window):
    o = obs_for(screen, scale)
    _, crop = VP.crop_geometry((round(screen.w * scale), round(screen.h * scale)), o, window)
    assert crop.w <= VP.MAX_W and crop.h <= VP.MAX_W
    target = Rect(window.x + 100, window.y + 50, 60, 24)
    r = VP.to_points(VP.to_pixels(target, crop), crop)
    assert near(r, target.pad(VP.BOX_PAD_PT), 0.01)


def test_crop_uses_frame_width_not_backing_scale_when_the_frame_was_resized():
    screen = Rect(0, 0, 1728, 1117)
    o = obs_for(screen, 2.0)                       # obs.scale says 2, but the frame is 1728 px wide (1 px per pt)
    _, crop = VP.crop_geometry((1728, 1117), o, Rect(0, 33, 800, 600))
    assert crop.f == pytest.approx(1.0, abs=0.01)  # no resize needed: 808 px wide crop, 1 px per pt


def test_a_window_spanning_two_displays_is_cut_to_the_captured_one():
    screen = Rect(0, 0, 1000, 800)
    o = obs_for(screen, 2.0)
    box, crop = VP.crop_geometry((2000, 1600), o, Rect(600, 100, 900, 500))
    assert box[2] == 2000                          # clamped at the display's right edge
    assert crop.ox == pytest.approx(596.0)


def test_window_off_the_display_gives_nothing():
    o = obs_for(Rect(0, 0, 1000, 800), 2.0)
    assert VP.crop_geometry((2000, 1600), o, Rect(1200, 100, 300, 300)) is None


@pytest.mark.parametrize("box", [[10, 10, 11, 11], ["a", 1, 2, 3], [1, 2, 3], [5000, 5000, 5100, 5100],
                                 [float("nan"), 0, 10, 10]])
def test_bad_boxes_map_to_nothing(box):
    crop = VP.Crop(0, 0, 1.0, 800, 600)
    assert VP.to_points(box, crop) is None


def test_swapped_corners_are_normalized():
    crop = VP.Crop(100, 50, 2.0, 800, 600)
    r = VP.to_points([60, 40, 20, 20], crop)
    assert near(r, Rect(110, 60, 20, 10).pad(VP.BOX_PAD_PT), 0.01)


# ---------------------------------------------------------------------- parsing

def test_parse_answer_lenient():
    assert VP.parse_answer('```json\n{"found": true, "box": [1,2,30,40], "label": "Add Modifier now please", '
                           '"confidence": 0.8, "why": "x"}\n```') == (True, [1, 2, 30, 40], 0.8, "Add Modifier now please", "x")
    assert VP.parse_answer('{"found": false, "box": [], "label": "", "confidence": 0.95, "why": "closed"}')[0] is False
    assert VP.parse_answer("no json here") is None
    assert VP.parse_answer('{"box": {"x0": 1, "y0": 2, "x1": 3, "y1": 4}, "confidence": 2}')[1:3] == ([1, 2, 3, 4], 1.0)


# ---------------------------------------------------------------------- the call

SCREEN = Rect(0, 0, 1728, 1117)
WIN = Rect(100, 60, 1200, 800)
ADD = Rect(400, 120, 40, 20)


def setup_frame(target=ADD, size=None):
    return frame_with_marker(SCREEN, 2.0, target, size), obs_for(SCREEN, 2.0, [Window("Blender", "x", WIN)])


def test_perfect_pointer_lands_on_the_target():
    frame, o = setup_frame()
    stub = Stub(perfect)
    res = run(VP.point(frame, o, window=WIN, intent='Point at: "Add"', app_label="Blender", client=stub))
    assert res.outcome == "picked"
    assert near(res.rect, ADD.pad(VP.BOX_PAD_PT), 2.0)     # within 2 pt after crop + resize + JPEG
    kw = stub.calls[0]
    assert kw["model"] == VP.MODEL and kw["max_tokens"] == VP.MAX_TOKENS
    assert kw["thinking"] == {"type": "disabled"} and "temperature" not in kw
    assert kw["output_config"]["format"]["schema"] == VP.SCHEMA
    pic = picture(kw)
    assert max(pic.size) <= VP.MAX_W
    assert "<untrusted" in kw["messages"][0]["content"][1]["text"]


def test_overlay_is_blacked_out_in_the_picture():
    frame, o = setup_frame()
    stub = Stub(perfect)
    res = run(VP.point(frame, o, window=WIN, intent="x", client=stub, exclude=[ADD.to_dict()]))
    assert res.outcome == "none" and res.rect is None          # the marker sat under our overlay: never shown


@pytest.mark.parametrize("answer,outcome", [
    (ans([1, 1, 50, 30], conf=0.5), "low_confidence"),
    (ans([], found=False, conf=0.95), "none"),
    (ans([9000, 9000, 9100, 9100]), "bad_box"),
    ("garbled", "error"),
])
def test_refusals(answer, outcome):
    frame, o = setup_frame()
    res = run(VP.point(frame, o, window=WIN, intent="x", client=Stub(answer)))
    assert res.outcome == outcome and res.rect is None


def test_min_conf_env(monkeypatch):
    monkeypatch.setenv("MIYAGI_VISION_POINT_MIN_CONF", "0.4")
    frame, o = setup_frame()
    assert run(VP.point(frame, o, window=WIN, intent="x", client=Stub(ans([1, 1, 50, 30], conf=0.5)))).outcome == "picked"


def test_timeout_error_refusal_no_key():
    frame, o = setup_frame()
    assert run(VP.point(frame, o, window=WIN, intent="x", client=Stub(perfect, delay=0.5), timeout=0.05)).outcome == "timeout"
    VP.reset()
    assert run(VP.point(frame, o, window=WIN, intent="y", client=Stub(exc=RuntimeError("boom")))).outcome == "error"
    assert run(VP.point(frame, o, window=WIN, intent="z", client=Stub(perfect, stop_reason="refusal"))).outcome == "error"
    assert run(VP.point(frame, o, window=WIN, intent="w")).outcome in ("no_key", "error")   # no key in tests


def test_cache_and_shared_budget(monkeypatch):
    frame, o = setup_frame()
    stub = Stub(perfect)
    a = run(VP.point(frame, o, window=WIN, intent="x", client=stub))
    b = run(VP.point(frame, o, window=WIN, intent="x", client=stub))
    assert len(stub.calls) == 1 and b.cached and b.rect == a.rect
    monkeypatch.setenv("MIYAGI_VISION_MAX_CALLS_PER_MIN", "2")
    T._BUDGET.calls.clear()
    import time
    T._BUDGET.calls.extend([time.monotonic()] * 2)                # the targeter spent the minute's budget
    assert run(VP.point(frame, o, window=WIN, intent="new", client=stub)).outcome == "budget"
    assert len(stub.calls) == 1


def test_no_frame():
    assert run(VP.point(None, None, window=WIN, intent="x", client=Stub(perfect))).outcome == "no_frame"
    frame, o = setup_frame()
    assert run(VP.point(frame, o, window=WIN, intent="  ", client=Stub(perfect))).outcome == "no_frame"


# ---------------------------------------------------------------------- offline eval on recorded screens

APP = {"tool": "Code", "label": "Code"}


def _fixture(name):
    o = ScreenObservation.from_dict(json.loads((FIX / f"{name}.ocr.json").read_text(encoding="utf-8")))
    truth = json.loads((FIX / f"{name}.truth.json").read_text(encoding="utf-8"))
    return Image.open(FIX / f"{name}.png").convert("RGB"), o, truth


def _cases():
    """(fixture, step, truth rect in points, OCR can read its words?) on the recorded VS Code windows."""
    out = []
    for name in ("vscode_window_calc_clean", "vscode_window_calc_hover", "vscode_window_notes_inline_chat"):
        _, _, tr = _fixture(name)
        cc = tr["command_center"]
        out.append((name, {"id": "cc", "instructions": f"Click \"{cc['text']}\" in the title bar."}, Rect.from_any(cc)))
        for item, p in (tr.get("explorer_items") or {}).items():
            out.append((name, {"id": item, "instructions": f"Click \"{item}\" in the Explorer."},
                        Rect(p["x"], p["y"] - 8, 70, 16)))
        for k, words in (("hover", "the hover tooltip"), ("inline_chat", "the inline chat box")):
            if k in tr:
                out.append((name, {"id": k, "instructions": f"Close {words} over the code."}, Rect.from_any(tr[k])))
    return out


def _hit(r: Rect | None, truth: Rect) -> bool:
    return r is not None and truth.pad(4).contains_point(r.cx, r.cy)


def test_offline_eval_ocr_then_vision_on_recorded_screens(capsys):
    """AX off on three recorded VS Code windows: the free OCR label match first, then the vision fallback with a
    perfect pointer (the truth painted magenta on the frame, found again in the picture the stub was sent). Measures
    the plumbing (crop, resize, mapping back, gate), not the model. AX itself can't run here (no AX fixtures)."""
    rows, ocr_hits, vision_hits, total = [], 0, 0, 0
    for name, step, truth in _cases():
        frame, o, _ = _fixture(name)
        win = AT.app_window(o, AT._names(APP))
        t = AT.resolve(step, APP, o, (), front="Code", now=o.t, bridge=lambda: None, ax_fn=lambda *a, **k: None)
        ocr_ok = t is not None and _hit(t.rect, truth)
        got = t.rect if ocr_ok else None
        via = "ocr" if ocr_ok else "-"
        if not ocr_ok:
            painted = frame.copy()
            ImageDraw.Draw(painted).rectangle(
                [truth.x * o.scale, truth.y * o.scale, truth.x2 * o.scale - 1, truth.y2 * o.scale - 1], fill=MAGENTA)
            res = run(VP.point(painted, o, window=win, intent=step["instructions"], client=Stub(perfect)))
            got = AT.gate(res.rect, win, ())
            via = "vision" if _hit(got, truth) else "miss"
        total += 1
        ocr_hits += ocr_ok
        vision_hits += via == "vision"
        rows.append(f"{name:<34} {step['id']:<14} {via}")
    with capsys.disabled():
        print("\nvision pointing, AX off (offline, perfect pointer):\n" + "\n".join(rows)
              + f"\nOCR {ocr_hits}/{total}, OCR+vision {ocr_hits + vision_hits}/{total}")
    assert ocr_hits + vision_hits == total
    assert vision_hits >= 2              # hover / inline chat have no words to match: only vision finds them

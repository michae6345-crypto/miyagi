"""Find-the-button eval for the vision pointing fallback (server/screen/vision_point.py, MIC-194, PR #430).

What it measures, per case (a screenshot, the step's words, the true box in screen points):
  hit      the box miyagi would circle has its centre inside the true box (padded 4 pt, as the coach's own checks)
  wrong    a box was circled but it is not the thing (the costly failure: the learner clicks the wrong control)
  none     no box (found false, below the confidence floor, timeout, error)
On the 'absent' cases (the thing is not on screen) the only right answer is none.

Cases: evals/vision_point/cases.json (real Blender 4.0 and LibreOffice Calc screens, recorded on Linux at scale 1)
plus the three recorded VS Code windows in server/screen/fixtures (Mac, scale 2). Excel itself can't run in the cloud
container, so LibreOffice Calc stands in for a spreadsheet toolbar.

    # live: real model calls (needs ANTHROPIC_API_KEY). ~45 calls, about $0.10 on Haiku. Writes results/<stamp>.jsonl
    python -m evals.vision_point.run --live [--repeat 3] [--model claude-haiku-5-5] [--timeout 2.5]
    # recompute the table from a live run, with every confidence floor (no calls)
    python -m evals.vision_point.run --replay evals/vision_point/results/<file>.jsonl
    # offline: the pipeline with an oracle model (crop, resize, mapping back, floors); no key, no network
    python -m evals.vision_point.run --oracle
    # how far off can the model's box be? (the oracle's boxes pushed 4, 8, 12 px)
    python -m evals.vision_point.run --oracle --jitter 0,4,8,12
    # sizes only: how big each target is in the picture the model sees, and the tokens/cost of one call
    python -m evals.vision_point.run --sizes

Live runs set the confidence floor to 0 so every answer is kept; the table then shows each floor (0.5 .. 0.9) from
the same answers. The budget and the cache are reset before every call, so cases never share an answer.
Run from the repo root with the engine's venv (server deps installed).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from server.screen import app_target as AT
from server.screen import target as T
from server.screen import vision_point as VP
from server.screen.types import Rect, ScreenObservation, Window

HERE = Path(__file__).resolve().parent
FIX = ROOT / "server" / "screen" / "fixtures"
FLOORS = (0.0, 0.5, 0.6, 0.7, 0.8, 0.9)
HIT_PAD = 4.0
# Haiku 5.5 list price, $ per million tokens (input, output). Only for the --sizes estimate; live runs use the
# engine's own price table (server.lesson.cost) through vision_point's stats.
EST_PRICE = (1.0, 5.0)


@dataclass
class Case:
    app: str
    screen: str
    id: str
    kind: str              # text | icon | object | absent
    intent: str
    truth: Rect | None
    frame: Image.Image
    obs: ScreenObservation
    window: Rect


def _rect(v) -> Rect:
    return Rect(*map(float, v)) if isinstance(v, (list, tuple)) else Rect.from_any(v)


def load_cases() -> list[Case]:
    spec = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    out: list[Case] = []
    for sid, s in spec["screens"].items():
        frame = Image.open(HERE / s["png"]).convert("RGB")
        win = _rect(s["window"])
        obs = ScreenObservation(t=time.time(), app=s["app"], windows=[Window(s["app"], "", win)], blocks=[],
                                screen=_rect(s["screen"]), scale=float(s["scale"]))
        geom_file = HERE / "shots" / f"{sid}.geom.json"
        objs = {}
        if geom_file.exists():
            g = json.loads(geom_file.read_text(encoding="utf-8"))
            for a in g["areas"]:
                objs.update(a.get("objects") or {})
        for c in spec["cases"]:
            if c["screen"] != sid:
                continue
            truth = _rect(objs[c["geom"]]) if c.get("geom") else (_rect(c["box"]) if c.get("box") else None)
            out.append(Case(s["app"], sid, c["id"], c["kind"], c["intent"], truth, frame, obs, win))
    out += vscode_cases()
    return out


def vscode_cases() -> list[Case]:
    """The three recorded VS Code windows (same cases as server/screen/tests/test_vision_point.py's offline eval)."""
    app = {"tool": "Code", "label": "Code"}
    out = []
    for name in ("vscode_window_calc_clean", "vscode_window_calc_hover", "vscode_window_notes_inline_chat"):
        obs = ScreenObservation.from_dict(json.loads((FIX / f"{name}.ocr.json").read_text(encoding="utf-8")))
        tr = json.loads((FIX / f"{name}.truth.json").read_text(encoding="utf-8"))
        frame = Image.open(FIX / f"{name}.png").convert("RGB")
        win = AT.app_window(obs, AT._names(app))
        cc = tr["command_center"]
        items = [("cc", "text", f"Click \"{cc['text']}\" in the title bar.", Rect.from_any(cc))]
        for item, p in (tr.get("explorer_items") or {}).items():
            items.append((item, "text", f"Click \"{item}\" in the Explorer.", Rect(p["x"], p["y"] - 8, 70, 16)))
        for k, words in (("hover", "the hover tooltip"), ("inline_chat", "the inline chat box")):
            if k in tr:
                items.append((k, "object", f"Close {words} over the code.", Rect.from_any(tr[k])))
        for cid, kind, intent, truth in items:
            out.append(Case("VS Code", name, cid, kind, intent, truth, frame, obs, win))
    return out


# ---------------------------------------------------------------------- scoring (pure)

def judge(rect: Rect | None, conf: float, truth: Rect | None, floor: float) -> str:
    """hit | wrong | none for one answer at one confidence floor."""
    if rect is None or conf < floor:
        return "none"
    if truth is None:
        return "wrong"
    return "hit" if truth.pad(HIT_PAD).contains_point(rect.cx, rect.cy) else "wrong"


def table(rows: list[dict]) -> str:
    """Hit / wrong / none per floor, overall and per app and kind; then latency and cost."""
    def score(sub, floor):
        n = len(sub)
        res = [judge(_rect(r["rect"]) if r["rect"] else None, r["conf"], _rect(r["truth"]) if r["truth"] else None,
                     floor) for r in sub]
        absent = [x for x, r in zip(res, sub) if r["kind"] == "absent"]
        return (f"hit {res.count('hit'):>3}/{n:<3} wrong {res.count('wrong'):>3}  none {res.count('none'):>3}"
                + (f"  (absent right {absent.count('none')}/{len(absent)})" if absent else ""))

    lines = [f"{len(rows)} answers, {len({(r['app'], r['screen'], r['id']) for r in rows})} cases"]
    for f in FLOORS:
        lines.append(f"floor {f:.1f}: {score(rows, f)}")
    lines.append("")
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(f"app  {r['app']}", []).append(r)
        groups.setdefault(f"kind {r['kind']}", []).append(r)
    floor = float(os.environ.get("MIYAGI_VISION_POINT_MIN_CONF", "0.7"))
    lines.append(f"at floor {floor:.1f}:")
    for g in sorted(groups):
        lines.append(f"  {g:<44} {score(groups[g], floor)}")
    ms = [r["api_ms"] for r in rows if r.get("api_ms")]
    if ms:
        ms.sort()
        p = lambda q: ms[min(len(ms) - 1, int(q * len(ms)))]
        lines.append(f"\nlatency ms: p50 {p(.5):.0f}  p90 {p(.9):.0f}  max {ms[-1]:.0f}  "
                     f"timeouts {sum(r['outcome'] == 'timeout' for r in rows)}  errors "
                     f"{sum(r['outcome'] == 'error' for r in rows)}")
    cost = sum(r.get("cost_usd", 0.0) for r in rows)
    if cost:
        lines.append(f"cost: ${cost:.4f} total, ${cost / max(1, len(rows)):.5f} per call")
    misses = [r for r in rows if judge(_rect(r["rect"]) if r["rect"] else None, r["conf"],
                                       _rect(r["truth"]) if r["truth"] else None, floor) != "hit"
              and r["kind"] != "absent"]
    if misses:
        lines.append("\nnot hit at that floor:")
        for r in misses:
            got = _rect(r["rect"]).rounded() if r["rect"] else r["outcome"]
            lines.append(f"  {r['screen']:<34} {r['id']:<16} conf {r['conf']:.2f} got {got} ({r.get('why', '')[:50]})")
    return "\n".join(lines)


def _row(c: Case, p: VP.Pointed, cost: float = 0.0, run: int = 0) -> dict:
    return {"app": c.app, "screen": c.screen, "id": c.id, "kind": c.kind, "intent": c.intent, "run": run,
            "truth": [c.truth.x, c.truth.y, c.truth.w, c.truth.h] if c.truth else None,
            "rect": [p.rect.x, p.rect.y, p.rect.w, p.rect.h] if p.rect else None,
            "conf": p.confidence, "outcome": p.outcome, "label": p.label, "why": p.why, "api_ms": p.api_ms,
            "cost_usd": cost, "model": VP.MODEL}


# ---------------------------------------------------------------------- runners

class _Oracle:
    """A model that always answers the truth, in the pixels of the picture it was sent (absent: found false)."""

    def __init__(self, jitter: float = 0.0) -> None:
        self.case: Case | None = None
        self.jitter = jitter            # picture px the box is pushed right and down (how precise must the model be?)
        self.messages = self

    async def create(self, **kw):
        c = self.case
        _, crop = VP.render(c.frame, c.obs, c.window)
        if c.truth is None:
            body = {"found": False, "box": [], "label": "", "confidence": 0.9, "why": "not on screen"}
        else:
            b = [v + self.jitter for v in VP.to_pixels(c.truth, crop)]
            body = {"found": True, "box": b, "label": c.id, "confidence": 0.95,
                    "why": "oracle"}

        class _B:
            type = "text"
            text = json.dumps(body)

        class _R:
            content = [_B()]
            stop_reason = "end_turn"
            usage = None
            model = VP.MODEL

        return _R()


async def run_cases(cases: list[Case], client, repeat: int, timeout: float | None) -> list[dict]:
    rows = []
    for k in range(repeat):
        for c in cases:
            VP.reset()
            T._BUDGET.calls.clear()
            if isinstance(client, _Oracle):
                client.case = c
            before = VP.stats().get("cost_usd", 0.0)
            p = await VP.point(c.frame, c.obs, window=c.window, intent=c.intent, app_label=c.app.split(" (")[0],
                               client=client, timeout=timeout, min_conf=0.0)
            rows.append(_row(c, p, VP.stats().get("cost_usd", 0.0) - before, k))
            print(f"  {c.screen:<34} {c.id:<16} {p.outcome:<15} conf {p.confidence:.2f} {p.api_ms:6.0f} ms",
                  flush=True)
    return rows


def sizes(cases: list[Case]) -> str:
    """How big each target is in the picture the model gets, and what one call costs in tokens."""
    lines, per_screen = [], {}
    for c in cases:
        g = VP.crop_geometry((c.frame.width, c.frame.height), c.obs, c.window)
        if g is None:
            lines.append(f"{c.screen}: window not on frame")
            continue
        _, crop = g
        per_screen[c.screen] = crop
        if c.truth:
            lines.append(f"  {c.app:<12} {c.id:<16} {c.kind:<7} {c.truth.w * crop.f:5.0f} x {c.truth.h * crop.f:4.0f} px")
    head = []
    for s, crop in per_screen.items():
        tok = crop.w * crop.h / 750 + 250                    # image tokens + system/request text, roughly
        usd = tok / 1e6 * EST_PRICE[0] + 60 / 1e6 * EST_PRICE[1]
        head.append(f"{s:<34} picture {crop.w}x{crop.h} ({crop.f:.2f} px/pt)  ~{tok:.0f} input tokens  ~${usd:.4f}/call")
    small = [ln for ln in lines if ln.strip() and float(ln.split()[-4]) < 16]
    return "\n".join(head + ["", "target size in the picture (w x h):"] + lines
                     + [f"\n{len(small)} of {len(lines)} targets are under 16 px wide in the picture"])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--live", action="store_true")
    g.add_argument("--oracle", action="store_true")
    g.add_argument("--replay")
    g.add_argument("--sizes", action="store_true")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--jitter", default="0", help="--oracle only: comma list of picture px to push every box by")
    ap.add_argument("--timeout", type=float, default=None, help="seconds per call (default: the engine's, 2.5)")
    ap.add_argument("--model", default=None, help="override the screen.point model for this run")
    ap.add_argument("--only", default=None, help="only cases whose app contains this (Blender, Code, Calc)")
    a = ap.parse_args()

    if a.replay:
        rows = [json.loads(ln) for ln in Path(a.replay).read_text(encoding="utf-8").splitlines() if ln.strip()]
        print(table(rows))
        return
    if a.model:
        VP.MODEL = a.model
    cases = load_cases()
    if a.only:
        cases = [c for c in cases if a.only.lower() in c.app.lower()]
    if a.sizes:
        print(sizes(cases))
        return
    os.environ["MIYAGI_VISION_MAX_CALLS_PER_MIN"] = "1000"
    if a.oracle:
        for j in [float(v) for v in a.jitter.split(",")]:
            rows = asyncio.run(run_cases(cases, _Oracle(j), 1, a.timeout))
            print(f"\n--- oracle, boxes pushed {j:g} px right and down in the picture ---\n" + table(rows))
        return
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        sys.exit("--live needs ANTHROPIC_API_KEY")
    client = T._client_for(key)
    rows = asyncio.run(run_cases(cases, client, a.repeat, a.timeout))
    out = HERE / "results" / f"{time.strftime('%Y%m%d-%H%M%S')}-{VP.MODEL}.jsonl"
    out.parent.mkdir(exist_ok=True)
    out.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    print("\n" + table(rows) + f"\n\nanswers saved: {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()

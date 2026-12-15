"""Put VS Code back beside the panel (Eyuel Nov 26 + 28 "it needs to lock", Adrian's test, BUG-LEDGER row 2).

fit_beside_drawer leaves a window the learner moved, maximized or full-screened alone for good, so the lesson panel can
end up over the code, the Run button and the terminal with no way back. This is the way back, and only on the learner's
word: when the lesson window sits under the panel by more than COVER_MIN_W points for two reads in a row, ONE calm step
card per step asks "Put VS Code beside the panel?". "Fit it beside" re-fits through the existing layout.fit path
(editor.fit_lesson_window); "Not now" is remembered for the whole lesson. Nothing here ever moves a window by itself.
Pure rules in this file; the session holds the per-lesson state (Session._resnap_offer)."""

from __future__ import annotations

COVER_MIN_W = 160.0  # points of the window under the panel before it counts (a small overlap is ignored)
COVER_MIN_FRAC = 0.5  # ... and at least this share of the window's height (a sliver at a corner does not)
OFFER_TITLE = "Put VS Code beside the panel?"
OFFER_ACTIONS = ["fit_window", "fit_window_no"]


def _rect(v) -> tuple[float, float, float, float] | None:
    try:
        x, y, w, h = (float(v[k]) for k in ("x", "y", "w", "h"))
    except (KeyError, TypeError, ValueError):
        return None
    return (x, y, w, h) if w > 0 and h > 0 else None


def covered(window: dict | None, panel: dict | None, *, fullscreen: bool = False) -> bool:
    """Does the panel cover the lesson window's editor, Run button or terminal? `window` / `panel`: {x, y, w, h} in
    screen points. A full-screen window always counts (the panel floats over it). Unreadable rects: no."""
    w, p = _rect(window), _rect(panel)
    if w is None or p is None:
        return False
    if fullscreen:
        return True
    across = min(w[0] + w[2], p[0] + p[2]) - max(w[0], p[0])
    down = min(w[1] + w[3], p[1] + p[3]) - max(w[1], p[1])
    return across >= COVER_MIN_W and down >= COVER_MIN_FRAC * w[3]


class Offer:
    """Per-lesson memory of the offer: at most one card per step, never again after a "no"; the window must hold
    still for two reads in a row (a learner mid-drag is left alone)."""

    def __init__(self) -> None:
        self.epoch: int | None = None
        self.declined = False
        self.offered: set[str] = set()
        self._seen: tuple | None = None

    def should_offer(self, epoch: int, step_id: str | None, window: dict | None, panel: dict | None,
                     fullscreen: bool) -> bool:
        if epoch != self.epoch:  # a new lesson: a fresh start
            self.epoch, self.declined, self.offered, self._seen = epoch, False, set(), None
        if self.declined or step_id is None or step_id in self.offered:
            return False
        if not covered(window, panel, fullscreen=fullscreen):
            self._seen = None
            return False
        key = (_rect(window), fullscreen)
        steady, self._seen = key == self._seen, key
        if not steady:
            return False
        self.offered.add(step_id)
        return True

    def decline(self) -> None:
        self.declined = True

"""Snap beside (Nov 28; reported by Adrian Nov 15, A12, Eyuel Nov 26 and Nov 28 "it needs to lock", plan #301): in the
NN lesson the panel covered VS Code's code, Run button and terminal once the learner moved, maximized or full-screened
VS Code, and fit_beside_drawer leaves those windows alone for good. "Fit VS Code beside" (layout.fit) is the learner's
way back: editor.fit_lesson_window re-claims the lesson folder's window and lays it out beside the panel again, never
moves any other window, and leaves macOS full screen alone (the session sends a card). The golden screens are
shared/layout-cases.json. Offline: a fake AX window, never the real editor or a real window."""

from __future__ import annotations

import pytest

from server.workspace import editor as E
from server.workspace import layout as L
from server.workspace.tests.test_layout import AXW, CASES, NEO, VSC, by, frames, rig, scr  # noqa: F401 - rig: fixture


def test_a_window_the_learner_moved_is_reclaimed_and_followed_again(rig):
    ax, rep = AXW(), {}
    E.make_fullscreen(VSC, rep, folder=rig, ax=ax, sleep=lambda s: None)
    ax.frames["lesson"] = (300, 200, 1100, 600)  # the learner drags it under the panel
    assert E.fit_beside_drawer(rig, ax=ax, editor=VSC, settle_s=0) == "the learner's layout (left as it is)"
    assert len(frames(ax)) == 1  # the follow-ups never touch it (that was the bug: no way back)

    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "fitted"
    want = L.target(NEO, "lesson")
    assert frames(ax)[-1] == ("frame", "lesson", *want.tuple())
    assert want.right + L.PANEL_GAP <= L.panel_rect(NEO).x  # clear of the panel: code, Run and terminal visible
    assert E._ownership(ax, "lesson") is True  # miyagi's again

    # owned again: a wider docked panel is followed, as after the open
    E.note_panel(True, {"x": 1440 - 16 - 420, "y": 52, "w": 420, "h": 600})
    assert E.fit_beside_drawer(rig, ax=ax, editor=VSC, settle_s=0) == "followed"
    assert frames(ax)[-1][2] + frames(ax)[-1][4] == 1440 - 16 - 420 - L.PANEL_GAP

    # and a later move by the learner is theirs once more
    ax.frames["lesson"] = (0, 25, 1440, 805)
    assert E.fit_beside_drawer(rig, ax=ax, editor=VSC, settle_s=0) == "the learner's layout (left as it is)"


def test_a_maximized_window_is_fitted_only_when_the_learner_asks(rig):
    vis = NEO.visible
    ax = AXW(frame=vis.tuple())  # maximized by the learner, never laid out by miyagi
    assert E.fit_beside_drawer(rig, ax=ax, editor=VSC, settle_s=0).startswith("maximized")
    assert frames(ax) == []
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "fitted"
    assert frames(ax) == [("frame", "lesson", *L.target(NEO, "lesson").tuple())]
    # pressing it again changes nothing
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC).startswith("ok")
    assert len(frames(ax)) == 1
    # lesson end still puts the window back where the learner had it before the fit
    assert E.restore_frames(ax) == [vis.tuple()]


def test_full_screen_is_left_alone_and_never_exited(rig):
    ax = AXW(fullscreen=True)
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == E.FIT_FULLSCREEN
    assert frames(ax) == [] and not [e for e in ax.log if e[0] == "exit_fs"]
    assert E.lesson_window_layout(rig, ax=ax, editor=VSC)["fullscreen"] is True


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_every_golden_screen_fits_maximized_vscode_beside_the_panel(rig, monkeypatch, case):
    s = scr(case)
    monkeypatch.setattr(E, "lesson_screen", lambda: s)
    ax = AXW(frame=s.visible.tuple())
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "fitted"
    assert list(frames(ax)[-1][2:]) == case["expect"]["lesson"]["editor"]
    edge = frames(ax)[-1][2] + frames(ax)[-1][4]
    assert edge + L.PANEL_GAP <= case["expect"]["lesson"]["panel"][0]


def test_only_the_lesson_folders_window_ever_moves(rig):
    asked = []

    class OnlyOther(AXW):
        def folder_window(self, pid, folder):
            asked.append(folder)
            return None  # VS Code has no window on the lesson folder (only the learner's own project)

    ax = OnlyOther(frame=NEO.visible.tuple())
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "skipped: no lesson window"
    assert asked == [rig] and ax.log == []  # never the focused window, never anything else


def test_a_video_lessons_window_keeps_the_video_layout(rig):
    ax = AXW()
    E.arrange(VSC, None, {}, ax=ax, folder=rig, sleep=lambda s: None)
    ax.frames["lesson"] = (0, 25, 1440, 805)  # the learner maximizes it over the player
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "fitted"
    assert frames(ax)[-1] == ("frame", "lesson", *L.target(NEO, "video").tuple())


def test_waits_for_the_opens_own_layout_and_without_accessibility_does_nothing(rig, monkeypatch):
    ax = AXW(frame=NEO.visible.tuple())
    monkeypatch.setattr(E, "_opening", 1)
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC).startswith("skipped: the open")
    monkeypatch.setattr(E, "_opening", 0)
    monkeypatch.setattr(E, "ax_trusted", lambda: False)
    assert E.fit_lesson_window(rig, ax=ax, editor=VSC) == "skipped: Accessibility not granted"
    assert E.lesson_window_layout(rig, ax=ax, editor=VSC) is None
    assert ax.log == []


def test_lesson_window_layout_reads_without_moving(rig):
    ax = AXW(frame=(10.4, 30, 1300.6, 700))
    assert E.lesson_window_layout(rig, ax=ax, editor=VSC) == {"rect": {"x": 10, "y": 30, "w": 1301, "h": 700},
                                                              "fullscreen": False}
    assert ax.log == []

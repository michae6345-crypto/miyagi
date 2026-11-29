"""Check my work reads what the learner sees (tester report, Nov 28: "Just teach me" neural net in VS Code).

Pasted word for word from the panel, step 3 said "The loop runs 20,000 epochs" was missing while it was on screen,
and only Do it for me (which writes the file on disk) passed it. Cause: with no VS Code companion text at hand, the
code gate (code_gate.review) and the hidden-window fallback graded the step on the file on DISK, which still held the
code from before the paste (unsaved). Fixes covered here:
  * every lesson folder autosaves (files.autoSave afterDelay), the learner's own setting wins;
  * Check saves through the companion, else waits once (bounded) for the autosave when the screen is ahead of the disk;
  * a screen ahead of the disk counts as unsaved: "Save to finish", never a false "Not yet" from the stale disk;
  * OCR's letter O among digits ("range(2000O)") reads as 0 in code checks;
  * the Not yet card says what it read (card.readFrom).
And: every curated step's panel code, pasted as the learner pastes it, passes its own checks.

Offline: no model, no screen capture, no companion, no editor. Run:
  env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest server/orchestrator/tests/test_check_live.py -q"""

from __future__ import annotations

import asyncio
import copy
import json
from pathlib import Path

import pytest

from server.checks import evaluator as ev
from server.checks.screen import search_wrapped
from server.orchestrator import code_gate, curated
from server.orchestrator.tests.test_check_verdicts import _rig
from server.orchestrator.tests.test_nn_demo_lesson import MARKS
from server.orchestrator.tests.test_session import run
from server.workspace import core

CODE_STEPS = ["nn1", "nn2", "nn3", "nn5"]


@pytest.fixture(autouse=True)
def _no_user_settings(tmp_path, monkeypatch):
    """Never this Mac's VS Code user settings: a learner with no files.autoSave of their own."""
    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(tmp_path / "no-user-settings.json"))


def _nn_rig(tmp_path, monkeypatch):
    rig, screen = _rig(tmp_path, monkeypatch)
    graph = curated.lesson_for("a neural network", force=True)

    async def build(goal, workdir, on_update=None, **kw):
        return copy.deepcopy(graph)

    rig.s.m.build_text_lesson = build
    return rig, screen


def _panel_codes(tmp_path, monkeypatch) -> dict[str, str]:
    """Each step's code exactly as the panel shows and its Copy chip copies it (step.started.code)."""
    rig, _ = _nn_rig(tmp_path, monkeypatch)
    out = {}

    async def go():
        await rig.s.learn("a neural network", mode="lesson")
        await rig.settle()
        for st in rig.s.steps:
            out[st["id"]] = rig.s._step_started_payload(st).get("code")

    run(go())
    return out


def _pasted(codes: dict[str, str], upto: str, where: str) -> str:
    """nn.py after the learner pasted each code step's panel code up to `upto`: under its section comment (the
    caption says "Paste ... under this line"), or at the end of the file."""
    src = curated._starter()
    for sid in CODE_STEPS[: CODE_STEPS.index(upto) + 1]:
        if where == "under":
            src = src.replace(MARKS[sid] + "\n", MARKS[sid] + "\n" + codes[sid] + "\n", 1)
        else:
            src = src.rstrip("\n") + "\n\n" + codes[sid] + "\n"
    return src


# ------------------------------------------------------------------------------------- panel code passes its step

@pytest.mark.parametrize("where", ["under", "end"])
@pytest.mark.parametrize("sid", CODE_STEPS)
def test_panel_code_pasted_word_for_word_passes_its_own_step(tmp_path, monkeypatch, sid, where):
    codes = _panel_codes(tmp_path, monkeypatch)
    step = next(s for s in json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))["steps"] if s["id"] == sid)
    assert codes[sid] == step["code"].strip()  # what the Copy chip copies is the step's code
    text = _pasted(codes, sid, where)
    folder = tmp_path / f"{sid}-{where}"
    folder.mkdir()
    (folder / "nn.py").write_text(text, encoding="utf-8")
    seen = ev.RunContext(workdir=str(folder), screen={"Code": text.splitlines()})
    screen = ev.evaluate_step(step, seen, which="checks")
    files = ev.evaluate_step(step, ev.RunContext(workdir=str(folder)), which="precision")
    assert screen and {r["status"] for r in screen} == {"pass"}, screen
    assert files and {r["status"] for r in files} == {"pass"}, files
    rows, bad = code_gate.review(step, screen, text, "nn.py", syntax=True, whole=True)
    assert bad == [] and {r["status"] for r in rows} == {"pass"}, bad
    # the same code read by OCR with a 0 seen as the letter O still passes on screen
    ocr = text.replace("20000", "2000O").replace("0.1", "O.1")
    seen = ev.RunContext(workdir=str(folder), screen={"Code": ocr.splitlines()})
    assert {r["status"] for r in ev.evaluate_step(step, seen, which="checks")} == {"pass"}


def test_ocr_letter_o_among_digits_reads_as_zero_only_there():
    loop = r"for\s+epoch\s+in\s+range\(\s*20000\s*\)"
    assert search_wrapped(loop, "for epoch in range(2000O):")
    assert search_wrapped(r"lr\s*=\s*0\.1", "lr = O.1")
    assert not search_wrapped(loop, "for epoch in range(2000):")  # a real mistake still fails
    assert not search_wrapped(r"O\(n\)0", "O(n)")  # a letter O in a word stays a letter
    assert search_wrapped(r"TODO1", "TODO1") and not search_wrapped(r"TOD01", "TODO1")


# ------------------------------------------------------------------------------------- Check on unsaved code

async def _to_step(rig, screen, sid: str, autosave: str | None = "afterDelay") -> tuple[str, str]:
    """The lesson at `sid`, nn.py on disk and on screen with every earlier step's code (saved). `autosave`: the
    folder's files.autoSave (a real lesson folder has afterDelay: core.ensure_autosave); None: no settings file."""
    from server.orchestrator.tests.test_nn_demo_lesson import nn_py

    await rig.s.learn("a neural network", mode="lesson")
    await rig.settle()
    if autosave is not None:
        (rig.workdir / ".vscode").mkdir(exist_ok=True)
        (rig.workdir / ".vscode" / "settings.json").write_text(json.dumps({"files.autoSave": autosave}),
                                                               encoding="utf-8")
    i = CODE_STEPS.index(sid)
    before = nn_py(CODE_STEPS[i - 1]) if i else curated._starter()
    (rig.workdir / "nn.py").write_text(before, encoding="utf-8")
    screen.text["Code"] = ["nn.py", *before.splitlines()]
    await rig.s.goto_step([s["id"] for s in rig.s.steps].index(sid))
    await rig.settle()
    return before, nn_py(sid)


def _check_cards(rig, mark: int) -> list[dict]:
    return [e["payload"] for e in rig.since(mark) if e["type"] == "card"]


def test_unsaved_paste_without_the_companion_never_says_the_loop_is_missing(tmp_path, monkeypatch):
    """The tester's case: step 3's loop pasted, on screen, not saved, no VS Code companion. Before: "Not yet: The loop
    runs 20,000 epochs" (graded on the stale disk). Now: "Save to finish", and the save passes the step."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    rig.s.autosave_hold_s = 0.2  # no autosave comes (the learner turned it off): a short bounded wait

    async def go():
        _before, after = await _to_step(rig, screen, "nn3", autosave="off")
        screen.text["Code"] = ["nn.py", *after.splitlines()]  # pasted, unsaved
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        cards = _check_cards(rig, mark)
        assert cards and cards[-1]["title"] == "Save to finish" and "Save nn.py" in cards[-1]["body"]
        assert not any("20,000" in (c.get("body") or "") for c in cards)
        assert not [p for p in rig.of("check.updated") if p["checkId"] == "nn3c1" and p["status"] == "fail"]
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py"  # the screen is ahead of the disk: unsaved
        (rig.workdir / "nn.py").write_text(after, encoding="utf-8")  # ⌘S
        await rig.s.on_file_change([str(rig.workdir / "nn.py")])
        await rig.settle()
        assert "nn3" in [p["stepId"] for p in rig.of("step.passed")]

    run(go())


def test_check_waits_for_the_autosave_and_passes(tmp_path, monkeypatch):
    """VS Code's autosave writes about a second after the paste: Check waits for it once and passes on it."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        _before, after = await _to_step(rig, screen, "nn3")
        screen.text["Code"] = ["nn.py", *after.splitlines()]

        async def autosave():
            await asyncio.sleep(0.3)
            (rig.workdir / "nn.py").write_text(after, encoding="utf-8")

        saver = asyncio.ensure_future(autosave())
        t0 = asyncio.get_running_loop().time()
        await rig.s.action("check_step")
        await rig.settle()
        await saver
        assert "nn3" in [p["stepId"] for p in rig.of("step.passed")]
        assert asyncio.get_running_loop().time() - t0 < rig.s._autosave_hold_s() + 1.0  # bounded

    run(go())


def test_check_does_not_wait_when_the_disk_already_matches(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    waited = []
    real = rig.s._await_autosave

    async def spy(step):
        r = await real(step)
        waited.append(r)
        return r

    rig.s._await_autosave = spy

    async def go():
        before, _after = await _to_step(rig, screen, "nn3")  # nothing new pasted: screen == disk
        t0 = asyncio.get_running_loop().time()
        await rig.s.action("check_step")
        await rig.settle()
        assert waited == [None] and asyncio.get_running_loop().time() - t0 < 0.5

    run(go())


def test_not_yet_says_what_it_read(tmp_path, monkeypatch):
    """VS Code not on screen and the file on disk without the step's code: a Not yet that says it read the saved file."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        await _to_step(rig, screen, "nn3")
        screen.text = {"Miyagi": ["Check my work"]}
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        card = [c for c in _check_cards(rig, mark) if c.get("title") == "Not yet"][-1]
        where = rig.s._tilde(rig.workdir.resolve())
        assert card["readFrom"] == {"source": "disk", "file": "nn.py", "folder": where,
                                    "text": f"Read nn.py as saved in {where}"}

    run(go())


def test_read_from_names_the_editor_when_vs_code_text_is_at_hand(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        await _to_step(rig, screen, "nn3")
        rig.s._buffers.text = lambda p: "x = 1\n"  # the companion's live buffer of nn.py
        rf = rig.s.read_from(rig.s.step)
        assert rf["source"] == "editor" and rf["text"].startswith("Read nn.py in VS Code, in ")
        assert rf["folder"] == rig.s._tilde(rig.workdir.resolve()) and rf["text"].endswith(rf["folder"])
        nn4 = next(s for s in rig.s.steps if s["id"] == "nn4")
        assert rig.s.read_from(nn4) is None  # a run step is graded on its run

    run(go())


# ------------------------------------------------------------------------------------- autosave settings

def _settings(folder) -> dict:
    return json.loads((folder / ".vscode" / "settings.json").read_text(encoding="utf-8"))


def test_every_lesson_folder_autosaves(tmp_path):
    assert core.ensure_autosave(tmp_path) is True
    assert _settings(tmp_path)["files.autoSave"] == "afterDelay"
    assert core.ensure_autosave(tmp_path) is False  # once


def test_the_folders_own_autosave_choice_wins(tmp_path):
    (tmp_path / ".vscode").mkdir()
    (tmp_path / ".vscode" / "settings.json").write_text(json.dumps({"files.autoSave": "off", "x": 1}), encoding="utf-8")
    assert core.ensure_autosave(tmp_path) is False
    assert _settings(tmp_path) == {"files.autoSave": "off", "x": 1}


def test_the_learners_user_setting_wins(tmp_path, monkeypatch):
    user = tmp_path / "user-settings.json"
    user.write_text('{\n  // mine\n  "files.autoSave": "onFocusChange"\n}\n', encoding="utf-8")  # JSONC
    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(user))
    folder = tmp_path / "lesson"
    folder.mkdir()
    assert core.ensure_autosave(folder) is False
    assert not (folder / ".vscode" / "settings.json").exists()
    assert core.ensure_notebook_autosave(folder) is True  # a notebook still needs it for its outputs (t9 V3)


def test_code_lesson_settings_turn_autosave_on(tmp_path):
    core._write_vscode_settings(tmp_path)
    assert _settings(tmp_path)["files.autoSave"] == "afterDelay"


def test_loading_a_lesson_turns_autosave_on_in_its_folder(tmp_path, monkeypatch):
    from server.orchestrator import workspace as wsmod

    root = tmp_path / "lessons"
    folder = root / "nn-abc"
    folder.mkdir(parents=True)
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(root))
    assert wsmod.lesson_autosave(folder) is True
    assert _settings(folder)["files.autoSave"] == "afterDelay"
    assert wsmod.lesson_autosave(tmp_path) is False  # never a folder outside the lessons root


# ------------------------------------------------------------------------------------- no Save flash (review round 1)

def _save_cards(rig, mark: int) -> list[dict]:
    return [c for c in _check_cards(rig, mark) if str(c.get("title") or "").startswith("Save")]


def test_no_save_card_while_the_autosave_second_runs(tmp_path, monkeypatch):
    """Without the companion, a passive screen tick with the pasted code ahead of the disk must not flash "Save to
    finish": the folder's autosave lands within about a second, and that write passes the step."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        _before, after = await _to_step(rig, screen, "nn3")
        mark = rig.mark()
        screen.text["Code"] = ["nn.py", *after.splitlines()]  # pasted, the autosave not there yet
        await rig.s.evaluate("screen")
        await rig.settle()
        assert _save_cards(rig, mark) == [] and "nn3" not in [p["stepId"] for p in rig.of("step.passed")]
        rig.clock.t += 0.5  # still inside the autosave's second: still quiet
        await rig.s.evaluate("screen")
        await rig.settle()
        assert _save_cards(rig, mark) == []
        (rig.workdir / "nn.py").write_text(after, encoding="utf-8")  # the autosave
        await rig.s.on_file_change([str(rig.workdir / "nn.py")])
        await rig.settle()
        assert "nn3" in [p["stepId"] for p in rig.of("step.passed")] and _save_cards(rig, mark) == []

    run(go())


def test_a_screen_ahead_of_the_disk_is_held_briefly_then_graded_as_before(tmp_path, monkeypatch):
    """Review round 2: no title / companion word, the screen ahead of the disk (ghost text, a terminal paste, a second
    editor group): held quietly for the autosave delay + 1.5 s at most, then the disk grades as on main. Never a
    "Different copy" card and never a "Save" card from the screen alone."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        _before, after = await _to_step(rig, screen, "nn3")
        assert rig.s._autosave_hold_s() == 2.5  # files.autoSaveDelay default 1000 ms + 1.5 s
        mark = rig.mark()
        screen.text["Code"] = ["nn.py", *after.splitlines()]
        await rig.s.evaluate("screen")
        await rig.settle()
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py"  # held
        rig.clock.t += rig.s._autosave_hold_s() + 0.1
        await rig.s.evaluate("screen")
        await rig.settle()
        assert rig.s._dirty_step_file(rig.s.step) is None  # the hold is over: the disk grades, as before
        assert _check_cards(rig, mark) == []

    run(go())


def test_the_hold_restarts_when_the_missing_lines_change_and_is_capped(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        before, after = await _to_step(rig, screen, "nn3")
        new = [ln for ln in after.splitlines() if ln not in before.splitlines()]
        screen.text["Code"] = ["nn.py", *before.splitlines(), *new[:2]]
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py"
        rig.clock.t += 2.0
        screen.text["Code"] = ["nn.py", *after.splitlines()]  # more lines typed: the hold counts from now
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py"
        rig.clock.t += 2.0
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py"
        rig.clock.t += 0.6
        assert rig.s._dirty_step_file(rig.s.step) is None
        (rig.workdir / ".vscode" / "settings.json").write_text(json.dumps({"files.autoSaveDelay": 60000}),
                                                               encoding="utf-8")
        assert rig.s._autosave_hold_s() == rig.s.AUTOSAVE_HOLD_MAX_S == 4.0  # capped

    run(go())


def test_the_editors_own_word_clears_the_hold(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)

    async def go():
        _before, after = await _to_step(rig, screen, "nn3")
        screen.text["Code"] = ["nn.py", *after.splitlines()]
        assert rig.s._dirty_step_file(rig.s.step) == "nn.py" and rig.s._ahead_since is not None
        rig.s._dirty_known = lambda step: None  # the companion: saved
        assert rig.s._dirty_step_file(rig.s.step) is None and rig.s._ahead_since is None

    run(go())


# ------------------------------------------------------------------------------------- another copy (Nov 29)

def _other_copy(rig, folder: str, can_adopt: bool = True) -> None:
    """S2's detector (real screens only) as it answers when VS Code shows nn.py in another folder."""
    rig.s._wrong_folder = {"learner_folder": folder, "learner_folder_name": Path(folder).name, "file": "nn.py",
                           "reason": "same_file", "can_adopt": can_adopt}
    rig.s._other_folder = lambda step, any_window=False: Path(folder).name


def test_check_on_another_copy_says_which_copy_in_one_line(tmp_path, monkeypatch):
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    old = tmp_path / "old-install" / "build-a-neural-network-1a2b3c"
    old.mkdir(parents=True)

    async def go():
        await _to_step(rig, screen, "nn3")
        _other_copy(rig, str(old))
        mark = rig.mark()
        await rig.s.action("check_step")
        await rig.settle()
        cards = _check_cards(rig, mark)
        assert [c["title"] for c in cards] == ["Different copy of nn.py"]
        c = cards[0]
        mine = rig.s._tilde(rig.workdir.resolve())
        assert c["body"] == f"You're editing nn.py in {old}. This lesson checks {mine}/nn.py."
        assert c["actions"] == ["open_editor", "use_this_folder"] and c["checkedAt"] > 0
        assert c["readFrom"]["folder"] == mine and c["readFrom"]["text"] == f"Read nn.py in {mine}"
        assert "\n" not in c["body"]

    run(go())


def test_do_it_for_me_never_writes_the_lessons_copy_while_another_is_on_screen(tmp_path, monkeypatch):
    """Eyuel: Do it for me "doesn't change anything" (it wrote the lesson's nn.py, not the one on his screen)."""
    rig, screen = _nn_rig(tmp_path, monkeypatch)
    old = tmp_path / "old-install" / "nn-copy"
    old.mkdir(parents=True)

    async def go():
        before, _after = await _to_step(rig, screen, "nn3")
        _other_copy(rig, str(old), can_adopt=False)
        rig.s.last_offtrack = {"stepId": "nn3", "diff": {"file": "nn.py", "yours": "x", "expected": "y"}}
        mark = rig.mark()
        await rig.s.action("apply_fix")
        await rig.settle()
        assert [c["title"] for c in _check_cards(rig, mark)] == ["Different copy of nn.py"]
        assert (rig.workdir / "nn.py").read_text(encoding="utf-8") == before

    run(go())


def test_the_detector_flags_an_old_installs_copy_and_a_window_on_the_lessons_root(tmp_path, monkeypatch):
    from server.workspace import active

    root = tmp_path / "miyagi" / "lessons"
    lesson = root / "a-neural-net-from-scratch-9f8e7d"
    old = root / "build-a-neural-network-1a2b3c"
    for f in (lesson, old):
        f.mkdir(parents=True)
        (f / "nn.py").write_text("import numpy as np\n", encoding="utf-8")
    monkeypatch.setenv("MIYAGI_LESSONS_DIR", str(root))
    none = lambda: None  # noqa: E731  no Accessibility: titles only

    def wf(title):
        return active.wrong_folder(lesson, ["nn.py"], active=active.active_editor(titles=[title], ax=none))

    assert wf(f"nn.py — {lesson.name} — Visual Studio Code") is None  # the lesson's own window
    w = wf(f"● nn.py — {old.name} — Visual Studio Code")  # VS Code restored an old install's window
    assert w["reason"] == "same_file" and Path(w["learner_folder"]) == old.resolve() and w["can_adopt"]
    w = wf("nn.py — lessons — Visual Studio Code")  # a window on the lessons root: which nn.py is unknown
    assert w is not None and Path(w["learner_folder"]) == root.resolve() and not w["can_adopt"]
    w = wf("nn.py — miyagi — Visual Studio Code")
    assert w is not None and not w["can_adopt"]

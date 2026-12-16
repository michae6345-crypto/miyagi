"""MIC-145: a run step waits on VS Code's terminal and no companion answers. The Not yet says so in one line and the
app's "Install in VS Code" button (issue kind vscode_ext) is the fix. Never for a typing step, never when unknown."""

from __future__ import annotations

from server.orchestrator import check_health as ch

BLIND = {"screen": "ok", "ocr": "ok", "vscode": "not_connected", "cloud": "ok"}


def test_run_step_without_a_companion_says_it_in_one_line():
    issue = ch.issue_for(BLIND, has_files=False, lesson_mode=True, run_step=True)
    assert issue and issue["kind"] == "vscode_ext" and issue["blocking"] is False
    assert issue["body"] == "miyagi can't see VS Code's terminal yet."
    assert "Install" in issue["next"] and "Cursor" not in issue["body"] + issue["next"]


def test_it_wins_over_the_file_note_when_the_step_has_both():
    issue = ch.issue_for(BLIND, has_files=True, file="main.py", lesson_mode=True, run_step=True)
    assert issue["body"] == ch.TERMINAL_BLIND


def test_not_for_a_typing_step_or_outside_a_lesson_or_when_connected_or_unknown():
    assert ch.issue_for(BLIND, has_files=False, lesson_mode=True, run_step=False) is None
    assert ch.issue_for(BLIND, has_files=False, lesson_mode=False, run_step=True) is None
    assert ch.issue_for({**BLIND, "vscode": "connected"}, has_files=False, lesson_mode=True, run_step=True) is None
    assert ch.issue_for({**BLIND, "vscode": "unknown"}, has_files=False, lesson_mode=True, run_step=True) is None


def test_typing_step_keeps_its_old_note():
    issue = ch.issue_for(BLIND, has_files=True, file="main.py", lesson_mode=True)
    assert issue and issue["kind"] == "vscode_ext" and "main.py" in issue["body"]


def test_terminal_blind_is_pure():
    assert ch.terminal_blind(BLIND, run_step=True, lesson_mode=True)
    assert not ch.terminal_blind(None, run_step=True, lesson_mode=True)


def test_a_manual_check_on_a_run_step_with_no_companion_says_so_and_keeps_the_run_row_honest(tmp_path, monkeypatch):
    from server.orchestrator.tests.test_agency import _rig_with
    from server.orchestrator.tests.test_session import _run_lesson, run

    monkeypatch.setattr(ch, "_cloud_route", lambda: (None, "off"))
    monkeypatch.setattr(ch, "vscode_windows", lambda: [])  # no companion window answers
    rig, _ = _rig_with(tmp_path, monkeypatch, _run_lesson())
    (tmp_path / "calc.py").write_text("print(5)\n")
    stubs = {"terminal_runs": lambda cmd, rows, expect=(): (0, False, False), "command_matches": lambda a, b: a == b,
             "run_output": lambda lines, expect: (False, False)}
    monkeypatch.setattr(rig.s, "_checks_fn", lambda n: stubs.get(n))  # the run row needs E3's checks (stubbed here)

    async def go():
        await rig.s.learn("calc", mode="lesson")
        await rig.settle()
        await rig.s.goto_step(1)
        await rig.settle()
        await rig.s.action("check_step")
        await rig.settle()

    run(go())
    card = [c for c in rig.of("card") if c.get("checkedAt")][-1]
    assert card["checkIssue"]["kind"] == "vscode_ext" and card["checkIssue"]["blocking"] is False
    assert ch.TERMINAL_BLIND in card["body"]
    ran = next(r for r in rig.s.last_results if str(r.get("checkId", "")).endswith("-ran"))
    assert ran["detail"] == ch.TERMINAL_BLIND

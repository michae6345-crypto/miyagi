"""step.started.lineNotes: the learner's choice, and off by default when they replay a finished lesson. Offline."""
from __future__ import annotations

import pytest

from server.orchestrator import line_notes
from server.orchestrator.tests.test_session import rig  # noqa: F401 (fixture)
from server.sessions import store

NOTES = [{"line": "a = 1", "note": "Sets `a` to one."}]
STEP = {"id": "s1", "index": 1, "title": "Make a", "instructions": "Type a.", "kind": "code", "file": "calc.py",
        "code": "a = 1\nb = 2", "lineNotes": NOTES, "checks": []}


@pytest.fixture
def state(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path / "state"))
    return tmp_path


def _payload(rig, step=STEP):  # noqa: F811
    return rig.s._step_started_payload(dict(step))


def test_notes_ride_with_a_code_step_by_default(rig, state):  # noqa: F811
    rig.s.graph = {"lesson": {"id": "lesson-new"}, "steps": []}
    assert _payload(rig)["lineNotes"] == NOTES


def test_the_learner_can_turn_them_off_and_on(rig, state):  # noqa: F811
    rig.s.graph = {"lesson": {"id": "lesson-new"}, "steps": []}
    rig.s.line_notes_pref = False
    assert "lineNotes" not in _payload(rig)
    rig.s.line_notes_pref = True
    assert _payload(rig)["lineNotes"] == NOTES


def test_a_finished_lesson_replays_without_notes_unless_chosen(rig, state):  # noqa: F811
    graph = {"lesson": {"id": "lesson-done", "title": "T", "goal": "g"}, "steps": [{"id": "s1", "title": "x"}]}
    store.record_completed(graph)
    assert store.finished_before("lesson-done")
    rig.s.graph = graph
    assert "lineNotes" not in _payload(rig)  # default off on a replay
    rig.s.line_notes_pref = True
    assert _payload(rig)["lineNotes"] == NOTES  # their own choice wins
    other = {"lesson": {"id": "lesson-fresh"}, "steps": []}
    rig.s.graph, rig.s.line_notes_pref = other, None
    assert _payload(rig)["lineNotes"] == NOTES  # a lesson they never finished


def test_finishing_the_lesson_mid_run_does_not_switch_the_rest_off(rig, state):  # noqa: F811
    graph = {"lesson": {"id": "lesson-mid", "title": "T", "goal": "g"}, "steps": [{"id": "s1", "title": "x"}]}
    rig.s.graph = graph
    assert _payload(rig)["lineNotes"] == NOTES  # read once, at the first step
    store.record_completed(graph)
    assert _payload(rig)["lineNotes"] == NOTES


def test_a_run_step_and_a_step_without_notes_send_none(rig, state):  # noqa: F811
    rig.s.graph = {"lesson": {"id": "lesson-new"}, "steps": []}
    run = {**STEP, "kind": "run", "code": "python3 calc.py", "run_command": "python3 calc.py"}
    assert "lineNotes" not in _payload(rig, run)
    assert "lineNotes" not in _payload(rig, {k: v for k, v in STEP.items() if k != "lineNotes"})


def test_for_step_never_sends_a_note_the_code_no_longer_has(rig, state):  # noqa: F811
    rig.s.graph = {"lesson": {"id": "lesson-new"}, "steps": []}
    assert line_notes.for_step(rig.s, {**STEP, "code": "b = 2"}) == []


def test_config_keys_carries_the_choice():
    from shared.contracts.events import ConfigKeys

    assert ConfigKeys().lineNotes is None and ConfigKeys(lineNotes=False).lineNotes is False


def test_redoing_a_lesson_after_finishing_it_in_the_same_run_drops_the_notes(rig, state):  # noqa: F811
    graph = {"lesson": {"id": "lesson-redo", "title": "T", "goal": "g"}, "steps": [{"id": "s1", "title": "x"}]}
    rig.s.graph = graph
    assert _payload(rig)["lineNotes"] == NOTES  # first run: not finished
    store.record_completed(graph)
    import asyncio

    asyncio.new_event_loop().run_until_complete(rig.s.load_graph(graph))  # the learner starts the same lesson again
    assert "lineNotes" not in _payload(rig)

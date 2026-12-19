"""MIC-173 (Luke Barousse, Dec 16): in a video lesson of his Python course, a step asked for two lines, he typed one,
and the step passed; a much later step failed on the missing line. Every Python line a video step types is now
checked in that step (lesson/coverage.py cover_video_steps, run from builder.assemble)."""

import re

from server.lesson import builder, coverage


def _draft(code: str, checks: list[dict], files=("intro.ipynb",)) -> dict:
    return {"title": "Python intro", "files": list(files), "steps": [
        {"index": 1, "title": "Print a greeting", "instructions": "Type both lines.", "start": 0, "end": 30,
         "code": code, "checks": checks},
    ]}


def _screen(step: dict) -> list[dict]:
    return [c for c in step["checks"] if c["type"] == "screen_contains"]


def _passes(step: dict, text: str) -> bool:
    return all(re.search(c["pattern"], text) for c in _screen(step))


TWO = 'name = "Luke"\nprint("Hello, " + name)\n'


def test_a_step_that_checked_one_of_two_lines_now_checks_both():
    one = {"type": "screen_contains", "label": "name set", "pattern": r'name\s*=\s*["\']Luke["\']'}
    g = builder.assemble(_draft(TWO, [one]), "learn python", {"steps": []})
    st = g["steps"][0]
    assert len(_screen(st)) == 2
    assert not _passes(st, 'name = "Luke"\n'), "one line of two must not pass the step"
    assert _passes(st, TWO)
    assert any("print(" in c["label"] for c in _screen(st)), "the missing line is named in the checklist"


def test_the_new_check_reads_the_same_window_as_the_steps_own_checks():
    one = {"type": "screen_contains", "label": "name set", "app": "Code", "pattern": r"name\s*="}
    st = builder.assemble(_draft(TWO, [one]), "learn python", {"steps": []})["steps"][0]
    assert {c.get("app") for c in _screen(st)} == {"Code"}


def test_no_window_named_means_any_window_colab_works():
    st = builder.assemble(_draft(TWO, []), "learn python", {"steps": []})["steps"][0]
    assert len(_screen(st)) == 2 and all("app" not in c for c in _screen(st))


def test_a_line_typed_in_an_earlier_step_is_not_checked_again():
    steps = [{"id": "s1", "code": 'import pandas as pd\ndf = pd.read_csv("jobs.csv")\n', "checks": []},
             {"id": "s2", "code": 'df = pd.read_csv("jobs.csv")\ndf.head()\n', "checks": []}]
    coverage.cover_video_steps(steps)
    pats = [c["pattern"] for c in steps[1]["checks"]]
    assert len(pats) == 1 and "head" in pats[0]


def test_sql_and_setup_steps_are_left_alone():
    sql = [{"id": "s1", "code": "SELECT * FROM job_postings_fact LIMIT 10;", "checks": []}]
    setup = [{"id": "s1", "code": "print('x')", "setup": True, "checks": []}]
    coverage.cover_video_steps(sql)
    coverage.cover_video_steps(setup)
    assert sql[0]["checks"] == [] and setup[0]["checks"] == []


def test_text_lessons_are_unchanged_calls_are_only_for_video_lessons():
    assert [d["kind"] for d in coverage.definitions(TWO)] == ["assign"]
    assert [d["kind"] for d in coverage.definitions(TWO, calls=True)] == ["assign", "call"]


def test_a_run_output_check_in_terminal_does_not_send_the_code_checks_there():
    out = {"type": "screen_contains", "label": "printed", "app": "Terminal", "pattern": r"Hello, \\w+"}
    st = builder.assemble(_draft(TWO, [out]), "learn python", {"steps": []})["steps"][0]
    assert all("app" not in c for c in _screen(st) if c["pattern"] != out["pattern"])

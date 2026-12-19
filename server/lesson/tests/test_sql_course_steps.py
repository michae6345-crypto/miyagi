"""MIC-174 (Luke Barousse, Dec 16, "SQL for Data Analytics", 7mz73uXD9DA): the lesson had no step that loads the job
postings CSV files, dropped sections that run outside VS Code, and left out "Install PostgreSQL" because Postgres was
already there. These tests pin the fixes that need no model call."""

from __future__ import annotations

import asyncio

from server.lesson import builder, claude, data_step, progressive, transcript

SQL_INFO = {
    "title": "SQL for Data Analytics - Learn SQL in 4 Hours", "length_s": 4 * 3600,
    "chapters": [{"t": 0, "title": "Intro"}, {"t": 1800, "title": "Installing Postgres"},
                 {"t": 3600, "title": "Creating tables"}, {"t": 4500, "title": "Loading the data"},
                 {"t": 5400, "title": "Joins"}],
    "transcript": [{"t": 4520.0, "text": "now we're going to load the csv files into our tables with copy"}],
}


def _steps(*spans):
    return [{"start": transcript._mmss(a), "end": transcript._mmss(b), "title": t, "instructions": "Do it."}
            for a, b, t in spans]


def test_a_missing_data_step_is_added_at_the_loading_chapter():
    steps = _steps((3600, 4400, "Create the job postings table"), (5400, 6000, "Join companies to postings"))
    out = data_step.ensure(steps, SQL_INFO)
    assert [s["title"] for s in out] == ["Create the job postings table", data_step.TITLE, "Join companies to postings"]
    new = out[1]
    assert transcript.parse_ts(new["start"]) == 4500 and transcript.parse_ts(new["end"]) == 4500 + data_step.STEP_S
    assert "CSV" in new["instructions"]
    ends = [(transcript.parse_ts(s["start"]), transcript.parse_ts(s["end"])) for s in out]
    assert all(a < b for a, b in ends) and all(ends[i][1] <= ends[i + 1][0] for i in range(len(ends) - 1))


def test_a_step_that_spans_the_load_is_split_there():
    steps = _steps((3600, 5300, "Build the tables"), (5400, 6000, "Join companies to postings"))
    out = data_step.ensure(steps, SQL_INFO)
    assert [s["title"] for s in out] == ["Build the tables", data_step.TITLE, "Join companies to postings"]
    assert transcript.parse_ts(out[0]["end"]) == 4500 == transcript.parse_ts(out[1]["start"])
    assert transcript.parse_ts(out[1]["end"]) == 5300


def test_a_lesson_that_already_loads_the_data_is_unchanged():
    steps = _steps((3600, 4400, "Create the tables"), (4500, 5000, "Import the CSV files"))
    assert data_step.ensure(steps, SQL_INFO) == steps


def test_spoken_load_without_a_chapter_and_non_data_videos():
    info = {"title": "Postgres crash course", "chapters": [],
            "transcript": [{"t": 10.0, "text": "first we create a table"},
                           {"t": 300.0, "text": "let's load the data from these csv files"}]}
    assert data_step.load_moment(info) == 300.0
    py = {"title": "Python for beginners", "chapters": [],
          "transcript": [{"t": 30.0, "text": "let's load the data with pandas read csv"}]}
    assert data_step.load_moment(py) is None, "not a data lesson: a Python video that reads a CSV is left alone"
    types = {"title": "SQL basics", "chapters": [], "transcript": [{"t": 5.0, "text": "insert the data types we need"}]}
    assert data_step.load_moment(types) is None, "talking about data types is not loading data"


def test_the_segment_prompt_keeps_other_apps_setup_steps_and_the_data_load():
    p = claude.SEGMENT_PROMPT
    assert "never drop or skip a section because it uses a different app" in p
    assert "even when the learner may already have the tool" in p
    assert "loads data" in p


def test_a_part_of_a_long_course_asks_for_a_parts_steps_not_a_whole_courses():
    part = dict(SQL_INFO, span_s=12 * 60, part=[4200, 4920])
    assert claude.step_range(part) == claude.SHORT_RANGE, "a 12-min part is not a 4-hour course"
    assert claude.step_range(SQL_INFO) != claude.SHORT_RANGE
    prompt = claude.segment_prompt("learn sql", part)
    assert "part of a longer course: 1:10:00-1:22:00" in prompt and "Cover this WHOLE part" in prompt


def test_progressive_parts_pass_their_own_span(monkeypatch):
    seen = {}

    async def fetch(vid):
        return {**SQL_INFO, "transcript": [{"t": float(t), "text": "x"} for t in range(0, 14400, 60)],
                "sources": {"transcript": "t"}}

    async def watch(info, goal):
        seen.update(span=info.get("span_s"), part=info.get("part"))
        return {"title": "SQL", "libraries": [], "steps": [
            {"start": "1:11:00", "end": "1:15:00", "title": "Make a table", "instructions": "Do it.", "checks": [], "hints": []}]}

    monkeypatch.setattr(transcript, "fetch_video_info", fetch)
    monkeypatch.setattr(claude, "watch_transcript", watch)
    asyncio.run(progressive._window_draft("u", "v", "learn sql", (4200.0, 4920.0, []), {}, "", ["claude"]))
    assert seen == {"span": 720.0, "part": [4200.0, 4920.0]}


def test_install_postgres_step_is_tagged_so_an_installed_postgres_passes_it():
    g = {"lesson": {"goal": "learn SQL for data analytics"},
         "steps": [{"title": "Install PostgreSQL", "instructions": "Download and install Postgres 16.", "code": ""},
                   {"title": "Create the table", "instructions": "Write CREATE TABLE in VS Code.", "code": "CREATE TABLE t (id int);"}]}
    builder.tag_setup_steps(g)
    assert g["steps"][0].get("setup") is True and g["steps"][0]["requires"] == ["postgresql"]
    assert "setup" not in g["steps"][1]

"""MIC-174 (Luke Barousse, Dec 16): his 4-hour SQL course, on the default Claude engine, went through one segment call
(4-10 steps for the whole video), so whole chapters (data types, installing Postgres) never got a step. A long video
on the Claude-only engine is now built in parts too, each part from its own transcript slice."""

from __future__ import annotations

import asyncio

from server.lesson import builder, claude, gemini, progressive, transcript
from server.lesson.tests.test_builder import URL, WORKDIR, fake  # noqa: F401  (fixture)

CHAPTERS = [{"t": 0, "title": "Intro"}, {"t": 600, "title": "Installing Postgres"}, {"t": 1500, "title": "Data types"},
            {"t": 2400, "title": "Creating tables"}, {"t": 3300, "title": "Joins"}]
INFO = {"video_id": "7mz73uXD9DA", "title": "SQL for Data Analytics", "description": "", "length_s": 4200,
        "chapters": CHAPTERS, "transcript": [{"t": float(t), "text": f"line {t}"} for t in range(0, 4200, 30)],
        "sources": {"transcript": "youtube.com timedtext"}, "errors": []}


def _setup(monkeypatch):
    monkeypatch.setenv("LESSON_ENGINE", "claude")
    monkeypatch.setenv("LESSON_LAZY_PARTS", "1")

    async def meta(vid):
        return {k: INFO[k] for k in ("video_id", "title", "description", "length_s", "chapters")}

    async def fetch(vid):
        return INFO

    parts = []

    async def watch_transcript(info, goal):
        a = info["transcript"][0]["t"]
        parts.append(a)
        claude.last_model = "claude-sonnet-5-5"
        return {"title": "SQL", "libraries": [], "steps": [
            {"start": transcript._mmss(a + 60), "end": transcript._mmss(a + 300),
             "title": f"Part at {int(a)}", "instructions": "Do it.", "checks": [], "hints": []}]}

    async def adapt(goal, steps, summary, feedback=None):
        return {"steps": [{"index": s["index"], "checks": [{"type": "screen_contains", "label": "x", "pattern": "marker_text"}],
                           "targets": []} for s in steps]}

    async def gemini_never(*a, **k):
        raise AssertionError("Gemini called on the Claude engine")

    monkeypatch.setattr(transcript, "fetch_metadata", meta)
    monkeypatch.setattr(transcript, "fetch_video_info", fetch)
    monkeypatch.setattr(claude, "watch_transcript", watch_transcript)
    monkeypatch.setattr(claude, "adapt_checks", adapt)
    monkeypatch.setattr(gemini, "watch_video", gemini_never)
    return parts


def test_a_long_course_on_the_claude_engine_is_built_in_parts(fake, monkeypatch):
    parts = _setup(monkeypatch)
    assert builder.engines() == ["claude"]
    g = asyncio.run(builder.build_lesson(URL, "learn SQL", WORKDIR, refresh=True))
    assert g["build"].get("progressive") is True and g["lesson"]["builtBy"] == "claude"
    total = g["lesson"]["parts"]["total"]
    assert total >= 4, "a 70-minute course is more than one part"
    assert len(parts) == 1 and g["lesson"]["complete"] is False  # part 1 now, the rest as the learner nears them
    g2 = asyncio.run(progressive.extend(g, parts=total))
    assert g2["lesson"]["complete"] is True and len(parts) == total
    assert len(g2["steps"]) >= total, "every part (so every chapter) gets steps"


def test_the_old_one_pass_build_is_one_env_away(fake, monkeypatch):
    _setup(monkeypatch)
    monkeypatch.setenv("LESSON_CLAUDE_PARTS", "0")
    g = asyncio.run(builder.build_lesson(URL, "learn SQL", WORKDIR, refresh=True))
    assert not g["build"].get("progressive")


def test_the_segment_prompt_keeps_sections_later_steps_build_on():
    assert "Never skip a section that later steps build on" in claude.SEGMENT_PROMPT

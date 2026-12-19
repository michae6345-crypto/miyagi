"""A 4-hour course (e.g. "SQL for Data Analytics", ~40 chapter marks, ~5k caption lines): the real builder on the speed
harness's virtual clock, every model call faked. Before the long-course range, a step list that followed the chapters
(more than 14 steps) failed the whole build. Offline: no key, no network, no paid call."""

from __future__ import annotations

import asyncio

from server.lesson import claude, transcript
from server.lesson.tests import speed_harness as h

FOUR_H = 4 * 3600
CHAPTERS = [{"t": float(k * 360), "title": f"Chapter {k}: SQL part {k}"} for k in range(40)]
PROFILE_4H = {**h.PROFILE_10MIN, "name": "4-hour SQL course (40 chapters)", "length_s": FOUR_H, "chapters": CHAPTERS,
              "title": "SQL for Data Analytics", "segment_s": 60.0, "detail_s": [8.0, 12.0, 15.0, 10.0]}


def _info(length=FOUR_H, chapters=CHAPTERS) -> dict:
    return {"title": "SQL", "length_s": length, "chapters": chapters,
            "transcript": [{"t": float(t), "text": f"select line {t}"} for t in range(0, length, 3)]}


def test_short_videos_keep_the_old_range_and_prompt():
    info = _info(length=600, chapters=[])
    assert claude.step_range(info) == (4, 10, 14)
    assert claude.segment_prompt("learn sql", info) == claude.SEGMENT_PROMPT.format(goal="learn sql")


def test_a_4_hour_course_asks_for_steps_that_follow_its_chapters():
    lo, hi, cap = claude.step_range(_info())
    assert (lo, hi) == (12, claude.LONG_MAX_STEPS) and cap >= 36
    p = claude.segment_prompt("learn sql", _info())
    assert f"Break this tutorial into {lo}-{hi} sequential steps" in p and "40 chapters" in p and "4:00:00" in p
    assert "Never copy commands, URLs, links or package names" in p  # the safety rules stay


def test_fold_merges_neighbours_down_to_the_limit():
    steps = [{"start": transcript._mmss(k * 300), "end": transcript._mmss(k * 300 + 290), "title": f"s{k}",
              "instructions": f"do {k}."} for k in range(48)]
    out = claude.fold_steps(steps, 30)
    assert len(out) == 30 and out[0]["start"] == steps[0]["start"] and out[-1]["end"] == steps[-1]["end"]
    assert all(transcript.parse_ts(a["end"]) <= transcript.parse_ts(b["start"]) + 1 for a, b in zip(out, out[1:]))


def test_segment_check_accepts_a_chapter_length_list(monkeypatch):
    """The real seg_ok inside watch_transcript: 36 steps for a 40-chapter course is accepted; 48 is folded, not failed."""
    for n, want in ((36, 36), (48, claude.LONG_MAX_STEPS)):
        seen = {}

        async def gen(system, prompt, schema, **kw):
            if kw.get("role") == "segment":
                obj = {"title": "SQL", "libraries": [], "steps": [
                    {"start": transcript._mmss(k * 290 + 5), "end": transcript._mmss(k * 290 + 280), "title": f"Query {k}",
                     "instructions": "Write it."} for k in range(n)]}
                seen["problem"] = kw["check"](obj)
                assert seen["problem"] is None
                return obj
            return {"checks": [{"type": "screen_contains", "app": "Code", "pattern": "SELECT", "label": "x"}], "hints": ["h"]}

        monkeypatch.setattr(claude, "_generate_json", gen)
        out = asyncio.run(claude.watch_transcript(_info(), "learn sql"))
        assert len(out["steps"]) == want


def test_a_4_hour_course_builds_end_to_end_with_40_ish_steps(monkeypatch):
    # the one-pass build (LESSON_CLAUDE_PARTS=0, and the fallback when a parts build fails); by default a long course
    # on the Claude engine is built in parts (test_long_claude_parts.py)
    monkeypatch.setenv("LESSON_CLAUDE_PARTS", "0")
    for n in (12, 36, 48):  # a terse model, one that follows the chapters, one that over-splits
        run = h.build_once({**PROFILE_4H, "steps": n}, fast=True)
        g = run["graph"]
        assert g["lesson"]["complete"] is True
        _lo, hi, cap = claude.step_range(_info())
        assert len(g["steps"]) == (hi if n > cap else n)
        assert h.first_step_s(run) < 120  # step 1 reaches the learner well inside the 300 s / 480 s first-step limits
        assert run["done_s"] < 480


def test_a_truncated_reply_is_asked_again_with_less_thinking(monkeypatch):
    from types import SimpleNamespace

    efforts = []

    async def once(mid, system, prompt, *, effort, schema):
        efforts.append(effort)
        if effort != "low":
            raise claude._Truncated("Claude output hit max_tokens (incomplete JSON)")
        return SimpleNamespace(model=mid), "{}"

    monkeypatch.setattr(claude, "_call_once", once)
    asyncio.run(claude._call("m", "s", "p", effort="medium", schema=None))
    assert efforts == ["medium", "low"]
    efforts.clear()
    try:
        asyncio.run(claude._call("m", "s", "p", effort="low", schema=None))
    except RuntimeError as e:
        assert "max_tokens" in str(e)
    assert efforts == ["low"]

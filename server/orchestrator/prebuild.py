"""MIC-197: the learner's first real lesson is built while they finish setup, so it is waiting on Home.

The app sends `learn {query: <the goal Home's Start here will start>, mode: "lesson", prepare: true}` once, after the
quick questions, only when engine.hello lists "learn.prepare". The goal is the same text Start lesson sends anyway:
no questionnaire answer leaves the Mac (MIC-135 is still open).

A prepare builds the "Just teach me" lesson exactly as a start would (the same lesson folder, the same
build_text_lesson, so it lands in the lesson cache = the library), with nothing on screen: no lesson.building, no
status, no session state. Its state goes out on `library` as `prepared {query, state, id?}`:
  building   the build is running
  ready      it is saved (id: its library id); a curated goal is ready at once with no id (its start is instant anyway)
  failed     it failed, or a real build replaced it; Start lesson then builds as it always did

Rules:
  - one prepare at a time; a new goal (the learner changed an answer) cancels the old one
  - one build per goal: a goal already saved (also after a relaunch) or already failed in this run is never rebuilt
  - a real start wins: `learn` of the same goal waits for the prepare (main.Engine._start_prepared) instead of
    building it twice; a start that builds something else cancels it; a library / review / curated start or a video
    search (no model build) leaves it running
  - a prepare of the goal the session is already building starts nothing: it follows that build (follow())
  - its model calls go under the session tally's by_source "prebuild", never the live lesson's "lesson"
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from ..textclip import clip_topic

log = logging.getLogger("orchestrator.prebuild")

CAPABILITY = "learn.prepare"


def norm(goal: str) -> str:
    return " ".join(clip_topic(goal or "").lower().split())


def text_seed(goal: str) -> dict:
    """The seed graph session._build_text prepares a "Just teach me" lesson's folder with (same id, so the same folder
    and the same cache key; tests/test_prebuild.py keeps the two in step)."""
    return {"lesson": {"id": "text-" + hashlib.sha1(goal.strip().lower().encode()).hexdigest()[:10],
                       "title": goal, "goal": goal, "mode": "lesson"}, "steps": [], "sources": []}


def is_prepare(raw: Any) -> bool:
    """A `learn` that only prepares: never a lesson start (no queue, no cancel of a running build)."""
    return (isinstance(raw, dict) and raw.get("type") == "learn" and isinstance(raw.get("payload"), dict)
            and raw["payload"].get("prepare") is True)


def _cost_as_prebuild() -> contextlib.AbstractContextManager:
    try:
        from server.lesson import cost
    except Exception:  # noqa: BLE001 - no lesson package: nothing is tallied anyway
        return contextlib.nullcontext()
    return cost.attributed("prebuild")


class Prebuilder:
    """emit(state: dict) sends `prepared`; build(goal, folder) is build_text_lesson; folder(goal) makes the lesson
    folder (blocking, may call Claude for starter files); saved(goal, folder | None) is the saved lesson's id or None
    (blocking, pure read; folder None: where a start would look); curated(goal): its start needs no build."""

    def __init__(self, emit: Callable[[dict], Awaitable[None]], build: Callable[[str, str], Awaitable[Any]],
                 folder: Callable[[str], str], saved: Callable[[str, str | None], str | None],
                 curated: Callable[[str], bool]) -> None:
        self._emit, self._build, self._folder, self._saved, self._curated = emit, build, folder, saved, curated
        self._task: asyncio.Task | None = None
        self._goal: str | None = None  # norm() of the running prepare's goal
        self._query = ""  # its goal as the app sent it (prepared.query echoes it)
        self._ready: dict[str, str] = {}  # norm(goal) -> library id, this engine run
        self._failed: set[str] = set()
        self._follow: asyncio.Task | None = None  # follow(): the session's own build of a prepared goal
        self._follow_goal: str | None = None

    async def _say(self, query: str, state: str, lid: str | None = None) -> None:
        try:
            await self._emit({"query": query, "state": state, **({"id": lid} if lid else {})})
        except Exception:  # noqa: BLE001 - no app to tell: the state is asked for again on the next prepare
            log.exception("prepared %s not sent", state)

    def running(self, goal: str) -> asyncio.Task | None:
        """The prepare building `goal` right now, else None."""
        t = self._task
        return t if t is not None and not t.done() and self._goal == norm(goal) else None

    async def request(self, query: str) -> None:
        query = clip_topic(query or "").strip()
        n = norm(query)
        if not n:
            return
        if self.running(query) is not None:
            await self._say(query, "building")
            return
        if self._curated(query):
            await self._say(query, "ready")
            return
        if n in self._ready:
            await self._say(query, "ready", self._ready[n])
            return
        if n in self._failed:
            await self._say(query, "failed")
            return
        lid = await asyncio.to_thread(self._saved, query, None)
        if lid:  # built before (a relaunch, or a start of this goal): never again
            self._ready[n] = lid
            await self._say(query, "ready", lid)
            return
        await self.cancel()  # the learner changed their answer: only the newest goal is built
        self._goal, self._query = n, query
        self._task = asyncio.ensure_future(self._run(query, n))
        log.info("prepare: building %r in the background", query[:80])
        await self._say(query, "building")

    async def _run(self, query: str, n: str) -> None:
        lid: str | None = None
        try:
            with _cost_as_prebuild():  # the session tally is the live lesson's: this spend is by_source "prebuild"
                folder = await asyncio.to_thread(self._folder, query)
                await self._build(query, folder)
            lid = await asyncio.to_thread(self._saved, query, folder)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - Start lesson builds it as before
            log.exception("prepare: building %r failed", query[:80])
        if lid:
            self._ready[n] = lid
            log.info("prepare: %r is ready (%s)", query[:80], lid)
            await self._say(query, "ready", lid)
        else:
            self._failed.add(n)
            await self._say(query, "failed")

    async def follow(self, query: str, build: asyncio.Future | None) -> None:
        """The session is building `query` itself (its Start came first): no second build. Says building, then ready
        once that build saved it (else failed, not remembered: a later prepare may still build it)."""
        query = clip_topic(query or "").strip()
        n = norm(query)
        if not n or build is None:
            return
        if n in self._ready:
            await self._say(query, "ready", self._ready[n])
            return
        await self._say(query, "building")
        if self.running(query) is not None:
            return  # the session's build is the wait for this prepare (main._start_prepared): it says ready itself
        if self._follow is not None and not self._follow.done() and self._follow_goal == n:
            return  # already following it

        async def wait() -> None:
            await asyncio.wait({build})  # never cancels or raises from the session's build
            lid = await asyncio.to_thread(self._saved, query, None)
            if lid:
                self._ready[n] = lid
            await self._say(query, "ready" if lid else "failed", lid)

        self._follow, self._follow_goal = asyncio.ensure_future(wait()), n

    async def yield_to(self, goal: str | None) -> None:
        """A real start that builds `goal` (None: something else, a video or a link): a prepare of another goal stops
        (one build at a time, the learner's start wins) and says failed."""
        t = self._task
        if t is None or t.done() or (goal is not None and self._goal == norm(goal)):
            return
        log.info("prepare: a lesson start replaces the background build")
        n, q = self._goal, self._query
        await self.cancel()
        if n:
            self._failed.add(n)
            await self._say(q, "failed")

    async def cancel(self) -> None:
        if (f := self._follow) is not None and not f.done():
            f.cancel()  # only the wait: the session's build is the learner's
        self._follow = self._follow_goal = None
        t, self._task, self._goal = self._task, None, None
        if t is None or t.done():
            return
        t.cancel()
        try:
            await t
        except BaseException:  # noqa: BLE001 - cancelled on purpose
            pass

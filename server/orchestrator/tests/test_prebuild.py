"""MIC-197: the learner's first real lesson builds while they finish setup (learn {prepare: true}, prebuild.py).

A prepare builds into the library with nothing on screen, once per goal; a real start of the same goal waits for it
instead of building twice; a start that builds something else wins (the prepare stops); a library / curated start
leaves it running. Offline: fake builds, never a model."""

from __future__ import annotations

import asyncio

import pytest

from server.orchestrator import prebuild
from server.orchestrator.tests.test_launch_contract import _engine, _until, quiet_env  # noqa: F401


# ------------------------------------------------------------------------------------------- the Prebuilder alone


class Fakes:
    def __init__(self, saved: dict | None = None, curated: tuple[str, ...] = ()) -> None:
        self.said: list[dict] = []
        self.builds: list[str] = []
        self.saved = dict(saved or {})  # norm(goal) -> id
        self.curated = curated
        self.gate: asyncio.Event | None = None
        self.fail = False

    async def emit(self, st: dict) -> None:
        self.said.append(st)

    async def build(self, goal: str, folder: str) -> dict:
        self.builds.append(goal)
        if self.gate is not None:
            await self.gate.wait()
        if self.fail:
            raise RuntimeError("no network")
        self.saved[prebuild.norm(goal)] = "text-" + prebuild.norm(goal).replace(" ", "-")
        return {"steps": [{}]}

    def make(self) -> prebuild.Prebuilder:
        return prebuild.Prebuilder(self.emit, self.build, lambda g: "/tmp/x",
                                   lambda g, at: self.saved.get(prebuild.norm(g)),
                                   lambda g: g in self.curated)


async def _settle(pb: prebuild.Prebuilder) -> None:
    t = pb._task
    if t is not None:
        await asyncio.wait({t})


def test_a_prepare_builds_once_and_says_ready_with_its_library_id():
    f = Fakes()

    async def go():
        pb = f.make()
        await pb.request("Intro to Python")
        await _settle(pb)
        await pb.request("intro  to python")  # the same goal again (a relaunch of the app, another window)
        return pb

    asyncio.run(go())
    assert f.builds == ["Intro to Python"]
    assert [s["state"] for s in f.said] == ["building", "ready", "ready"]
    assert f.said[1]["id"] == f.said[2]["id"] == "text-intro-to-python"
    assert f.said[0]["query"] == "Intro to Python"


def test_a_goal_already_saved_is_never_built_again():
    f = Fakes(saved={"intro to python": "text-abc"})
    asyncio.run(f.make().request("Intro to Python"))
    assert f.builds == [] and f.said == [{"query": "Intro to Python", "state": "ready", "id": "text-abc"}]


def test_a_curated_goal_is_ready_at_once_with_no_build():
    f = Fakes(curated=("build a neural network",))
    asyncio.run(f.make().request("build a neural network"))
    assert f.builds == [] and f.said == [{"query": "build a neural network", "state": "ready"}]


def test_a_new_answer_cancels_the_old_prepare_and_builds_the_new_goal():
    f = Fakes()

    async def go():
        pb = f.make()
        f.gate = asyncio.Event()
        await pb.request("Intro to Python")
        await asyncio.sleep(0)
        first = pb._task
        await pb.request("Intro to Blender")
        f.gate.set()
        await _settle(pb)
        return first

    first = asyncio.run(go())
    assert first.cancelled()
    assert f.builds == ["Intro to Python", "Intro to Blender"]
    assert f.said[-1] == {"query": "Intro to Blender", "state": "ready", "id": "text-intro-to-blender"}
    assert "intro to python" not in f.saved


def test_a_failed_prepare_says_failed_and_is_not_retried_in_this_run():
    f = Fakes()
    f.fail = True

    async def go():
        pb = f.make()
        await pb.request("Intro to Python")
        await _settle(pb)
        await pb.request("Intro to Python")

    asyncio.run(go())
    assert f.builds == ["Intro to Python"]
    assert [s["state"] for s in f.said] == ["building", "failed", "failed"]


def test_a_start_that_builds_something_else_stops_the_prepare():
    f = Fakes()

    async def go():
        pb = f.make()
        f.gate = asyncio.Event()
        await pb.request("Intro to Python")
        await asyncio.sleep(0)
        await pb.yield_to("intro to python")  # the same goal: kept (main waits for it instead)
        same = pb.running("Intro to Python") is not None
        await pb.yield_to(None)  # a video or a link
        return same, pb.running("Intro to Python")

    same, after = asyncio.run(go())
    assert same and after is None
    assert f.said[-1] == {"query": "Intro to Python", "state": "failed"}


def test_is_prepare_only_matches_a_learn_with_prepare_true():
    assert prebuild.is_prepare({"type": "learn", "payload": {"query": "q", "mode": "lesson", "prepare": True}})
    assert not prebuild.is_prepare({"type": "learn", "payload": {"query": "q", "mode": "lesson"}})
    assert not prebuild.is_prepare({"type": "learn", "payload": {"query": "q", "prepare": "yes"}})
    assert not prebuild.is_prepare({"type": "library.start", "payload": {"id": "x", "prepare": True}})


def test_the_seed_is_the_one_a_just_teach_me_start_prepares(quiet_env, monkeypatch):  # noqa: F811
    """Same seed = same lesson folder = same cache key, so the start after a prepare is a cache hit."""
    from server.orchestrator import workspace as wsmod

    _, eng, _, _ = _engine(monkeypatch)
    seeds: list[dict] = []
    monkeypatch.setattr(wsmod, "prepare", lambda graph, goal: seeds.append(graph) or None)
    asyncio.run(eng.session._build_text("Intro to Python"))  # the stub build fails the test's way: we only want the seed
    assert seeds and seeds[0] == prebuild.text_seed("Intro to Python")


# ------------------------------------------------------------------------------------------------- in the engine


def _prep_engine(monkeypatch, gate: asyncio.Event | None = None):
    """An engine whose text builds are fake: a "model build" is counted, a second call of the same goal answers from
    the fake cache (as build_text_lesson does once the lesson is saved)."""
    from server.orchestrator import stubs

    main, eng, ws, _ = _engine(monkeypatch)
    model: list[str] = []
    cache: dict[str, dict] = {}

    async def build_text_lesson(goal, workdir, on_update=None, **_k):
        n = prebuild.norm(goal)
        if n in cache:
            return cache[n]
        model.append(goal)
        if gate is not None:
            await gate.wait()
        g = await stubs.build_text_lesson(goal, workdir)
        cache[n] = g
        return g

    eng.session.m.build_text_lesson = build_text_lesson
    monkeypatch.setattr(eng.prebuild, "_saved", lambda g, at: "text-" + prebuild.norm(g)[:8].replace(" ", "-")
                        if prebuild.norm(g) in cache else None)
    eng.session.ready_hold_s = 0
    eng.session.build_tick_s = 0.05
    sent: list[tuple[str, dict]] = []
    real = eng.hub.emit

    async def emit(type_, payload=None):
        sent.append((type_, payload or {}))
        await real(type_, payload)

    monkeypatch.setattr(eng.hub, "emit", emit)
    return main, eng, model, sent


PREP = {"type": "learn", "payload": {"query": "Intro to Python", "mode": "lesson", "prepare": True}}
START = {"type": "learn", "payload": {"query": "Intro to Python", "mode": "lesson"}}


def test_the_engine_lists_learn_prepare(quiet_env, monkeypatch):  # noqa: F811
    _, eng, _, _ = _engine(monkeypatch)
    assert prebuild.CAPABILITY in eng.capabilities()


def test_a_prepare_shows_nothing_and_saves_the_lesson(quiet_env, monkeypatch):  # noqa: F811
    _, eng, model, sent = _prep_engine(monkeypatch)

    async def go():
        await eng.dispatch(PREP)
        await _settle(eng.prebuild)

    asyncio.run(go())
    s = eng.session
    assert model == ["Intro to Python"]
    assert s.graph is None and s.phase == "idle" and not s.building() and not s.learner_asked
    types = [t for t, _ in sent]
    assert not {"lesson.building", "lesson.ready", "status", "step.started"} & set(types), types
    prepared = [p["prepared"] for t, p in sent if t == "library"]
    assert [p["state"] for p in prepared] == ["building", "ready"] and prepared[-1]["id"]


def test_start_while_preparing_waits_for_it_and_never_builds_twice(quiet_env, monkeypatch):  # noqa: F811
    async def go():
        gate = asyncio.Event()
        _, eng, model, sent = _prep_engine(monkeypatch, gate)
        await eng.dispatch(PREP)
        await asyncio.sleep(0.01)
        start = asyncio.ensure_future(eng.dispatch(START))
        await asyncio.sleep(0.15)
        waiting = [p for t, p in sent if t == "lesson.building"]  # Home-Building's progress while it waits
        gate.set()
        await asyncio.wait_for(start, 10)
        await eng.session.drain()
        return eng, model, sent, waiting

    eng, model, sent, waiting = asyncio.run(go())
    assert model == ["Intro to Python"]  # one model build: the prepare's; the start was a cache hit
    assert waiting and waiting[0]["message"] == "Writing your lesson"
    assert "lesson.ready" in [t for t, _ in sent]
    assert eng.session.graph is not None


def test_start_after_the_prepare_saved_it_is_a_cache_hit(quiet_env, monkeypatch):  # noqa: F811
    async def go():
        _, eng, model, sent = _prep_engine(monkeypatch)
        await eng.dispatch(PREP)
        await _settle(eng.prebuild)
        await eng.dispatch(START)
        await eng.session.drain()
        return eng, model, sent

    eng, model, sent = asyncio.run(go())
    assert model == ["Intro to Python"] and "lesson.ready" in [t for t, _ in sent]


def test_a_library_start_keeps_the_prepare_and_a_link_start_stops_it(quiet_env, monkeypatch):  # noqa: F811
    async def go():
        gate = asyncio.Event()
        _, eng, model, sent = _prep_engine(monkeypatch, gate)

        async def no_start(*_a, **_k):
            return None

        monkeypatch.setattr(eng, "library_start", no_start)
        monkeypatch.setattr(eng.session, "learn_url", no_start)
        await eng.dispatch(PREP)
        await asyncio.sleep(0.01)
        await eng.dispatch({"type": "library.start", "payload": {"id": "text-nn-from-scratch"}})  # the starter lesson
        kept = eng.prebuild.running("Intro to Python") is not None
        await eng.dispatch({"type": "learn_url", "payload": {"url": "https://www.youtube.com/watch?v=abcdefghijk"}})
        stopped = eng.prebuild.running("Intro to Python") is None
        gate.set()
        return kept, stopped, [p["prepared"]["state"] for t, p in sent if t == "library" and "prepared" in p]

    kept, stopped, states = asyncio.run(go())
    assert kept and stopped
    assert states == ["building", "failed"]


def test_a_prepare_over_the_socket_never_cancels_a_running_build(quiet_env, monkeypatch):  # noqa: F811
    """main.py's receive loop cancels a running build when a lesson start arrives; a prepare is not one."""
    from fastapi.testclient import TestClient

    main, eng, _, _ = _engine(monkeypatch)
    cancels: list[int] = []
    monkeypatch.setattr(eng.session, "building", lambda: True)

    async def cancel_build():
        cancels.append(1)

    monkeypatch.setattr(eng.session, "cancel_build", cancel_build)
    asked: list[str] = []

    async def request(q):
        asked.append(q)
        await eng.hub.emit("library", {"items": [], "prepared": {"query": q, "state": "building"}})

    monkeypatch.setattr(eng.prebuild, "request", request)
    with TestClient(main.app) as client:
        with client.websocket_connect("/") as ws:
            assert ws.receive_json()["type"] == "engine.hello"
            ws.send_json(PREP)
            got = _until(ws, "library")
            assert got[-1]["payload"]["prepared"]["state"] == "building"
    assert asked == ["Intro to Python"] and cancels == []


def test_saved_lesson_finds_the_cache_file_a_build_of_that_folder_wrote(tmp_path, monkeypatch):
    from server.lesson import builder, textlesson
    from server.lesson.workdir import scan

    monkeypatch.setattr(builder, "CACHE_DIR", tmp_path / "cache")
    folder = tmp_path / "intro-to-python-abc123"
    assert textlesson.saved_lesson("Intro to Python", str(folder)) is None  # no folder yet: nothing saved
    folder.mkdir()
    (folder / "main.py").write_text("print(1)\n")
    assert textlesson.saved_lesson("Intro to Python", str(folder)) is None
    key = textlesson._key("Intro to Python", str(folder), scan(str(folder)))
    (tmp_path / "cache").mkdir()
    (tmp_path / "cache" / f"{key}.json").write_text("{}")
    assert textlesson.saved_lesson("intro to  Python", str(folder)) == key


def test_a_prepare_of_the_goal_the_session_is_building_starts_no_second_build(quiet_env, monkeypatch):  # noqa: F811
    """Start pressed inside the settle window (or a prepare re-sent after a start): the session's own build of that
    goal is running in the same folder. The prepare says building, never builds it again, and says ready once the
    session's build saved it."""
    async def go():
        gate = asyncio.Event()
        _, eng, model, sent = _prep_engine(monkeypatch, gate)
        start = asyncio.ensure_future(eng.dispatch(START))
        await _until_true(lambda: model)
        await eng.dispatch(PREP)
        running = eng.prebuild._task is not None and not eng.prebuild._task.done()
        gate.set()
        await asyncio.wait_for(start, 10)
        await eng.session.drain()
        await _until_true(lambda: any(p["prepared"]["state"] != "building"
                                      for t, p in sent if t == "library" and "prepared" in p))
        return model, running, [p["prepared"] for t, p in sent if t == "library" and "prepared" in p]

    model, running, prepared = asyncio.run(go())
    assert model == ["Intro to Python"] and not running
    assert [p["state"] for p in prepared] == ["building", "ready"] and prepared[-1]["id"]


def test_a_video_search_does_not_stop_the_prepare(quiet_env, monkeypatch):  # noqa: F811
    """A search on Home is not a build until a pick (build_lesson), so "Ready for you" keeps building."""
    async def go():
        gate = asyncio.Event()
        _, eng, model, sent = _prep_engine(monkeypatch, gate)

        async def no_search(*_a, **_k):
            return None

        monkeypatch.setattr(eng.session, "learn", no_search)
        await eng.dispatch(PREP)
        await asyncio.sleep(0.01)
        await eng.dispatch({"type": "learn", "payload": {"query": "python decorators"}})
        await eng.dispatch({"type": "learn", "payload": {"query": "python decorators", "mode": "video"}})
        kept = eng.prebuild.running("Intro to Python") is not None
        gate.set()
        await _settle(eng.prebuild)
        return kept, [p["prepared"]["state"] for t, p in sent if t == "library" and "prepared" in p]

    kept, states = asyncio.run(go())
    assert kept and states == ["building", "ready"]


def test_a_prepares_model_calls_are_tallied_as_prebuild_not_the_live_lesson():
    """The process-wide session tally is the live lesson's cost: a prepare's build (and its starter files) go under
    by_source "prebuild", as the speculative video prebuild's do."""
    from server.lesson import cost

    def folder(goal: str) -> str:
        cost.add_tokens("claude-haiku-5-5", 1000, 100, source="workspace")  # starter files (scaffold names a source)
        return "/tmp/x"

    async def build(goal: str, at: str) -> dict:
        counter = cost.start()  # build_text_lesson's own counter: "lesson" by default
        cost.add_tokens("claude-sonnet-5-5", 1000, 100)
        assert counter["source"] == "prebuild"
        return {}

    async def emit(_st: dict) -> None:
        return None

    async def go():
        pb = prebuild.Prebuilder(emit, build, folder, lambda g, at: "text-x" if at else None, lambda g: False)
        await pb.request("Intro to Python")
        await _settle(pb)
        cost.add_tokens("claude-haiku-5-5", 10, 10, source="coach")  # the live lesson's own call, after: untouched

    cost.session_end("test")
    asyncio.run(go())
    by = cost.session_end("test")["by_source"]
    assert set(by) == {"prebuild", "coach"} and by["prebuild"] > 0


async def _until_true(pred, timeout: float = 5.0) -> None:
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while not pred():
        if loop.time() > end:
            raise AssertionError("timed out")
        await asyncio.sleep(0.01)

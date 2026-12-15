"""Import a YouTube playlist: paste a link, get a plan of ordered lessons, build nothing, call no model.

End to end over the engine's real WebSocket (test_launch_contract's rig): playlist.get answers twice (the videos, then a
proposal), plan.start {playlistId, url, proposal} answers `plans` with one lesson per video in playlist order, each
with its videoId, the first `next` and the rest `todo`, none built. Every model client is patched to fail the test if
called. YouTube is a recorded page behind plans.playlist.TRANSPORT."""

from __future__ import annotations

import pytest

from server.orchestrator.tests.test_launch_contract import _engine, _until, quiet_env  # noqa: F401 - a fixture
from server.plans import catalog, playlist
from server.plans.tests.helpers import fixture, youtube_transport
from shared.contracts.events import PlaylistInfo, Plans

PLID = "PLtestTESTtest0123456789"
ORDER = ["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa4"]  # the recorded page, private and duplicate rows dropped


@pytest.fixture
def no_model(quiet_env, tmp_path, monkeypatch):  # noqa: F811
    """A private state folder, and every model entry point raising: a playlist import must never reach one."""
    monkeypatch.setenv("MIYAGI_STATE_DIR", str(tmp_path / "state"))
    catalog.reload()
    playlist._inflight.clear()
    asked: list[str] = []

    def boom(name: str):
        def fail(*_a, **_k):
            asked.append(name)
            raise AssertionError(f"a playlist import called the model ({name})")
        return fail

    from server.coach import llm

    for name in ("structured_call", "structured_call_retrying", "get_client", "warm"):
        monkeypatch.setattr(llm, name, boom(f"llm.{name}"))
    try:
        import anthropic

        for cls in ("Anthropic", "AsyncAnthropic"):
            monkeypatch.setattr(anthropic, cls, boom(f"anthropic.{cls}"))
    except ImportError:  # pragma: no cover - the SDK is optional in a stub install
        pass
    yield asked
    catalog.reload()


def _youtube(monkeypatch, pages: dict) -> list[str]:
    calls: list[str] = []
    monkeypatch.setattr(playlist, "TRANSPORT", youtube_transport(pages, calls))
    return calls


def _two_playlist_events(ws, url: str, rid: str) -> tuple[dict, dict]:
    ws.send_json({"type": "playlist.get", "payload": {"url": url, "reqId": rid}})
    first = _until(ws, "playlist")[-1]["payload"]
    second = _until(ws, "playlist")[-1]["payload"]
    for x in (first, second):
        PlaylistInfo.model_validate(x)
        assert x["reqId"] == rid and x["url"] == url and "error" not in x
    return first, second


@pytest.mark.parametrize("url", [
    f"https://www.youtube.com/playlist?list={PLID}",  # a bare playlist link
    f"https://www.youtube.com/watch?v=aaaaaaaaaa2&list={PLID}&index=2",  # a watch link inside the playlist
    f"https://youtu.be/aaaaaaaaaa2?list={PLID}",
])
def test_a_pasted_playlist_becomes_a_plan_with_no_model_and_no_build(no_model, monkeypatch, url):
    from fastapi.testclient import TestClient

    fetched = _youtube(monkeypatch, {"/playlist": (200, fixture("playlist_page.html"))})
    main, _eng, _, built = _engine(monkeypatch)
    with TestClient(main.app) as client, client.websocket_connect("/") as ws:
        assert ws.receive_json()["type"] == "engine.hello"
        first, second = _two_playlist_events(ws, url, "r-1")
        assert first["proposing"] is True and "proposal" not in first
        assert first["playlistId"] == PLID and first["videoCount"] == 3 and first["title"] == "Python for beginners"
        assert first["totalSeconds"] == 929 + 1272 + 1745
        assert [v["id"] for v in first["videos"]] == ORDER
        assert second["proposing"] is False and second["proposal"]["source"] == "playlist"
        assert [le["videoId"] for le in second["proposal"]["lessons"]] == ORDER

        ws.send_json({"type": "plan.start", "payload": {"playlistId": PLID, "url": url, "proposal": second["proposal"],
                                                         "reqId": "r-2"}})
        out = _until(ws, "plans")[-1]["payload"]
        Plans.model_validate(out)
        assert out["reqId"] == "r-2"
        plan = next(x for x in out["items"] if x["id"] == "pl-" + PLID)
        assert plan["source"] == "playlist" and plan["playlistId"] == PLID and plan["title"] == "Python for beginners"
        assert [le["videoId"] for le in plan["lessons"]] == ORDER
        assert [le["index"] for le in plan["lessons"]] == [0, 1, 2]
        assert [le["state"] for le in plan["lessons"]] == ["next", "todo", "todo"]
        assert all(not le.get("lessonId") and not le.get("libraryId") for le in plan["lessons"])
        assert plan["nextIndex"] == 0 and plan["done"] == 0 and plan["total"] == 3
    assert len(fetched) == 1  # the page, once: the proposal and the start reused it
    assert built == [] and no_model == []


def test_a_playlist_with_no_page_falls_back_to_the_feed(no_model, monkeypatch):
    from fastapi.testclient import TestClient

    _youtube(monkeypatch, {"/playlist": (200, fixture("playlist_empty.html")),
                           "/feeds/videos.xml": (200, fixture("playlist_feed.xml"))})
    main, _eng, _, built = _engine(monkeypatch)
    with TestClient(main.app) as client, client.websocket_connect("/") as ws:
        assert ws.receive_json()["type"] == "engine.hello"
        first, second = _two_playlist_events(ws, PLID, "r-f")
        assert first["videoCount"] == 2 and "totalSeconds" not in first  # the feed has no lengths
        ws.send_json({"type": "plan.start", "payload": {"playlistId": PLID, "proposal": second["proposal"]}})
        plan = next(x for x in _until(ws, "plans")[-1]["payload"]["items"] if x["id"] == "pl-" + PLID)
        assert [le["videoId"] for le in plan["lessons"]] == ["ccccccccccc", "ddddddddddd"]
        assert [le["state"] for le in plan["lessons"]] == ["next", "todo"]
    assert built == [] and no_model == []


def test_a_private_or_missing_playlist_is_a_lookup_error(no_model, monkeypatch):
    from fastapi.testclient import TestClient

    # A private playlist: the page has no rows and the feed is gone.
    _youtube(monkeypatch, {"/playlist": (200, fixture("playlist_empty.html")), "/feeds/videos.xml": (404, "")})
    main, _eng, _, built = _engine(monkeypatch)
    with TestClient(main.app) as client, client.websocket_connect("/") as ws:
        assert ws.receive_json()["type"] == "engine.hello"
        ws.send_json({"type": "playlist.get", "payload": {"url": f"https://www.youtube.com/playlist?list={PLID}",
                                                           "reqId": "r-p"}})
        got = _until(ws, "playlist")[-1]["payload"]
        PlaylistInfo.model_validate(got)
        assert got["error"] == "not_found" and got["proposing"] is False and not got["videos"]
        # A playlist the page cannot be read for: plan.start without a proposal says so, and the engine keeps going.
        ws.send_json({"type": "plan.start", "payload": {"playlistId": PLID, "reqId": "r-s"}})
        err = _until(ws, "error")[-1]["payload"]
        assert err["reqId"] == "r-s" and err["message"]
        ws.send_json({"type": "plans.list", "payload": {}})
        assert _until(ws, "plans")[-1]["payload"]["items"] == []
    assert built == [] and no_model == []

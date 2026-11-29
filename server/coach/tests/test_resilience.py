"""Demo-path resilience, coach side: every cloud failure during a coach or judge call becomes a typed CoachLLMError
(or a None verdict), never a raw exception. Offline only: a fake client stands in for the SDK (cost freeze)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import httpx
import pytest

from server import coach
from server.coach import common, llm
from server.coach import case_diffusion as d

REQ = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def run(coro):
    return asyncio.run(coro)


def _status(anthropic, cls: str, code: int, body: dict | None = None):
    return getattr(anthropic, cls)(f"Error code: {code}", response=httpx.Response(code, request=REQ), body=body)


def _fake(monkeypatch, *, create=None, stream=None):
    class Msgs:
        async def create(self, **kw):
            return await create(kw)

        def stream(self, **kw):
            return stream(kw)

    fake = SimpleNamespace(beta=SimpleNamespace(messages=Msgs()), messages=Msgs())
    fake.with_options = lambda **_: fake
    monkeypatch.setattr(llm, "get_client", lambda: fake)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")


class _DroppingStream:
    """A streamed reply whose connection drops after the first text delta (the SDK does not wrap this)."""

    def __init__(self, exc: BaseException):
        self.exc = exc

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def __aiter__(self):
        return self._events()

    async def _events(self):
        yield SimpleNamespace(type="text", text="{", snapshot="{")
        raise self.exc


def _call(**kw):
    return llm.structured_call(purpose="judge", model=llm.HAIKU, system=llm.cached_system("x"), user_text="u",
                               schema={"type": "object"}, **kw)


@pytest.mark.parametrize("cls,code", [("AuthenticationError", 401), ("RateLimitError", 429),
                                      ("InternalServerError", 503)])
def test_http_errors_are_typed_api_failures(monkeypatch, cls, code):
    import anthropic

    async def create(kw):
        raise _status(anthropic, cls, code)

    _fake(monkeypatch, create=create)
    with pytest.raises(llm.CoachLLMError) as ei:
        run(_call())
    assert ei.value.kind == "api" and f"API {code}" in str(ei.value)


def test_a_timeout_is_a_connection_failure(monkeypatch):
    import anthropic

    async def create(kw):
        raise anthropic.APITimeoutError(request=REQ)

    _fake(monkeypatch, create=create)
    with pytest.raises(llm.CoachLLMError) as ei:
        run(_call())
    assert ei.value.kind == "connection"


@pytest.mark.parametrize("exc", [httpx.ReadError("reset"), httpx.RemoteProtocolError("peer closed"),
                                 httpx.ReadTimeout("slow"), ConnectionResetError(54, "reset"), asyncio.TimeoutError()])
def test_a_network_drop_mid_stream_is_a_connection_failure(monkeypatch, exc):
    """Wi-Fi drops while the diagnosis streams in: a typed "connection" failure, not a raw httpx error."""
    _fake(monkeypatch, stream=lambda kw: _DroppingStream(exc))
    seen: list[str] = []
    with pytest.raises(llm.CoachLLMError) as ei:
        run(_call(on_text=lambda delta, snap: seen.append(delta)))
    assert ei.value.kind == "connection" and seen == ["{"]


def test_a_mid_stream_drop_is_retried_for_the_learners_question(monkeypatch):
    calls = {"n": 0}

    async def create(kw):
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ReadError("blip")
        return SimpleNamespace(stop_reason="end_turn", model=kw["model"], content=[SimpleNamespace(type="text", text='{"ok": 1}')],
                               usage=None)

    _fake(monkeypatch, create=create)
    res = run(llm.structured_call_retrying(delays=(0.0,), purpose="explain", model=llm.HAIKU,
                                           system=llm.cached_system("x"), user_text="u", schema={"type": "object"}))
    assert res.data == {"ok": 1} and calls["n"] == 2


def test_diagnose_mid_stream_drop_says_unavailable_not_a_raw_error(monkeypatch):
    async def create(kw):  # no screen: diagnose does not stream; an unwrapped transport error is the same case
        raise httpx.ReadError("reset")

    _fake(monkeypatch, create=create, stream=lambda kw: _DroppingStream(httpx.ReadError("reset")))
    common.set_lesson(d.LESSON)
    try:
        with pytest.raises(coach.CoachUnavailable, match="connection error"):
            run(coach.diagnose(d.STEP, d.HIGH_LR_FAILED, d.HIGH_LR_METRICS, d.HIGH_LR_CODE, on_targets=lambda t: None))
    finally:
        common.set_lesson(None)


@pytest.mark.parametrize("make", [
    lambda a: _status(a, "AuthenticationError", 401),
    lambda a: _status(a, "RateLimitError", 429),
    lambda a: _status(a, "InternalServerError", 503),
    lambda a: a.APITimeoutError(request=REQ),
    lambda a: httpx.ConnectError("offline"),
])
def test_the_judge_never_raises_and_says_why(monkeypatch, make):
    """A Check during an outage: no verdict (the automatic checks still answer) and a typed reason for the card."""
    import anthropic
    from server.coach import judge

    async def create(kw):
        raise make(anthropic)

    _fake(monkeypatch, create=create)
    step = {"id": "s1", "title": "Write add", "instructions": "Define add(a, b).",
            "checks": [{"id": "c1", "type": "visual", "label": "add() defined"}]}
    common.set_lesson({"lesson": {"id": "t", "title": "t"}, "steps": [step]})
    try:
        assert run(coach.judge_step(step, {"Code": ["def add(a, b):"]})) is None
    finally:
        common.set_lesson(None)
    assert judge.last_error and judge.last_error["kind"] in ("api", "connection")

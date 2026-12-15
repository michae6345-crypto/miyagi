"""A call whose thinking uses up max_tokens (the miyagi cloud caps every call at 4096, thinking included) is sent once
more with thinking off, so an ambitious goal's plan still comes back (Philo's "encryption thing based on Plato", Dec 12)."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

from server.lesson import claude, textlesson


def _usage():
    return SimpleNamespace(input_tokens=100, output_tokens=4096, cache_read_input_tokens=0, cache_creation_input_tokens=0)


class _Stream:
    def __init__(self, msg):
        self.msg = msg

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def get_final_message(self):
        return self.msg


def _fake(replies):
    seen: list[dict] = []

    class _Api:
        def stream(self, **kw):
            seen.append(kw)
            stop, text = replies[min(len(seen), len(replies)) - 1]
            return _Stream(SimpleNamespace(model=kw["model"], usage=_usage(), stop_reason=stop,
                                           content=[SimpleNamespace(type="text", text=text)]))

    api = _Api()
    return SimpleNamespace(messages=api, beta=SimpleNamespace(messages=api)), seen


@pytest.fixture(autouse=True)
def _no_refusal(monkeypatch):
    monkeypatch.setattr(claude, "_refused_now", lambda: None)


@pytest.mark.parametrize("mid,off", [("claude-sonnet-5-5", "between_tools"), ("claude-haiku-5-5", "disabled")])
def test_cut_off_by_thinking_retries_once_with_thinking_off(monkeypatch, mid, off):
    fake, seen = _fake([("max_tokens", ""), ("end_turn", json.dumps({"ok": True}))])
    monkeypatch.setattr(claude, "client", lambda: fake)
    msg, text = asyncio.run(claude._call_once(mid, "sys", "plan it", effort="medium", schema=None))
    assert json.loads(text) == {"ok": True}
    assert [kw["thinking"]["type"] for kw in seen] == ["adaptive", off]
    assert "fallbacks" not in seen[1] and "betas" not in seen[1]  # Sonnet 5 never reruns the thinking-off shape


def test_still_cut_off_says_so(monkeypatch):
    fake, seen = _fake([("max_tokens", "")])
    monkeypatch.setattr(claude, "client", lambda: fake)
    with pytest.raises(RuntimeError, match="max_tokens"):
        asyncio.run(claude._call_once("claude-haiku-5-5", "sys", "p", effort="low", schema=None))
    assert len(seen) == 2  # one retry, never a loop


def test_opus_is_not_retried_without_thinking(monkeypatch):
    fake, seen = _fake([("max_tokens", "")])
    monkeypatch.setattr(claude, "client", lambda: fake)
    with pytest.raises(RuntimeError, match="max_tokens"):
        asyncio.run(claude._call_once("claude-opus-5-5", "sys", "p", effort="low", schema=None))
    assert len(seen) == 1  # Opus 5.5 can't turn thinking off (400)


def test_plan_prompt_scopes_ambitious_and_loose_goals():
    p = textlesson.PLAN_PROMPT.format(goal="a really complicated Plato encryption thing", workdir="(empty)")
    assert "PARTS" in p and "most plausible concrete reading" in p  # big goals: main's parts rule; loose ones: ours
    assert "never refuse" in p

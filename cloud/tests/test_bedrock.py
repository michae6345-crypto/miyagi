"""Claude through Amazon Bedrock (AWS Activate credits), with Anthropic as the fallback, offline.

The upstream is an httpx.MockTransport on the app's client that answers as Bedrock (JSON, or AWS event-stream frames
for a streamed call) or as Anthropic. Nothing reaches a real provider.

    cd cloud && python -m pytest tests/test_bedrock.py -q
"""

from __future__ import annotations

import base64
import json
import struct
import zlib

import httpx
import pytest

from test_caps import install, make_cloud  # noqa: F401  (make_cloud is a fixture)

SONNET = "claude-sonnet-5-5"
HAIKU = "claude-haiku-5-5"
SONNET_ID = "us.anthropic.claude-sonnet-5-5-v1:0"
PATH = "/v1/anthropic/v1/messages"
BEDROCK_ENV = {"BEDROCK_API_KEY": "fake-bedrock-key", "BEDROCK_MODELS": json.dumps({SONNET: SONNET_ID}),
               "UPSTREAM_BEDROCK_URL": "http://bedrock.test"}
OK = {"type": "message", "model": SONNET, "content": [{"type": "text", "text": "hi"}], "stop_reason": "end_turn",
      "usage": {"input_tokens": 1000, "output_tokens": 100}}


# --------------------------------------------------------------------------- AWS event-stream frames, as Bedrock sends

def _header(name: str, value: str) -> bytes:
    n, v = name.encode(), value.encode()
    return bytes([len(n)]) + n + b"\x07" + struct.pack(">H", len(v)) + v


def frame(headers: dict, payload: bytes) -> bytes:
    hs = b"".join(_header(k, v) for k, v in headers.items())
    total = 16 + len(hs) + len(payload)
    prelude = struct.pack(">II", total, len(hs))
    prelude += struct.pack(">I", zlib.crc32(prelude))
    body = prelude + hs + payload
    return body + struct.pack(">I", zlib.crc32(body))


def chunk(event: dict) -> bytes:
    payload = json.dumps({"bytes": base64.b64encode(json.dumps(event).encode()).decode()}).encode()
    return frame({":event-type": "chunk", ":content-type": "application/json", ":message-type": "event"}, payload)


def answer_frames(inp: int = 1200, out: int = 40) -> list[bytes]:
    return [chunk({"type": "message_start", "message": {"model": SONNET, "usage": {"input_tokens": inp, "output_tokens": 1}}}),
            chunk({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
            chunk({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "That loop runs once."}}),
            chunk({"type": "content_block_stop", "index": 0}),
            chunk({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": out}}),
            chunk({"type": "message_stop", "amazon-bedrock-invocationMetrics": {"inputTokenCount": inp}})]


class Upstreams:
    """Answers Bedrock and Anthropic calls on the app's client and records each request."""

    def __init__(self, app_mod, bedrock_status: int = 200, stream_frames: list[bytes] | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.bedrock_status, self.stream_frames = bedrock_status, stream_frames
        app_mod.http = app_mod.upstream_client(httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.host == "bedrock.test":
            if self.bedrock_status != 200:
                return httpx.Response(self.bedrock_status, json={"message": "Too many requests"})
            if request.url.path.endswith("/invoke-with-response-stream"):
                data = b"".join(self.stream_frames or answer_frames())
                # split mid-frame so the decoder has to carry bytes over between chunks
                parts = [data[i:i + 37] for i in range(0, len(data), 37)]
                return httpx.Response(200, stream=httpx.ByteStream(b"".join(parts)),
                                      headers={"content-type": "application/vnd.amazon.eventstream"})
            return httpx.Response(200, json=OK)
        return httpx.Response(200, json={**OK, "content": [{"type": "text", "text": "from anthropic"}]})

    def hosts(self) -> list[str]:
        return [r.url.host for r in self.requests]


def call(client, h, body: dict, **headers):
    return client.post(PATH, headers={**h, "x-miyagi-role": "coach", **headers}, json=body)


def ask(model: str = SONNET, stream: bool = False, **extra) -> dict:
    return {"model": model, "max_tokens": 100, "stream": stream, "messages": [{"role": "user", "content": "hi"}], **extra}


# --------------------------------------------------------------------------- routing

def test_a_mapped_model_goes_to_bedrock_with_a_bedrock_body(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    up = Upstreams(app_mod)
    h, _ = install(client)
    r = call(client, h, ask())
    assert r.status_code == 200 and r.json()["content"][0]["text"] == "hi"
    req = up.requests[-1]
    assert req.url.host == "bedrock.test"
    assert req.url.raw_path.decode() == "/model/us.anthropic.claude-sonnet-5-5-v1%3A0/invoke"
    assert req.headers["authorization"] == "Bearer fake-bedrock-key" and "x-api-key" not in req.headers
    sent = json.loads(req.content)
    assert sent["anthropic_version"] == "bedrock-2023-05-31"
    assert "model" not in sent and "stream" not in sent and sent["messages"][0]["content"] == "hi"


def test_an_unmapped_model_stays_on_anthropic(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    up = Upstreams(app_mod)
    h, _ = install(client)
    assert call(client, h, ask(HAIKU)).status_code == 200
    assert "bedrock.test" not in up.hosts()


def test_without_bedrock_config_nothing_changes(make_cloud):
    client, app_mod = make_cloud()
    up = Upstreams(app_mod)
    h, _ = install(client)
    assert call(client, h, ask()).json()["content"][0]["text"] == "from anthropic"
    assert "bedrock.test" not in up.hosts()


def test_the_refusal_fallback_is_dropped_on_bedrock_by_default(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    up = Upstreams(app_mod)
    h, _ = install(client)
    r = call(client, h, ask(fallbacks="default"), **{"anthropic-beta": "server-side-fallback-2026-07-01"})
    assert r.status_code == 200 and up.requests[-1].url.host == "bedrock.test"
    sent = json.loads(up.requests[-1].content)
    assert "fallbacks" not in sent and "anthropic_beta" not in sent
    assert "anthropic-beta" not in up.requests[-1].headers


def test_keeping_the_refusal_fallback_keeps_those_calls_on_anthropic(make_cloud):
    client, app_mod = make_cloud(BEDROCK_DROP_FALLBACK="0", **BEDROCK_ENV)
    up = Upstreams(app_mod)
    h, _ = install(client)
    call(client, h, ask(fallbacks="default"), **{"anthropic-beta": "server-side-fallback-2026-07-01"})
    assert up.hosts()[-1] != "bedrock.test"
    call(client, h, ask())
    assert up.hosts()[-1] == "bedrock.test"


def test_server_tool_calls_stay_on_anthropic(make_cloud):
    _, app_mod = make_cloud(**BEDROCK_ENV)
    assert app_mod.bedrock_model_for(SONNET, None, 0) == SONNET_ID
    assert app_mod.bedrock_model_for(SONNET, None, 2) is None
    assert app_mod.bedrock_model_for(SONNET, "some-other-beta", 0) is None


def test_bad_or_disallowed_bedrock_mappings_are_skipped(make_cloud):
    env = {**BEDROCK_ENV, "BEDROCK_MODELS": json.dumps({SONNET: "bad id with spaces", "claude-opus-5-5": "x.y",
                                                         HAIKU: "us.anthropic.claude-haiku-5-5-v1:0"})}
    _, app_mod = make_cloud(**env)
    assert app_mod.BEDROCK_MODELS == {HAIKU: "us.anthropic.claude-haiku-5-5-v1:0"}
    _, app_mod = make_cloud(**{**BEDROCK_ENV, "BEDROCK_MODELS": "not json"})
    assert app_mod.BEDROCK_MODELS == {}


# --------------------------------------------------------------------------- fallback

def test_a_bedrock_refusal_falls_back_to_anthropic(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    up = Upstreams(app_mod, bedrock_status=429)
    h, _ = install(client)
    r = call(client, h, ask())
    assert r.status_code == 200 and r.json()["content"][0]["text"] == "from anthropic"
    assert up.hosts()[0] == "bedrock.test" and up.hosts()[1] != "bedrock.test"
    assert up.requests[1].headers["x-api-key"] == "fake-upstream-key"
    assert json.loads(up.requests[1].content)["model"] == SONNET  # the Anthropic body, not the Bedrock one


def test_repeated_bedrock_failures_skip_bedrock_for_a_while(make_cloud):
    client, app_mod = make_cloud(BEDROCK_TRIP_AFTER="2", **BEDROCK_ENV)
    up = Upstreams(app_mod, bedrock_status=503)
    h, _ = install(client)
    for _ in range(2):
        assert call(client, h, ask()).status_code == 200
    assert up.hosts().count("bedrock.test") == 2
    up.bedrock_status = 200
    call(client, h, ask())
    assert up.hosts().count("bedrock.test") == 2  # cooling down: straight to Anthropic
    app_mod._bedrock_fails["until"] = 0.0
    call(client, h, ask())
    assert up.hosts()[-1] == "bedrock.test"


def test_bedrock_only_proxy_passes_bedrocks_refusal_on_and_never_cools_down(make_cloud):
    client, app_mod = make_cloud(BEDROCK_TRIP_AFTER="1", unset=("ANTHROPIC_API_KEY",), **BEDROCK_ENV)
    up = Upstreams(app_mod, bedrock_status=429)
    h, _ = install(client)
    r = call(client, h, ask())
    assert r.status_code == 429 and r.json()["error"]["type"] == "rate_limit_error"  # retryable, as from Anthropic
    up.bedrock_status = 200
    assert call(client, h, ask()).status_code == 200  # no cooldown: there is nowhere else to go
    assert call(client, h, ask(HAIKU)).status_code == 503  # unmapped and no Anthropic key


def test_a_bad_request_skips_bedrock_for_that_shape_only(make_cloud):
    client, app_mod = make_cloud(BEDROCK_TRIP_AFTER="1", **BEDROCK_ENV)
    up = Upstreams(app_mod, bedrock_status=400)
    h, _ = install(client)
    assert call(client, h, ask(temperature=0.5)).status_code == 200  # Bedrock 400, then Anthropic
    assert up.hosts().count("bedrock.test") == 1
    call(client, h, ask(temperature=0.5))
    assert up.hosts().count("bedrock.test") == 1  # same shape: straight to Anthropic
    up.bedrock_status = 200
    call(client, h, ask())
    assert up.hosts()[-1] == "bedrock.test"  # other calls still use Bedrock: a 400 trips nothing


def test_an_exception_before_the_first_event_falls_back_to_anthropic(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    exc = frame({":message-type": "exception", ":exception-type": "throttlingException"}, b'{"message":"slow down"}')
    up = Upstreams(app_mod, stream_frames=[exc])
    h, _ = install(client)
    r = call(client, h, ask(stream=True))
    assert r.status_code == 200 and up.hosts()[0] == "bedrock.test" and up.hosts()[1] != "bedrock.test"
    assert "from anthropic" in r.text


# --------------------------------------------------------------------------- streaming

def _events(text: str) -> list[dict]:
    return [json.loads(line[5:]) for line in text.splitlines() if line.startswith("data:")]


def test_a_streamed_bedrock_answer_reaches_the_client_as_anthropic_sse(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    up = Upstreams(app_mod)
    h, _ = install(client)
    r = call(client, h, ask(stream=True))
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    assert up.requests[-1].url.path.endswith("/invoke-with-response-stream")
    events = _events(r.text)
    assert [e["type"] for e in events] == ["message_start", "content_block_start", "content_block_delta",
                                           "content_block_stop", "message_delta", "message_stop"]
    assert events[2]["delta"]["text"] == "That loop runs once."
    assert "amazon-bedrock-invocationMetrics" not in events[-1]
    assert "event: message_stop\n" in r.text


def test_a_bedrock_stream_exception_becomes_an_error_event(make_cloud):
    client, app_mod = make_cloud(**BEDROCK_ENV)
    exc = frame({":message-type": "exception", ":exception-type": "throttlingException", ":content-type": "application/json"},
                b'{"message":"slow down"}')
    Upstreams(app_mod, stream_frames=answer_frames()[:3] + [exc])
    h, _ = install(client)
    events = _events(call(client, h, ask(stream=True)).text)
    assert events[-1] == {"type": "error", "error": {"type": "rate_limit_error",
                                                     "message": "The AI service stopped mid-answer. Try again."}}


# --------------------------------------------------------------------------- the decoder

def test_the_decoder_reads_frames_split_anywhere_and_refuses_bad_checksums(make_cloud):
    _, app_mod = make_cloud()
    data = b"".join(answer_frames())
    dec = app_mod.EventStreamDecoder()
    frames = [f for i in range(0, len(data), 5) for f in dec.feed(data[i:i + 5])]
    assert len(frames) == 6 and frames[0][0][":event-type"] == "chunk"
    bad = bytearray(answer_frames()[0])
    bad[-1] ^= 0xFF
    with pytest.raises(app_mod.EventStreamError):
        app_mod.EventStreamDecoder().feed(bytes(bad))
    with pytest.raises(app_mod.EventStreamError):
        app_mod.EventStreamDecoder().feed(b"\x00" * 16)

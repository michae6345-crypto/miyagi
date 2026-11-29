"""Shared key accessor for every engine module (the miyagi cloud; provider keys from the environment in dev only).

No bring-your-own-key (Michael, Nov 29): every model call in the shipped app goes through miyagi-cloud. A provider key
(anthropic / gemini / elevenlabs) the app sends in config.keys is ignored: never stored, never exported, never used.
With MIYAGI_CLOUD_ONLY=1 at engine start (the packaged app pins it, app/src/main/localEngine.ts launchPins), provider
keys in the environment are ignored too and dropped from os.environ, so the cloud is the only path. A dev engine (no
pin) still reads .env / shell keys for local runs and tests.

The app sends `config.keys` on connect; the orchestrator hands them here (in memory only,
never logged), and only the install token is kept. Modules read keys with `get_key("anthropic")`
instead of os.environ:

    from server.config import get_key
    key = get_key("gemini")   # cloud token > env var (dev only) > None

Names match `config.keys` in shared/contracts/events.ts.

miyagi cloud (DISTRIBUTION-PLAN section 1). When the app sends `miyagiCloud` (the proxy URL) and
`miyagiToken` (the anonymous install token), or the engine runs with MIYAGI_CLOUD_URL and
MIYAGI_CLOUD_TOKEN, Claude and Gemini calls go through the proxy with the token as the provider
key. A dev engine's .env key (no cloud) goes straight to that provider, never to the proxy. Build every client from
`anthropic_kwargs()` / `gemini_kwargs()` so this holds everywhere.

The cloud URL is the proxy's API root, `https://<host>/v1` (not the bare host): the engine appends
`/anthropic` and `/gemini`, so the SDKs land on the proxy's `/v1/anthropic/v1/messages` and
`/v1/gemini/v1beta/models/{model}:generateContent` (claude/eng-proxy cloud/app.py). The app mints the
install token at `<host>/v1/register`. A bare host would 404 on every call.

The install token lives here in memory only. It is never written to os.environ (no ANTHROPIC_API_KEY,
GEMINI_API_KEY, MIYAGI_CLOUD_TOKEN or ANTHROPIC_BASE_URL export). Keys from .env or the shell the engine was
started from DO sit in os.environ. `safe_env(...)` drops them (SECRET_ENV_RE), and every subprocess launch outside
the PENDING files in server/tests/test_safe_env.py passes `env=safe_env(...)`: the editor CLI (and with it VS Code
and its terminals), the where-row and live-fresh helpers, screencapture. test_safe_env.py fails on any new launch
that passes no env. Four PENDING files still hand children the engine's os.environ, keys included, until their
lanes fix them: orchestrator/session.py ("run it for me" builds env = dict(os.environ) for the learner's code),
workspace/setup.py (pip, brew and python -m venv get a copy of os.environ), orchestrator/workspace.py (the
background editor Popen passes no env) and workspace/core.py (git runs with {**os.environ, ...}). A non-cloud key (.env, dev
only) always goes to https://api.anthropic.com: ANTHROPIC_BASE_URL is ignored by every engine client.

Where the cloud may be (claude/eng-keys-ssrf): config.keys.miyagiCloud and MIYAGI_CLOUD_URL are used only when
their host is miyagi-cloud.onrender.com, one listed in MIYAGI_CLOUD_HOSTS (comma separated), or the host of the
MIYAGI_CLOUD_URL the engine was started with (the app's engine spawn passes its own MIYAGI_CLOUD_URL down, and
features/cloud.ts sends that same host as miyagiCloud, so a staging or dev cloud keeps working). All of these are
read once at engine start. http(s)://127.0.0.1 / localhost only when the engine started with MIYAGI_DEV_CLOUD=1 or
with a loopback MIYAGI_CLOUD_URL. Anything else is ignored with a warning naming only the host, so whoever can send
config.keys cannot point the install token, the prompts and the learner's screen at their own server. A value put
into os.environ later (a .env loaded lazily, a test) widens nothing.

Cost guards (BUILD-PLAN E4): `guard_model()` turns any Opus / Fable / Mythos choice into Sonnet
unless MIYAGI_ALLOW_OPUS=1 (and never through the cloud, which rejects them), and
`fallback_kwargs()` adds the server-side refusal fallback only in a form that cannot land on Opus.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

log = logging.getLogger("server.config")

KEY_ENV = {  # what the app may send in config.keys, and what config.status reports (ConfigStatus in events.ts)
    "anthropic": "ANTHROPIC_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "tigerUrl": "TIGER_DATABASE_URL",  # retired: always 'missing', see RETIRED_KEYS
    "elevenlabs": "ELEVENLABS_API_KEY",
    "miyagiToken": "MIYAGI_CLOUD_TOKEN",  # the app's anonymous install token for the miyagi cloud proxy
}
# Dropped vendors (DISTRIBUTION-PLAN, claude/eng-drop-vendors): miyagi no longer asks for Tiger Data. Its name stays in
# KEY_ENV only because config.status must still carry it (ConfigStatus requires `tigerUrl` until the contract makes
# it optional). A value the app sends for it is ignored: never stored, never exported to os.environ.
# - Tiger Data is replaced by the local SQLite store (server/checks/tiger.py, `metrics_db_path()`); the engine's
#   writer no longer reads TIGER_DATABASE_URL, so config.status.tigerUrl is always 'missing'.
# Names the app sends that are not in KEY_ENV (older builds, future ones) are ignored: set_app_keys only reads
# the names it knows. Full code removal is ROADMAP 3.6.
RETIRED_KEYS = ("tigerUrl",)
# Your own key is gone (Michael, Nov 29): the app may no longer supply a provider key. Their names stay in KEY_ENV for
# config.status (the contract requires them); a value the app sends is ignored, like a retired key.
APP_PROVIDER_KEYS = ("anthropic", "gemini", "elevenlabs")
CLOUD_ONLY_ENV = "MIYAGI_CLOUD_ONLY"  # =1 at engine start (the packaged app pins it): environment provider keys are ignored
PROVIDER_ENV = ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ELEVENLABS_API_KEY")
CLOUD_URL_ENV = "MIYAGI_CLOUD_URL"  # config.keys.miyagiCloud wins over it
CLOUD_PROVIDERS = ("anthropic", "gemini")  # what the proxy forwards (Gemini: watching YouTube video only)
ANTHROPIC_DIRECT_URL = "https://api.anthropic.com"

CLOUD_ONLY: bool = os.environ.get(CLOUD_ONLY_ENV, "") == "1"  # read once, at engine start
if CLOUD_ONLY:  # nothing in this process (or a child that copies os.environ) can find a provider key
    # Set to "" rather than popped: every .env loader in the engine (orchestrator/config.py, coach/llm.py, lesson/gemini.py,
    # finder/env.py, screen/reader.py; packaged TUT_ENV=~/miyagi/engine/engine.env) runs later with override=False, and
    # an existing empty variable stops each of them from putting a key back.
    for _var in PROVIDER_ENV:
        os.environ[_var] = ""

_app_keys: dict[str, str] = {}
_warned_app_keys = False
_app_cloud_url: str | None = None


def usable(value: str | None) -> bool:
    """Non-empty and not a placeholder like `postgres://...`."""
    return bool(value) and "..." not in value  # type: ignore[operator]


DEFAULT_CLOUD_HOST = "miyagi-cloud.onrender.com"  # app/src/main/features/cloud.ts DEFAULT_CLOUD_URL
CLOUD_HOSTS_ENV = "MIYAGI_CLOUD_HOSTS"  # more allowed proxy hosts, comma separated (staging), read at engine start
DEV_CLOUD_ENV = "MIYAGI_DEV_CLOUD"  # =1 at engine start: a local proxy on http://127.0.0.1 / localhost is allowed
_LOOPBACK_HOSTS = ("localhost", "127.0.0.1", "::1")


def _norm_host(host: str | None) -> str:
    return (host or "").strip().lower().rstrip(".")


def _hosts_from_env(raw: str | None) -> frozenset[str]:
    return frozenset(_norm_host(h) for h in (raw or "").split(",") if h.strip())


def _start_url_host(raw: str | None) -> str:
    """The host of the MIYAGI_CLOUD_URL the engine was started with ('' when unset, `off` or unparsable). The app
    spawns the engine with its own environment, so this is the cloud the app itself talks to (staging, dev)."""
    try:
        return _norm_host(urlsplit((raw or "").strip()).hostname)
    except ValueError:
        return ""


START_CLOUD_HOST: str = _start_url_host(os.environ.get(CLOUD_URL_ENV))  # read once, at engine start
CLOUD_HOSTS: frozenset[str] = (frozenset({DEFAULT_CLOUD_HOST}) | _hosts_from_env(os.environ.get(CLOUD_HOSTS_ENV))
                               | ({START_CLOUD_HOST} if START_CLOUD_HOST not in ("", *_LOOPBACK_HOSTS) else frozenset()))
# This Mac's own proxy: MIYAGI_DEV_CLOUD=1, or the engine was started with a loopback MIYAGI_CLOUD_URL.
DEV_CLOUD: bool = os.environ.get(DEV_CLOUD_ENV, "") == "1" or START_CLOUD_HOST in _LOOPBACK_HOSTS


def cloud_host_allowed(host: str | None, scheme: str = "https") -> bool:
    """May the install token and the prompts go to `host`? CLOUD_HOSTS over https (the default, MIYAGI_CLOUD_HOSTS
    and the start-time MIYAGI_CLOUD_URL host); this Mac (http or https) only when DEV_CLOUD. Nothing else: no
    wildcard, not even a reserved TLD, since a LAN resolver plus a trusted MITM CA could answer for it."""
    h = _norm_host(host)
    if not h:
        return False
    if h in _LOOPBACK_HOSTS:
        return DEV_CLOUD and scheme in ("http", "https")
    if scheme != "https":
        return False
    return h in CLOUD_HOSTS


def _clean_url(value: str | None) -> str | None:
    """An https URL on an allowed proxy host (cloud_host_allowed) without a trailing slash, else None. Plain http
    only for this Mac, and only with MIYAGI_DEV_CLOUD=1. A refused host is logged by name (never the full URL)."""
    v = (value or "").strip().rstrip("/")
    if not usable(v) or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in v):  # urlsplit strips tab/CR/LF; httpx won't
        return None
    try:
        u = urlsplit(v)
        host = u.hostname
        u.port  # noqa: B018  raises ValueError on a bad port
    except ValueError:
        return None
    if not host or u.query or u.fragment or u.username or u.password:
        return None
    if u.scheme not in ("http", "https"):
        return None
    if not cloud_host_allowed(host, u.scheme):
        _warn_host(host, u.scheme)
        return None
    return v


_warned_hosts: set[tuple[str, str]] = set()
_WARNED_HOSTS_MAX = 64  # past this, refused hosts are still refused, just not logged again


def _warn_host(host: str, scheme: str) -> None:
    key = (host.lower(), scheme)
    if key in _warned_hosts or len(_warned_hosts) >= _WARNED_HOSTS_MAX:
        return
    _warned_hosts.add(key)
    if host.lower() in _LOOPBACK_HOSTS:
        log.warning("miyagi cloud: ignoring the local proxy host %s (start the engine with %s=1 or a local %s to "
                    "allow it)", host, DEV_CLOUD_ENV, CLOUD_URL_ENV)
    else:
        log.warning("miyagi cloud: ignoring %s proxy host %s (not %s, in %s or the engine's start-time %s)", scheme,
                    host, DEFAULT_CLOUD_HOST, CLOUD_HOSTS_ENV, CLOUD_URL_ENV)


def set_app_keys(keys: dict) -> None:
    """Store the install token from the app (empty / placeholder values are ignored), plus the cloud URL. A provider
    key (APP_PROVIDER_KEYS: an older app's Settings key) is ignored and logged once (never the value)."""
    global _app_cloud_url, _warned_app_keys
    before = cloud_token()
    for name in KEY_ENV:
        if name in RETIRED_KEYS or name in APP_PROVIDER_KEYS:  # the app can no longer supply these
            _app_keys.pop(name, None)
            if name in APP_PROVIDER_KEYS and usable((keys.get(name) or "").strip()) and not _warned_app_keys:
                _warned_app_keys = True
                log.warning("config.keys: ignoring a provider key from the app (own keys are gone; the cloud is the path)")
            continue
        v = (keys.get(name) or "").strip()
        if usable(v):
            _app_keys[name] = v
        else:
            _app_keys.pop(name, None)
    raw = keys.get("miyagiCloud")
    if raw and isinstance(raw, str):
        url = _clean_url(raw)
        if url:
            _app_cloud_url = url
        else:  # not an allowed https proxy: keep the URL we had (None on a first connect = the cloud stays off)
            log.warning("config.keys.miyagiCloud refused; the cloud URL is unchanged")
    else:
        _app_cloud_url = None  # the app turned the cloud off (no miyagiCloud)
    if cloud_token() != before:  # a new install token (or none): whatever the proxy said about the old one is moot
        _clear_verdict()


def _env_key(name: str) -> str | None:
    if CLOUD_ONLY and name in APP_PROVIDER_KEYS:  # packaged: only the cloud
        return None
    v = os.environ.get(KEY_ENV.get(name) or name, "")
    return v if usable(v) else None


# ------------------------------------------------------------------ the miyagi cloud


def cloud_url() -> str | None:
    """The proxy's base URL: config.keys.miyagiCloud, else MIYAGI_CLOUD_URL, else None."""
    return _app_cloud_url or _clean_url(os.environ.get(CLOUD_URL_ENV))


def cloud_token() -> str | None:
    return _app_keys.get("miyagiToken") or _env_key("miyagiToken")


def cloud_on() -> bool:
    """Both the proxy URL and an install token are known."""
    return bool(cloud_url() and cloud_token())


def mode(provider: str) -> str:
    """How calls to `provider` are made: 'cloud' (the install token, through the proxy) | 'env' (a dev engine's .env
    key, sent direct; never with MIYAGI_CLOUD_ONLY) | 'missing'. 'byok' is gone (Nov 29): the app can't set a key."""
    if provider in CLOUD_PROVIDERS and cloud_on():
        return "cloud"
    return "env" if _env_key(provider) else "missing"


def cloud_status() -> str:
    """config.status.cloud: 'ok' (URL and token) | 'missing' (URL but no token yet) | 'off', or what the proxy last
    said about the current token (cloud_verdict): 'unauthorized' (unknown or disabled install) | 'paused' | 'quota'."""
    if not cloud_url():
        return "off"
    if not cloud_token():
        return "missing"
    v = cloud_verdict()
    return v["state"] if v else "ok"


def get_key(name: str) -> str | None:
    """The install token for miyagiToken, the cloud token for anthropic / gemini in cloud mode, else
    the environment (.env; never with MIYAGI_CLOUD_ONLY), else None. Pass the result to `anthropic_kwargs(key=...)` /
    `gemini_kwargs(key=...)`, which send a cloud token to the proxy and any other key direct."""
    if name in _app_keys:
        return _app_keys[name]
    if name in CLOUD_PROVIDERS and cloud_on():
        return cloud_token()
    return _env_key(name)


def is_cloud_token(key: str | None) -> bool:
    return bool(key) and cloud_on() and key == cloud_token()


def key_source(name: str) -> str:
    """'ok' (the install token from the app) | 'cloud' (the miyagi cloud) | 'env' | 'missing': the config.status value
    (never the key). A provider is never 'ok' now: the app can't set one.
    tigerUrl is always 'missing': the engine no longer reads TIGER_DATABASE_URL (the local store replaced Tiger)."""
    if name == "tigerUrl":
        return "missing"
    m = mode(name) if name in CLOUD_PROVIDERS else ("byok" if name in _app_keys else ("env" if _env_key(name) else "missing"))
    return {"byok": "ok"}.get(m, m)


def has_anthropic() -> bool:
    return mode("anthropic") != "missing"


def anthropic_kwargs(role: str | None = None, *, key: str | None = None) -> dict:
    """Constructor kwargs for anthropic.Anthropic / AsyncAnthropic: `{api_key, base_url[, default_headers]}`.

    `key` given: that key (a cloud token goes to the proxy, anything else straight to Anthropic).
    `key` None: the current mode (cloud > .env in dev); {} when there is no credential,
    so the SDK falls back to its own environment lookup. `role` (coach, scene, lesson, finder,
    diagram, workspace) rides along as `x-miyagi-role` on cloud calls for the proxy's usage log."""
    if key is None:
        m = mode("anthropic")
        if m == "missing":
            # Cloud only: never {} (the SDK would look in os.environ itself). An empty key fails the call, offline.
            return {"api_key": "", "base_url": ANTHROPIC_DIRECT_URL} if CLOUD_ONLY else {}
        key = cloud_token() if m == "cloud" else get_key("anthropic")
    if is_cloud_token(key):
        kw: dict = {"api_key": key, "base_url": f"{cloud_url()}/anthropic"}
        if role:
            kw["default_headers"] = {"x-miyagi-role": role}
        return kw
    # an explicit base URL: a .env key always goes to api.anthropic.com and never follows
    # ANTHROPIC_BASE_URL (which the engine ignores, for 'env' mode too) to the proxy or anywhere else
    return {"api_key": key, "base_url": ANTHROPIC_DIRECT_URL}


def gemini_http_options(role: str | None = None, *, key: str | None = None, **extra):
    """google.genai HttpOptions pointing at the proxy for a cloud token, else None (plus `extra`
    options such as retry_options, which are kept either way)."""
    if key is None:
        key = get_key("gemini")
    if is_cloud_token(key):
        from google.genai import types

        # v1beta: the proxy serves /v1/gemini/v1beta/models/{m} only, and google-genai 3.x defaults to v1
        extra.setdefault("api_version", "v1beta")
        return types.HttpOptions(base_url=f"{cloud_url()}/gemini", headers={"x-miyagi-role": role} if role else None,
                                 **extra)
    if extra:
        from google.genai import types

        return types.HttpOptions(**extra)
    return None


def gemini_kwargs(role: str | None = None, *, key: str | None = None, **http_extra) -> dict:
    """Constructor kwargs for google.genai.Client: `{api_key[, http_options]}`, or {} with no key.
    Through the cloud only video calls (a YouTube fileData part) are allowed; text calls get 403."""
    if key is None:
        key = get_key("gemini")
    if not key:
        return {}
    kw: dict = {"api_key": key}
    opts = gemini_http_options(role, key=key, **http_extra)
    if opts is not None:
        kw["http_options"] = opts
    return kw


def gemini_text_ok() -> bool:
    """May Gemini take a text-only call (finder scoring, the adapt pass)? Not through the cloud."""
    return mode("gemini") == "env"


CLOUD_ERRORS = {  # plain card copy for the proxy's own refusals (no em dashes: UI copy)
    # One line each, short enough for the pill (tests/test_error_copy.py). miyagi_auth: a 401 is healed by the app on
    # its own (it mints a new install token, main/features/cloud.ts), so the way forward is a moment, not a relaunch.
    "miyagi_paused": "miyagi is paused. Try again in a few minutes.",
    "miyagi_quota": "You've reached today's limit. It resets tomorrow.",
    "miyagi_auth": "miyagi couldn't verify this Mac. Try again in a moment.",
    "miyagi_region": "miyagi isn't available in your region yet.",  # the cloud's own words (451 region_unavailable)
}


def _error_body(exc: BaseException) -> dict:
    """The parsed error JSON: anthropic's APIStatusError.body, or google.genai's APIError.details."""
    for attr in ("body", "details"):
        b = getattr(exc, attr, None)
        if isinstance(b, list) and len(b) == 1:
            b = b[0]
        if isinstance(b, dict):
            return b
    return {}


def _proxy_shaped(err: dict, status: int | None) -> bool:
    """The proxy's own error() shape: {type, status: TYPE.upper(), code: <http status>}. Anthropic's
    errors (forwarded unchanged) carry no code/status; Google's carry no type."""
    typ = err.get("type")
    return isinstance(typ, str) and err.get("status") == typ.upper() and err.get("code") == status


def cloud_error(exc: BaseException, provider: str = "anthropic") -> str | None:
    """'miyagi_paused' | 'miyagi_quota' | 'miyagi_auth' | 'miyagi_region' when `exc` (an SDK status error from a
    `provider` call) is the miyagi cloud turning the call away, else None. Look the card text up in CLOUD_ERRORS.
    miyagi_region: 451 region_unavailable (the cloud's region block): not a verdict on the token (no token_invalid, no
    re-mint, config.status unchanged); region_blocked() turns true so callers stop calling the cloud this session.

    Read against claude/eng-proxy cloud/app.py: the kill switch is 503 `proxy_disabled` (paused); a disabled
    install is 403 `permission_error` and an unknown token 401 (auth, in cloud mode only); the quota stop is
    429 `rate_limit_error` in the proxy's own shape (quota, so nobody retries it; an upstream 429 forwarded
    as is stays an ordinary rate limit). `miyagi_paused` / `miyagi_quota` / `miyagi_auth` as the type are
    read too (Core request 6).

    Side effect (install token self-heal): in cloud mode the verdict is remembered for the current install token
    (cloud_status() reports it) and the listeners from on_cloud_verdict() hear about each new one."""
    status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    code = _classify_cloud(exc, provider, status)
    if code:
        try:
            _record_verdict(code, status, exc, provider)
        except Exception:  # classifying a refusal never raises
            log.exception("could not record the miyagi cloud verdict")
    return code


def _classify_cloud(exc: BaseException, provider: str, status) -> str | None:
    body = _error_body(exc)
    if body.get("error") == "region_unavailable" or (status == 451 and mode(provider) == "cloud"):
        return "miyagi_region"  # the region block (cloud/app.py, D9): flat {"error": "region_unavailable", "message"}
    err = body.get("error") if isinstance(body.get("error"), dict) else {}
    typ = body.get("type")
    if typ in (None, "error"):
        typ = err.get("type")
    if typ in CLOUD_ERRORS:
        return typ
    text = str(exc)
    if typ == "proxy_disabled" or (status == 503 and ("miyagi_paused" in text or "proxy_disabled" in text)):
        return "miyagi_paused"
    if status == 429 and "miyagi_quota" in text:
        return "miyagi_quota"
    if mode(provider) != "cloud":  # a direct key: a 401/403/429 is the provider's, not the cloud's
        return None
    if status == 401 or (status == 403 and typ == "permission_error"):
        return "miyagi_auth"
    if status == 429 and typ == "rate_limit_error" and _proxy_shaped(err, 429):
        return "miyagi_quota"
    return None


# ------------------------------------------------------------------ what the proxy said about this install token
#
# cloud_error() remembers the proxy's refusal for the token in use, so config.status.cloud can say so and the app can
# heal: a 401 means the proxy does not know the token (its database was reset): the orchestrator sends the app
# `cloud.token_invalid` once per token and the app mints a new one. A 403 means an operator disabled this install:
# no token_invalid (a new token would dodge the switch), config.status.cloud is 'unauthorized'. Paused and over quota
# are transient: they expire on their own (the next refused call sets them again). A new token from the app
# (set_app_keys) clears the verdict. "Unknown" is also kept per token on its own (_unknown), so a later paused or quota
# verdict for the same token neither hides it from config.status nor stops the repeat on a reconnect. Only a short
# sha256 of the token is kept here; the token is never logged.

PAUSED_TTL_S = 120.0
CloudListener = Callable[[dict], None]

_verdict_lock = threading.Lock()
_verdict: dict | None = None  # {"token": token id, "state": CloudState, "reason": str, "until": monotonic | None}
_unknown: set[str] = set()  # token ids the proxy said it does not know (a 401): one cloud.token_invalid each
_listeners: list[CloudListener] = []
_region_url: str | None = None  # the cloud URL that answered 451 region_unavailable (for this engine run)


def _token_id(token: str | None) -> str:
    return hashlib.sha256((token or "").encode()).hexdigest()[:16]


def _clear_verdict() -> None:
    global _verdict
    with _verdict_lock:
        _verdict = None


def on_cloud_verdict(fn: CloudListener) -> Callable[[], None]:
    """Call `fn(event)` on each new verdict about the current token, from whatever thread made the refused call.
    event: {"state": 'unauthorized' | 'paused' | 'quota', "reason": 'unknown_token' | 'disabled' | 'paused' | 'quota',
    "token_invalid": True the first time this token is reported unknown, "ttl": seconds until it lapses or None}.
    Returns the function that removes `fn`."""
    _listeners.append(fn)

    def off() -> None:
        if fn in _listeners:
            _listeners.remove(fn)

    return off


def region_blocked(provider: str | None = "anthropic") -> bool:
    """The miyagi cloud said 451 region_unavailable this run and `provider` goes through it: callers make no more cloud
    calls (the answer would be the same; a new token would not help, minting is blocked too). Lasts until the engine
    restarts or the app points it at another cloud URL. provider None: any call to the cloud (the shared lesson cache)."""
    url = _region_url
    return url is not None and url == cloud_url() and (provider is None or mode(provider) == "cloud")


def note_region_unavailable() -> None:
    """A 451 region_unavailable from the cloud (an AI call, the shared lesson cache): remember it and tell the listeners
    once ({"reason": "region_unavailable", "region": True, ...}). Never a token verdict."""
    global _region_url
    url = cloud_url()
    if url is None:
        return
    with _verdict_lock:
        if _region_url == url:
            return
        _region_url = url
    log.warning("miyagi cloud: region_unavailable; no more cloud calls this run")
    event = {"state": None, "reason": "region_unavailable", "token_invalid": False, "ttl": None, "region": True}
    for fn in [*_listeners]:
        try:
            fn(event)
        except Exception:  # a listener never breaks the caller's error handling
            log.exception("cloud verdict listener failed")


def cloud_verdict() -> dict | None:
    """The live verdict about the current install token ({state, reason}), or None."""
    with _verdict_lock:
        v = _verdict
    tid = _token_id(cloud_token())
    if tid in _unknown:  # dead for good, whatever came after (paused, quota)
        return {"state": "unauthorized", "reason": "unknown_token"}
    if v is None or v["token"] != tid:
        return None
    if v["until"] is not None and time.monotonic() >= v["until"]:
        return None
    return {"state": v["state"], "reason": v["reason"]}


def token_invalid_pending() -> bool:
    """The proxy does not know the current token (a 401): the app should mint a new one."""
    token = cloud_token()
    return bool(token) and _token_id(token) in _unknown


def _seconds_to_utc_midnight() -> float:
    now = datetime.now(UTC)
    nxt = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(60.0, (nxt - now).total_seconds())


def _exc_token(exc: BaseException) -> str | None:
    """The key the refused request carried (x-api-key / x-goog-api-key / Bearer), when the SDK error keeps the
    request; else None. Never logged: compared with the current token only."""
    response = getattr(exc, "response", None)
    for req in (getattr(exc, "request", None), getattr(response, "request", None) if response is not None else None):
        h = getattr(req, "headers", None)
        if h is None or not hasattr(h, "get"):
            continue
        v = h.get("x-api-key") or h.get("x-goog-api-key") or ""
        auth = h.get("authorization") or ""
        if not v and isinstance(auth, str) and auth[:7].lower() == "bearer ":
            v = auth[7:]
        if isinstance(v, str) and v.strip():
            return v.strip()
    return None


def _record_verdict(code: str, status, exc: BaseException, provider: str) -> None:
    global _verdict
    if code == "miyagi_region":  # about where this Mac is, not about the token: whichever token the call carried
        note_region_unavailable()
        return
    if mode(provider) != "cloud":
        return
    token = cloud_token()
    used = _exc_token(exc)
    if used is not None and used != token:  # a call made with an older token ended after the app sent a new one
        return
    if code == "miyagi_auth":
        state, reason, ttl = "unauthorized", ("unknown_token" if status == 401 else "disabled"), None
    elif code == "miyagi_paused":
        state, reason, ttl = "paused", "paused", PAUSED_TTL_S
    elif code == "miyagi_quota":
        state, reason, ttl = "quota", "quota", _seconds_to_utc_midnight()
    else:
        return
    tid = _token_id(token)
    with _verdict_lock:
        live = _verdict is not None and _verdict["token"] == tid and (
            _verdict["until"] is None or time.monotonic() < _verdict["until"])
        if live and _verdict["reason"] == reason:  # type: ignore[index]
            return  # already known: one event per verdict, not one per refused call
        _verdict = {"token": tid, "state": state, "reason": reason,
                    "until": None if ttl is None else time.monotonic() + ttl}
        first_invalid = reason == "unknown_token" and tid not in _unknown
        if first_invalid:
            _unknown.add(tid)
    log.warning("miyagi cloud: %s (config.status.cloud=%s)", reason, state)
    event = {"state": state, "reason": reason, "token_invalid": first_invalid, "ttl": ttl}
    for fn in [*_listeners]:
        try:
            fn(event)
        except Exception:  # a listener never breaks the caller's error handling
            log.exception("cloud verdict listener failed")


# ------------------------------------------------------------------ cost guards (E4)

SONNET = "claude-sonnet-5-5"
FALLBACK_BETA = "server-side-fallback-2026-07-01"
_PREMIUM = ("opus", "fable", "mythos")


def is_premium(model: str | None) -> bool:
    m = (model or "").lower()
    return any(p in m for p in _PREMIUM)


def opus_allowed() -> bool:
    """Opus (and Fable / Mythos) is opt-in only: MIYAGI_ALLOW_OPUS=1, and never through the cloud."""
    return os.environ.get("MIYAGI_ALLOW_OPUS", "0") == "1" and mode("anthropic") != "cloud"


def guard_model(model: str | None, default: str = SONNET, *, allow: bool | None = None) -> str:
    """`model`, unless it is Opus / Fable / Mythos and that is not allowed: then `default` (Sonnet).
    `allow` overrides the MIYAGI_ALLOW_OPUS check (lesson/claude.py keeps LESSON_ALLOW_OPUS); the
    cloud never gets one either way."""
    m = (model or "").strip() or default
    if not is_premium(m):
        return m
    ok = opus_allowed() if allow is None else (allow and mode("anthropic") != "cloud")
    if ok:
        return m
    if m not in _warned:
        _warned.add(m)
        log.warning("%s needs MIYAGI_ALLOW_OPUS=1 (and no miyagi cloud); using %s", m, default)
    return default


_warned: set[str] = set()


def fallback_kwargs(model: str) -> dict:
    """The server-side refusal fallback for `model`, only where it cannot reach an Opus nobody opted into.

    Sonnet 5.5: "default" (the API's documented targets for it are Claude Sonnet 5 only: cyber and frontier_llm
    declines rerun there, the rest stay refusals). An opted-in Opus / Fable: "default" (its targets are Opus 5 /
    Opus 4.8). A premium model that is not allowed, Haiku, anything else: none. The miyagi cloud prices by the
    response's model and strips `fallbacks` if an Opus id ever comes back. Add the result to a
    `client.beta.messages` call; {} means use `client.messages`."""
    m = (model or "").lower()
    if m.startswith(SONNET) or (is_premium(m) and opus_allowed()):
        return {"betas": [FALLBACK_BETA], "fallbacks": "default"}
    return {}


# ------------------------------------------------------------------ learner subprocesses

# Names never handed to a subprocess: provider keys, the cloud's token and URL, the engine's own token, the app's
# Supabase settings, TUT_ENV (the path of a .env file), a database URL (it carries a password), and anything named
# like a credential (AWS_SECRET_ACCESS_KEY, *_PRIVATE_KEY, GOOGLE_APPLICATION_CREDENTIALS ...). Other lanes import it.
SECRET_ENV_RE = re.compile(
    r"^(?:ANTHROPIC_|GEMINI_|GOOGLE_API|GOOGLE_GENAI|ELEVENLABS_|OPENAI_|SUPABASE_|TIGER_|MIYAGI_TOKEN|MIYAGI_CLOUD)"
    r"|^(?:MIYAGI_ENGINE_TOKEN|TUT_ENV|DATABASE_URL)$"
    r"|(?:_API_KEY|_SECRET|_SECRET_KEY|_TOKEN|_PASSWORD|_ACCESS_KEY|_PRIVATE_KEY|_CREDENTIALS|_DATABASE_URL)$",
    re.IGNORECASE,
)


def is_secret_env(name: str) -> bool:
    return bool(SECRET_ENV_RE.search(name)) or name in KEY_ENV.values()


def safe_env(base: dict | None = None, **extra: str) -> dict[str, str]:
    """A copy of the environment (or `base`) for any subprocess the engine starts (the learner's code, pip, a kernel,
    the editor CLI and so VS Code and its terminals, system tools): every name matching SECRET_ENV_RE removed (provider
    keys, the cloud token and URL, the engine token, Supabase, TUT_ENV, DATABASE_URL, *_API_KEY / *_SECRET / *_TOKEN /
    *_PASSWORD / *_ACCESS_KEY / *_PRIVATE_KEY / *_CREDENTIALS),
    then `extra` added. PATH, HOME, LANG, VIRTUAL_ENV and the rest are kept."""
    env = {k: v for k, v in dict(os.environ if base is None else base).items() if not is_secret_env(k)}
    env.update(extra)
    return env

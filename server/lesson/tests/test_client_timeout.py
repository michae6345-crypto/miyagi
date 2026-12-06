"""The lesson client is built with the SDK's own Timeout type (anthropic 2.x uses httpx2 and refuses httpx objects)."""
import anthropic
from anthropic import _base_client

from server.lesson import claude


def test_client_timeout_is_the_sdks_type():
    assert isinstance(claude.CLIENT_TIMEOUT, anthropic.Timeout)


def test_the_sdk_accepts_it():
    check = getattr(_base_client, "_reject_httpx_object", None)  # the check AsyncAnthropic(timeout=...) runs
    if check is not None:
        check("timeout", claude.CLIENT_TIMEOUT)  # raises TypeError for an httpx.Timeout

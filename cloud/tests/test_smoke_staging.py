"""scripts/smoke_staging.py (DEPLOY.md step 3) run against the real proxy shaped like staging: no upstream keys, HS256
accepted with a staging-only secret. Offline: nothing leaves the test process.

    cd cloud && python -m pytest tests -q
"""

from __future__ import annotations

import sys

import pytest

pytest.importorskip("jwt")
from test_session import ADMIN_TOKEN, CLOUD, JWKS, URL, make_cloud  # noqa: E402,F401  (make_cloud is a fixture)

sys.path.insert(0, str(CLOUD / "scripts"))
import smoke_staging  # noqa: E402

SECRET = "staging-only-hs256-secret-for-the-smoke-tests"
CHECKS = ["health", "install and no spend", "social", "admin", "admin: suspend and lift", "admin: account ban"]


def staging(make_cloud, secret: str = SECRET):
    """The proxy as DEPLOY.md sets staging up: no Anthropic or Gemini key, HS256 with a staging-only secret."""
    client, app_mod = make_cloud(ANTHROPIC_API_KEY="", GEMINI_API_KEY="")
    app_mod.verifier = app_mod.supabase_auth.SupabaseVerifier(URL, secret, lambda _url: JWKS, allow_hs256=True)
    return client, app_mod


def smoke(client, **kw) -> tuple[smoke_staging.Smoke, list[str]]:
    lines: list[str] = []
    args = {"jwt_secret": SECRET, "supabase_url": URL, "admin_token": ADMIN_TOKEN} | kw
    return smoke_staging.Smoke(client, out=lines.append, **args), lines


def statuses(s: smoke_staging.Smoke) -> list[tuple[str, str]]:
    return [(name, status) for name, status, _ in s.results]


def test_every_check_passes_on_a_staging_shaped_proxy(make_cloud):
    client, _ = staging(make_cloud)
    s, lines = smoke(client)
    assert s.run() == 0, lines
    assert statuses(s) == [(c, "PASS") for c in CHECKS]
    assert ADMIN_TOKEN not in "\n".join(lines) and SECRET not in "\n".join(lines)


def test_it_refuses_a_proxy_that_could_spend(make_cloud):
    client, app_mod = make_cloud()  # a (fake) Anthropic key: a model call there would be forwarded
    s, lines = smoke(client)
    assert s.run() == 2 and lines[-1].startswith("REFUSED")
    assert s.results == []
    assert app_mod.store._q("SELECT COUNT(*) FROM tokens")[0][0] == 0  # it stopped after /healthz: no install minted


@pytest.mark.parametrize("url", ["https://miyagi-cloud.onrender.com", "https://MIYAGI-CLOUD.onrender.com/healthz"])
def test_it_refuses_production_before_any_request(monkeypatch, capsys, url):
    def no_network(*a, **kw):
        raise AssertionError("a request was about to be made")

    monkeypatch.setattr(smoke_staging.httpx, "Client", no_network)
    assert smoke_staging.main(["--base-url", url], env={"STAGING_ADMIN_TOKEN": "x" * 40}) == 2
    assert "REFUSED" in capsys.readouterr().err


def test_a_wrong_commit_fails_and_stops(make_cloud):
    client, _ = staging(make_cloud)
    s, _ = smoke(client, expect_commit="deadbeef")
    assert s.run() == 1 and statuses(s) == [("health", "FAIL")]


def test_without_secrets_the_social_and_admin_checks_are_skipped(make_cloud):
    client, _ = staging(make_cloud)
    s, _ = smoke(client, jwt_secret="", admin_token="")
    assert s.run() == 0
    assert statuses(s) == [("health", "PASS"), ("install and no spend", "PASS")] + [(c, "SKIP") for c in CHECKS[2:]]


def test_a_broken_social_check_fails_the_run(make_cloud):
    client, _ = staging(make_cloud, secret="a-different-staging-secret-than-the-one-the-smoke-signs-with")
    s, lines = smoke(client)
    assert s.run() == 1
    assert statuses(s) == [("health", "PASS"), ("install and no spend", "PASS"), ("social", "FAIL"), ("admin", "PASS"),
                           ("admin: suspend and lift", "SKIP"), ("admin: account ban", "SKIP")]
    assert "failed: social" in lines[-1]

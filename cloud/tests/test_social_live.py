"""/v1/social mounted in the real proxy: a real (test-signed) Supabase token through app.py's verifier, the social
per-IP bucket, and /v1/account/delete removing the user's social rows. Offline: JWKS injected, nothing reaches Supabase.

    cd cloud && python -m pytest tests -q
"""

from __future__ import annotations

import threading

import pytest

pytest.importorskip("jwt")
from test_ratelimit import assert_rate_limited, xff  # noqa: E402
from test_session import ADMIN, EMAIL, JWKS, OTHER, USER, access_token, install, make_cloud  # noqa: E402,F401  (the fixture and helpers)


def H(sub: str = USER, **claims) -> dict:
    return {"Authorization": f"Bearer {access_token(sub, **claims)}"}


def test_social_works_with_a_real_token_and_refuses_a_bad_one(make_cloud):
    client, _ = make_cloud()
    me = client.get("/v1/social/me", headers=H())
    assert me.status_code == 200 and me.json()["id"].startswith("u_") and USER not in me.text
    assert client.get("/v1/social/me", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401
    assert client.get("/v1/social/me").status_code == 401


def test_friends_end_to_end(make_cloud):
    client, _ = make_cloud()
    code = client.get("/v1/social/me", headers=H(OTHER)).json()["code"]
    assert client.post("/v1/social/friends", json={"code": code}, headers=H()).json()["state"] == "requested"
    me_id = client.get("/v1/social/me", headers=H()).json()["id"]
    assert client.post(f"/v1/social/friends/{me_id}/accept", headers=H(OTHER)).json() == {"state": "friends"}
    other_id = client.get("/v1/social/me", headers=H(OTHER)).json()["id"]
    assert client.post(f"/v1/social/chats/{other_id}", json={"text": "hi"}, headers=H()).status_code == 200


def test_chat_polling_is_not_held_to_the_100_an_hour_ip_limit(make_cloud):
    client, _ = make_cloud(RATE_LIMIT_PER_IP_PER_HOUR="5")
    for _ in range(20):
        assert client.get("/v1/social/me", headers=H()).status_code == 200


def test_account_delete_removes_social(make_cloud):
    client, app_mod = make_cloud()
    code = client.get("/v1/social/me", headers=H(OTHER)).json()["code"]
    client.post("/v1/social/friends", json={"code": code}, headers=H())
    _, hd = install(client)
    r = client.post("/v1/account/delete", headers=hd, json={"access_token": access_token()})
    assert r.status_code == 200
    assert app_mod.social_store.profile(USER) is None
    assert client.get("/v1/social/friends", headers=H(OTHER)).json()["incoming"] == []


def test_the_jwks_fetch_runs_off_the_event_loop(make_cloud):
    """The first token check fetches Supabase's keys (up to 5 s): never on the loop every AI request shares."""
    fetched: list[int] = []
    client, app_mod = make_cloud(fetcher=lambda _url: fetched.append(threading.get_ident()) or JWKS)
    loop: list[int] = []

    @app_mod.app.get("/test-loop-thread")
    async def loop_thread():
        loop.append(threading.get_ident())
        return {}

    assert client.get("/v1/social/me", headers=H()).status_code == 200
    client.get("/test-loop-thread")
    assert fetched and loop and loop[0] not in fetched


# ---- admin routes: the same guard as /admin* (app.py ADMIN_PREFIXES) ----------------------------------------------------

def wrong(i: int) -> dict:
    return {"X-Admin-Token": f"wrong-guess-{i}-{'x' * 30}"}


def test_six_wrong_tokens_on_social_admin_lock_out_every_admin_route(make_cloud):
    client, _ = make_cloud()
    ip = xff("192.0.2.80")
    for i in range(5):
        assert client.get("/v1/social/admin/reports", headers={**wrong(i), **ip}).status_code == 401
    # The 6th wrong token is refused before the handler; then the right token too, on social's admin routes and /admin.
    assert_rate_limited(client.get("/v1/social/admin/reports", headers={**wrong(5), **ip}), "admin_lockout")
    assert_rate_limited(client.get("/v1/social/admin/reports", headers={**ADMIN, **ip}), "admin_lockout")
    assert_rate_limited(client.post("/v1/social/admin/hide/u_abcdefghij", headers={**ADMIN, **ip}), "admin_lockout")
    assert_rate_limited(client.get("/admin/usage", headers={**ADMIN, **ip}), "admin_lockout")
    # Another network is not locked out.
    assert client.get("/v1/social/admin/reports", headers={**ADMIN, **xff("192.0.2.81")}).status_code == 200


def test_wrong_tokens_on_admin_lock_out_social_admin(make_cloud):
    client, _ = make_cloud()
    ip = xff("192.0.2.82")
    for i in range(5):
        assert client.get("/admin/usage", headers={**wrong(i), **ip}).status_code == 401
    assert_rate_limited(client.get("/v1/social/admin/reports", headers={**ADMIN, **ip}), "admin_lockout")


def test_social_admin_lockout_holds_with_rate_limits_off(make_cloud):
    client, _ = make_cloud(RATE_LIMIT_ENABLED="0")
    ip = xff("192.0.2.83")
    for i in range(5):
        client.post("/v1/social/admin/hide/u_abcdefghij", headers={**wrong(i), **ip})
    assert_rate_limited(client.get("/v1/social/admin/reports", headers={**ADMIN, **ip}), "admin_lockout")


def test_social_admin_shares_the_20_an_hour_admin_limit(make_cloud):
    client, _ = make_cloud()
    ip = xff("192.0.2.84")
    for _ in range(10):
        assert client.get("/admin/usage", headers={**ADMIN, **ip}).status_code == 200
    for _ in range(10):
        assert client.get("/v1/social/admin/reports", headers={**ADMIN, **ip}).status_code == 200
    assert_rate_limited(client.get("/v1/social/admin/reports", headers={**ADMIN, **ip}), "admin")
    assert_rate_limited(client.get("/admin/usage", headers={**ADMIN, **ip}), "admin")
    # Learners' social routes keep their own, wider bucket.
    assert client.get("/v1/social/me", headers={**H(), **ip}).status_code == 200


def test_social_admin_is_off_with_a_weak_admin_token_and_takes_small_bodies(make_cloud):
    client, _ = make_cloud()
    big = client.post("/v1/social/admin/hide/u_abcdefghij", headers=ADMIN, content=b"x" * (5 * 1024))
    assert big.status_code == 413
    client, _ = make_cloud(ADMIN_TOKEN="admin")
    r = client.get("/v1/social/admin/reports", headers={"X-Admin-Token": "admin"})
    assert r.status_code == 503 and r.json()["error"]["type"] == "admin_disabled"


def test_every_admin_route_is_behind_the_admin_guard(make_cloud):
    """A route with an `admin` path segment that _is_admin misses would skip the lockout and the admin limit."""
    _, app_mod = make_cloud()
    routes = [getattr(r, "path", "") for r in app_mod.app.routes]  # the app's own routes
    routes += [app_mod.SOCIAL_PREFIX + r.path for r in app_mod.social_router.routes]  # its one included router
    paths = [p for p in routes if "admin" in p.split("/")]
    assert "/admin/usage" in paths and "/v1/social/admin/reports" in paths
    assert [p for p in paths if not app_mod._is_admin(p)] == []
    assert not app_mod._is_admin("/v1/social/administrator") and not app_mod._is_admin("/v1/social/me")


def test_admin_suspends_through_the_proxy(make_cloud):
    client, _ = make_cloud()
    me_id = client.get("/v1/social/me", headers=H()).json()["id"]
    assert client.post(f"/v1/social/admin/suspend/{me_id}", headers=ADMIN).json() == {"ok": True, "suspended": True}
    code = client.get("/v1/social/me", headers=H(OTHER)).json()["code"]
    client.post("/v1/social/friends", json={"code": code}, headers=H())
    client.post(f"/v1/social/friends/{me_id}/accept", headers=H(OTHER))
    other_id = client.get("/v1/social/me", headers=H(OTHER)).json()["id"]
    r = client.post(f"/v1/social/chats/{other_id}", json={"text": "hi"}, headers=H())
    assert r.status_code == 403 and r.json()["error"] == "suspended"
    assert client.delete(f"/v1/social/admin/suspend/{me_id}", headers=ADMIN).json()["suspended"] is False


def test_an_account_banned_by_the_proxy_cannot_use_social(make_cloud):
    client, _ = make_cloud()
    assert client.get("/v1/social/me", headers=H()).status_code == 200
    for body in ({"user_id": USER}, {"email": EMAIL}):  # by user id, and by identity for a user never linked
        assert client.post("/admin/identities/ban", headers=ADMIN, json=body).json()["banned"] is True
        for method, path in (("GET", "/v1/social/me"), ("GET", "/v1/social/friends"), ("GET", "/v1/social/chats")):
            r = client.request(method, path, headers=H())
            assert r.status_code == 403 and r.json()["error"] == "account_banned", (body, path)
        assert client.get("/v1/social/me", headers=H(OTHER, email="someone.else@example.com")).status_code == 200
        assert client.post("/admin/identities/unban", headers=ADMIN, json=body).json()["banned"] is False
        assert client.get("/v1/social/me", headers=H()).status_code == 200

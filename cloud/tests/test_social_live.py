"""/v1/social mounted in the real proxy: a real (test-signed) Supabase token through app.py's verifier, the social
per-IP bucket, and /v1/account/delete removing the user's social rows. Offline: JWKS injected, nothing reaches Supabase.

    cd cloud && python -m pytest tests -q
"""

from __future__ import annotations

import pytest

pytest.importorskip("jwt")
from test_session import OTHER, USER, access_token, install, make_cloud  # noqa: E402,F401  (the fixture and helpers)


def H(sub: str = USER) -> dict:
    return {"Authorization": f"Bearer {access_token(sub)}"}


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

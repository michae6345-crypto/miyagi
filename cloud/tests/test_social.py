"""/v1/social (social.py): friends by code, chat, blocks, reports, activity and the weekly boards. Offline: a fake
verifier stands in for Supabase, a fake clock for time.

    cd cloud && python -m pytest tests -q
"""

from __future__ import annotations

import ast
import asyncio
import importlib
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

CLOUD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CLOUD))
import social  # noqa: E402

# Wednesday 2 Dec 2026, noon UTC: the week runs Mon 30 Nov to Sun 6 Dec.
NOW = datetime(2026, 12, 2, 12, tzinfo=timezone.utc).timestamp()
ADMIN = "admin-token-for-tests"


class Clock:
    def __init__(self) -> None:
        self.t = NOW

    def __call__(self) -> float:
        return self.t


class FakeVerifier:
    """token "tok-<sub>" → claims; "down" → Unavailable; anything else → BadToken."""

    names = {"sam": "Sam Rivera", "maya": "Maya Okafor", "leo": "Leo Park", "ana": "Ana", "kid": "Jo Teen", "eve": "Eve Mallory"}

    def verify(self, token: str) -> dict:
        if token == "down":
            raise social.Unavailable()
        if not token.startswith("tok-"):
            raise social.BadToken()
        sub = token[4:]
        return {"sub": f"sub-{sub}", "user_metadata": {"full_name": self.names.get(sub, "")}}


@pytest.fixture
def env(tmp_path):
    clock = Clock()
    router, store = social.make_router(str(tmp_path / "s.db"), FakeVerifier(), lambda r: r.headers.get("x-admin-token") == ADMIN, clock=clock)
    app = FastAPI()
    app.include_router(router, prefix="/v1/social")
    with TestClient(app) as c:
        yield c, clock, store


def H(who: str) -> dict:
    return {"Authorization": f"Bearer tok-{who}"}


def befriend(c, x: str, y: str) -> str:
    """x enters y's code, y accepts. → y's public id."""
    code = c.get("/v1/social/me", headers=H(y)).json()["code"]
    r = c.post("/v1/social/friends", json={"code": code}, headers=H(x))
    assert r.status_code == 200 and r.json()["state"] == "requested", r.text
    xid = c.get("/v1/social/me", headers=H(x)).json()["id"]
    assert c.post(f"/v1/social/friends/{xid}/accept", headers=H(y)).json() == {"state": "friends"}
    return r.json()["friend"]["id"]


# ---- auth -----------------------------------------------------------------------------------------------------------

def test_auth(env):
    c, _, _ = env
    assert c.get("/v1/social/me").status_code == 401
    assert c.get("/v1/social/me", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert c.get("/v1/social/me", headers={"Authorization": "Bearer down"}).status_code == 503


def test_no_verifier_answers_503(tmp_path):
    router, _ = social.make_router(str(tmp_path / "s.db"), None, lambda r: False)
    app = FastAPI()
    app.include_router(router, prefix="/v1/social")
    with TestClient(app) as c:
        r = c.get("/v1/social/me", headers=H("sam"))
        assert r.status_code == 503 and r.json()["error"] == "social_unavailable"


def test_app_mounts_social(tmp_path, monkeypatch):
    monkeypatch.setenv("ADMIN_TOKEN", ADMIN)
    monkeypatch.setenv("DB_PATH", str(tmp_path / "miyagi.db"))
    monkeypatch.syspath_prepend(str(CLOUD))
    sys.modules.pop("app", None)
    app = importlib.import_module("app")
    with TestClient(app.app) as c:
        # This branch has no supabase_auth.py: social is mounted and says it is unavailable, never a 404 or a 500.
        r = c.get("/v1/social/me", headers=H("sam"))
        assert r.status_code == (503 if social.supabase_adapter() is None else 401)
        assert c.get("/healthz").status_code == 200


# ---- profile ----------------------------------------------------------------------------------------------------------

def test_profile_defaults_and_names(env):
    c, clock, _ = env
    me = c.get("/v1/social/me", headers=H("sam")).json()
    assert me["name"] == "Sam" and me["band"] == ""  # no band yet: counted as under 18, first name only
    me = c.patch("/v1/social/me", json={"band": "18+"}, headers=H("sam")).json()
    assert me["name"] == "Sam R." and me["initial"] == "S" and me["global"] is False
    assert me["id"].startswith("u_") and "sub-" not in str(me) and len(me["code"]) == 8
    assert c.get("/v1/social/me", headers=H("ana")).json()["name"] == "Ana"
    assert c.patch("/v1/social/me", json={"name": "x" * 25}, headers=H("sam")).status_code == 400
    assert c.patch("/v1/social/me", json={"name": "<b>hi</b>"}, headers=H("sam")).status_code == 400
    assert c.patch("/v1/social/me", json={"name": "  Sammy   R. "}, headers=H("sam")).json()["name"] == "Sammy R."
    assert c.patch("/v1/social/me", json={"name": "Sam"}, headers=H("sam")).status_code == 429
    clock.t += 86401
    assert c.patch("/v1/social/me", json={"name": "Sam"}, headers=H("sam")).json()["name"] == "Sam"


def test_teen_never_global(env):
    c, _, _ = env
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("sam"))
    assert c.get("/v1/social/me", headers=H("sam")).json()["global"] is True
    r = c.patch("/v1/social/me", json={"band": "13-17"}, headers=H("sam"))
    assert r.json()["global"] is False  # a teen band switches it off
    r = c.patch("/v1/social/me", json={"global": True}, headers=H("sam"))
    assert r.status_code == 403 and r.json()["error"] == "teen_global"
    assert c.patch("/v1/social/me", json={"band": "kid"}, headers=H("sam")).status_code == 400


def test_code_rotation(env):
    c, _, _ = env
    old = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    new = c.post("/v1/social/me/code", headers=H("maya")).json()["code"]
    assert new != old
    assert c.post("/v1/social/friends", json={"code": old}, headers=H("sam")).status_code == 404
    assert c.post("/v1/social/friends", json={"code": f"https://miyagi.study/f/{new[:4]}-{new[4:]}"}, headers=H("sam")).json()["state"] == "requested"


# ---- friends ----------------------------------------------------------------------------------------------------------

def test_request_accept_and_lists(env):
    c, _, _ = env
    maya_code = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    assert c.post("/v1/social/friends", json={"code": c.get("/v1/social/me", headers=H("sam")).json()["code"]}, headers=H("sam")).status_code == 409
    r = c.post("/v1/social/friends", json={"code": maya_code.lower()}, headers=H("sam"))
    assert r.json()["state"] == "requested"
    sam_view = c.get("/v1/social/friends", headers=H("sam")).json()
    maya_view = c.get("/v1/social/friends", headers=H("maya")).json()
    assert [x["name"] for x in sam_view["outgoing"]] == ["Maya"] and not sam_view["friends"]  # no band: first names
    assert [x["name"] for x in maya_view["incoming"]] == ["Sam"]
    sam_id = maya_view["incoming"][0]["id"]
    # The sender can't accept their own request.
    assert c.post(f"/v1/social/friends/{r.json()['friend']['id']}/accept", headers=H("sam")).status_code == 404
    assert c.post(f"/v1/social/friends/{sam_id}/accept", headers=H("maya")).json()["state"] == "friends"
    assert [x["name"] for x in c.get("/v1/social/friends", headers=H("sam")).json()["friends"]] == ["Maya"]


def test_entering_their_code_accepts_their_request(env):
    c, _, _ = env
    sam_code = c.get("/v1/social/me", headers=H("sam")).json()["code"]
    maya_code = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    c.post("/v1/social/friends", json={"code": maya_code}, headers=H("sam"))
    assert c.post("/v1/social/friends", json={"code": sam_code}, headers=H("maya")).json()["state"] == "friends"


def test_decline_is_silent(env):
    c, _, _ = env
    maya_code = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    c.post("/v1/social/friends", json={"code": maya_code}, headers=H("sam"))
    sam_id = c.get("/v1/social/me", headers=H("sam")).json()["id"]
    assert c.delete(f"/v1/social/friends/{sam_id}", headers=H("maya")).json() == {"ok": True}
    # Declined: gone for both; asking again starts a fresh request, no "declined" ever shows.
    assert c.get("/v1/social/friends", headers=H("sam")).json()["outgoing"] == []
    assert c.post("/v1/social/friends", json={"code": maya_code}, headers=H("sam")).json()["state"] == "requested"


def test_wrong_codes_lock_out(env):
    c, clock, _ = env
    for _ in range(social.WRONG_CODES_PER_HOUR):
        assert c.post("/v1/social/friends", json={"code": "ZZZZZZZZ"}, headers=H("eve")).status_code == 404
    real = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    assert c.post("/v1/social/friends", json={"code": real}, headers=H("eve")).status_code == 429
    clock.t += 3601
    assert c.post("/v1/social/friends", json={"code": real}, headers=H("eve")).status_code == 200


# ---- blocks -----------------------------------------------------------------------------------------------------------

def test_block_hides_both_ways(env):
    c, _, _ = env
    maya = befriend(c, "sam", "maya")
    c.post(f"/v1/social/chats/{maya}", json={"text": "hi"}, headers=H("sam"))
    sam = c.get("/v1/social/me", headers=H("sam")).json()["id"]
    assert c.post(f"/v1/social/blocks/{sam}", headers=H("maya")).json() == {"ok": True}
    assert c.get("/v1/social/friends", headers=H("sam")).json()["friends"] == []
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "hello?"}, headers=H("sam")).status_code == 403
    # A blocked code answers exactly like a wrong one.
    code = c.get("/v1/social/me", headers=H("maya")).json()["code"]
    r = c.post("/v1/social/friends", json={"code": code}, headers=H("sam"))
    assert r.status_code == 404 and r.json()["error"] == "no_code"
    assert [x["id"] for x in c.get("/v1/social/blocks", headers=H("maya")).json()["blocked"]] == [sam]
    c.delete(f"/v1/social/blocks/{sam}", headers=H("maya"))
    assert c.post("/v1/social/friends", json={"code": code}, headers=H("sam")).json()["state"] == "requested"


# ---- chat ---------------------------------------------------------------------------------------------------------------

def test_chat_roundtrip_unread_and_retry(env):
    c, _, _ = env
    maya = befriend(c, "sam", "maya")
    sam = c.get("/v1/social/me", headers=H("sam")).json()["id"]
    m1 = c.post(f"/v1/social/chats/{maya}", json={"text": "  did you pass Train it?\r\n ", "client_id": "a1"}, headers=H("sam")).json()
    assert m1["text"] == "did you pass Train it?" and m1["from"] == "me"
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "did you pass Train it?", "client_id": "a1"}, headers=H("sam")).json()["id"] == m1["id"]
    c.post(f"/v1/social/chats/{sam}", json={"text": "yes, second try"}, headers=H("maya"))
    hist = c.get(f"/v1/social/chats/{maya}", headers=H("sam")).json()["messages"]
    assert [(m["from"], m["text"]) for m in hist] == [("me", "did you pass Train it?"), ("them", "yes, second try")]
    assert c.get(f"/v1/social/chats/{maya}?after={m1['id']}", headers=H("sam")).json()["messages"][0]["text"] == "yes, second try"
    chats = c.get("/v1/social/chats", headers=H("sam")).json()["chats"]
    assert chats[0]["id"] == maya and chats[0]["unread"] == 1
    c.post(f"/v1/social/chats/{maya}/read", json={"upto": hist[-1]["id"]}, headers=H("sam"))
    assert c.get("/v1/social/chats", headers=H("sam")).json()["chats"][0]["unread"] == 0


def test_chat_rules(env):
    c, clock, store = env
    maya = befriend(c, "sam", "maya")
    leo = c.get("/v1/social/me", headers=H("leo")).json()["id"]
    assert c.post(f"/v1/social/chats/{leo}", json={"text": "hey"}, headers=H("sam")).status_code == 403
    assert c.get(f"/v1/social/chats/{leo}", headers=H("sam")).status_code == 403
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "   "}, headers=H("sam")).status_code == 400
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "x" * 1001}, headers=H("sam")).status_code == 400
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "a\u0000b‮c"}, headers=H("sam")).json()["text"] == "abc"
    for i in range(social.MESSAGES_PER_MINUTE - 1):
        assert c.post(f"/v1/social/chats/{maya}", json={"text": f"m{i}"}, headers=H("sam")).status_code == 200
    assert c.post(f"/v1/social/chats/{maya}", json={"text": "one more"}, headers=H("sam")).status_code == 429
    # 90 days on, the old messages are purged.
    clock.t += social.KEEP_MESSAGES_S + 7200
    c.get("/v1/social/chats", headers=H("sam"))
    assert c.get(f"/v1/social/chats/{maya}", headers=H("sam")).json()["messages"] == []


# ---- reports ------------------------------------------------------------------------------------------------------------

def test_report_keeps_context_for_admin(env):
    c, _, _ = env
    sam = befriend(c, "eve", "sam")
    eve = c.get("/v1/social/me", headers=H("eve")).json()["id"]
    bad = c.post(f"/v1/social/chats/{sam}", json={"text": "rude thing"}, headers=H("eve")).json()
    assert c.post("/v1/social/reports", json={"id": eve, "reason": "nope"}, headers=H("sam")).status_code == 400
    assert c.post("/v1/social/reports", json={"id": eve, "reason": "harassment", "message_id": bad["id"]}, headers=H("sam")).json() == {"ok": True}
    assert c.get("/v1/social/admin/reports").status_code == 401
    reps = c.get("/v1/social/admin/reports", headers={"X-Admin-Token": ADMIN}).json()["reports"]
    assert reps[0]["target"] == eve and reps[0]["reason"] == "harassment"
    assert reps[0]["context"] == [{"id": bad["id"], "by": "reported", "text": "rude thing", "at": NOW, "flagged": True}]
    assert reps[0]["target_suspended"] is False


# ---- activity and boards --------------------------------------------------------------------------------------------------

def post_days(c, who, days):
    assert c.post("/v1/social/activity", json={"days": [{"day": d, "reps": n} for d, n in days]}, headers=H(who)).json() == {"ok": True}


def test_activity_caps_and_window(env):
    c, _, store = env
    post_days(c, "sam", [("2026-12-01", 5), ("2026-12-01", 3), ("2026-12-02", 500), ("2025-01-01", 9), ("2026-12-09", 9)])
    me = c.get("/v1/social/me", headers=H("sam")).json()
    board = c.get("/v1/social/leaderboard", headers=H("sam")).json()
    assert board["you"]["reps"] == 5 + social.DAILY_REPS_CAP and board["you"]["rank"] == 1
    assert board["week"] == {"start": "2026-11-30", "end": "2026-12-06"}
    assert board["entries"][0]["id"] == me["id"]


def test_friends_board(env):
    c, _, _ = env
    befriend(c, "sam", "maya")
    befriend(c, "sam", "leo")
    befriend(c, "sam", "ana")
    befriend(c, "maya", "eve")  # not Sam's friend: never on his board
    post_days(c, "sam", [("2026-12-01", 8)])
    post_days(c, "maya", [("2026-11-30", 6), ("2026-12-02", 6)])
    post_days(c, "leo", [("2026-12-02", 8)])
    post_days(c, "eve", [("2026-12-02", 40)])
    post_days(c, "ana", [("2026-11-25", 30)])  # last week only
    b = c.get("/v1/social/leaderboard?board=friends", headers=H("sam")).json()
    assert [(e["name"], e["rank"], e["reps"], e["you"]) for e in b["entries"]] == [  # no bands: first names
        ("Maya", 1, 12, False), ("Leo", 2, 8, False), ("Sam", 2, 8, True), ("Ana", None, 0, False)]
    assert b["you"] == {"rank": 2, "reps": 8, "of": 3}
    last = c.get("/v1/social/leaderboard?board=friends&week=last", headers=H("sam")).json()
    assert last["entries"][0]["name"] == "Ana" and last["week"]["start"] == "2026-11-23"
    assert c.get("/v1/social/leaderboard?board=nope", headers=H("sam")).status_code == 400


def test_global_board_is_opt_in_and_adult_only(env):
    c, _, _ = env
    for who, n in [("sam", 10), ("maya", 20), ("leo", 5), ("kid", 50)]:
        post_days(c, who, [("2026-12-01", n)])
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("maya"))
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("leo"))
    c.patch("/v1/social/me", json={"band": "13-17"}, headers=H("kid"))
    b = c.get("/v1/social/leaderboard?board=global", headers=H("sam")).json()
    assert [e["name"] for e in b["entries"]] == ["Maya O.", "Leo P."] and b["you"] is None  # Sam hasn't joined
    assert c.get("/v1/social/leaderboard?board=global", headers=H("kid")).json()["you"] is None
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("sam"))
    b = c.get("/v1/social/leaderboard?board=global", headers=H("sam")).json()
    assert [e["name"] for e in b["entries"]] == ["Maya O.", "Sam R.", "Leo P."] and b["you"] == {"rank": 2, "reps": 10, "of": 3}
    maya = c.get("/v1/social/me", headers=H("maya")).json()["id"]
    c.post(f"/v1/social/admin/hide/{maya}", headers={"X-Admin-Token": ADMIN})
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=global", headers=H("sam")).json()["entries"]] == ["Sam R.", "Leo P."]


def test_global_top_and_you(env):
    c, _, store = env
    for i in range(60):
        who = f"g{i:02d}"
        c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H(who))
        post_days(c, who, [("2026-12-01", 60 - i)])
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("sam"))
    post_days(c, "sam", [("2026-12-01", 2)])  # ties with g58 at rank 59
    b = c.get("/v1/social/leaderboard?board=global", headers=H("sam")).json()
    assert len(b["entries"]) == social.GLOBAL_TOP + 1 and b["entries"][-1]["you"] is True
    assert b["you"]["rank"] == 59 and b["you"]["of"] == 61 and "top_pct" not in b["you"]  # 59 of 61: no kind %, so none


def test_pure_helpers():
    assert social.rank([("a", 5), ("b", 5), ("c", 3), ("d", 0)]) == [("a", 5, 1), ("b", 5, 1), ("c", 3, 3), ("d", 0, None)]
    assert social.top_pct(120, 1000) == 20 and social.top_pct(600, 1000) is None and social.top_pct(5, 1000) == 1
    assert social.clean_code("miyagi://friend/k7qm-4zxp") == "K7QM4ZXP"
    assert social.default_name({"user_metadata": {"full_name": "Jo Teen"}}, teen=True) == "Jo"
    assert social.default_name({}) == "Learner"
    assert social.week_bounds(NOW) == ("2026-11-30", "2026-12-06")


def test_delete_account(env):
    c, _, store = env
    maya = befriend(c, "sam", "maya")
    c.post(f"/v1/social/chats/{maya}", json={"text": "hi"}, headers=H("sam"))
    store.delete_account("sub-sam")
    assert c.get("/v1/social/friends", headers=H("maya")).json()["friends"] == []
    for t in ("social_messages", "social_edges"):
        assert store.q(f"SELECT COUNT(*) AS n FROM {t}")[0]["n"] == 0


# ---- bon and teen names ---------------------------------------------------------------------------------------------

def test_bon_travels_with_the_person(env):
    c, _, _ = env
    maya = befriend(c, "sam", "maya")
    assert c.get("/v1/social/me", headers=H("maya")).json()["bon"] == {"skin": "sand", "level": 1}
    r = c.patch("/v1/social/me", json={"bon": {"skin": "lilac", "level": 5}}, headers=H("maya"))
    assert r.json()["bon"] == {"skin": "lilac", "level": 5}
    assert c.get("/v1/social/friends", headers=H("sam")).json()["friends"][0]["bon"] == {"skin": "lilac", "level": 5}
    post_days(c, "maya", [("2026-12-01", 3)])
    board = c.get("/v1/social/leaderboard", headers=H("sam")).json()
    assert next(e for e in board["entries"] if e["id"] == maya)["bon"]["skin"] == "lilac"
    assert c.patch("/v1/social/me", json={"bon": {"skin": "neon", "level": 2}}, headers=H("maya")).status_code == 400
    assert c.patch("/v1/social/me", json={"bon": {"skin": "sky", "level": 9}}, headers=H("maya")).status_code == 422


def test_teen_shows_first_name_only(env):
    c, _, _ = env
    befriend(c, "sam", "kid")
    c.patch("/v1/social/me", json={"band": "13-17"}, headers=H("kid"))
    assert c.get("/v1/social/friends", headers=H("sam")).json()["friends"][0]["name"] == "Jo"
    c.patch("/v1/social/me", json={"name": "Jo Teenager"}, headers=H("kid"))
    assert c.get("/v1/social/friends", headers=H("sam")).json()["friends"][0]["name"] == "Jo"
    assert c.get("/v1/social/me", headers=H("kid")).json()["name"] == "Jo"


# ---- privacy -------------------------------------------------------------------------------------------------------------

def test_export_has_your_data_and_nobody_elses_secrets(env):
    c, _, _ = env
    maya = befriend(c, "sam", "maya")
    c.post(f"/v1/social/chats/{maya}", json={"text": "hi"}, headers=H("sam"))
    post_days(c, "sam", [("2026-12-01", 4)])
    out = c.get("/v1/social/export", headers=H("sam")).json()
    assert out["profile"]["name"] == "Sam" and out["friends"][0]["id"] == maya
    assert out["chats"][maya][0]["text"] == "hi" and out["activity"] == [{"day": "2026-12-01", "reps": 4}]
    assert "sub-" not in str(out)  # no account id, ours or theirs
    assert out["kept"] == {"messages_days": 90, "reports_days": 365}


def test_logs_never_carry_who_talks_to_whom():
    assert social.redact_path("/v1/social/chats/u_abcdefgh23/read") == "/v1/social/chats/u_*/read"
    assert social.redact_path("/v1/social/friends") == "/v1/social/friends"


def test_reports_expire_after_a_year(env):
    c, clock, store = env
    befriend(c, "eve", "sam")
    eve = c.get("/v1/social/me", headers=H("eve")).json()["id"]
    c.post("/v1/social/reports", json={"id": eve, "reason": "spam"}, headers=H("sam"))
    clock.t += social.KEEP_REPORTS_S + 7200
    c.get("/v1/social/chats", headers=H("sam"))
    assert store.q("SELECT COUNT(*) AS n FROM social_reports")[0]["n"] == 0


# ---- leagues ---------------------------------------------------------------------------------------------------------------

def join(c, who, n=0):
    c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H(who))
    if n:
        post_days(c, who, [("2026-12-01", n)])


def test_league_groups_of_thirty(env):
    c, _, _ = env
    for i in range(35):
        join(c, f"p{i:02d}", 35 - i)
    b = c.get("/v1/social/leaderboard?board=league", headers=H("p00")).json()
    assert b["league"] == {"tier": 0, "name": "Seed", "next": "Sprout"} and b["promote"] == 7
    assert len(b["entries"]) == 30 and b["you"] == {"rank": 1, "reps": 35, "of": 30}
    late = c.get("/v1/social/leaderboard?board=league", headers=H("p34")).json()  # the 31st to join opens a new group
    assert late["you"] == {"rank": 5, "reps": 1, "of": 5}


def test_top_seven_move_up_and_nobody_moves_down(env):
    c, clock, _ = env
    for i in range(10):
        join(c, f"q{i}", 10 - i if i < 9 else 0)  # q0 has most; q9 has none
    clock.t += 7 * 86400  # next Monday's week
    up = c.get("/v1/social/leaderboard?board=league", headers=H("q0")).json()
    assert up["league"]["name"] == "Sprout" and up["last"] == {"league": "Seed", "rank": 1, "moved_up": True}
    stay = c.get("/v1/social/leaderboard?board=league", headers=H("q8")).json()
    assert stay["league"]["name"] == "Seed" and stay["last"]["moved_up"] is False
    none = c.get("/v1/social/leaderboard?board=league", headers=H("q9")).json()
    assert none["league"]["name"] == "Seed" and none["last"]["rank"] is None
    clock.t += 7 * 86400  # a quiet week in Sprout: q0 stays in Sprout, never back to Seed
    assert c.get("/v1/social/leaderboard?board=league", headers=H("q0")).json()["league"]["name"] == "Sprout"


def test_league_is_opt_in_and_never_for_teens(env):
    c, _, _ = env
    out = c.get("/v1/social/leaderboard?board=league", headers=H("sam")).json()
    assert out["entries"] == [] and out["league"] is None and out["leagues"][0] == "Seed"
    join(c, "maya", 3)
    join(c, "kid", 9)
    c.get("/v1/social/leaderboard?board=league", headers=H("kid"))
    c.patch("/v1/social/me", json={"band": "13-17"}, headers=H("kid"))
    b = c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()
    assert [e["name"] for e in b["entries"]] == ["Maya O."]
    c.patch("/v1/social/me", json={"global": False}, headers=H("maya"))
    assert c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()["entries"] == []


# ---- off the event loop (every AI request in the proxy shares it) ------------------------------------------------------

def test_a_hanging_token_check_does_not_stall_the_event_loop(tmp_path):
    """A JWKS fetch can take up to 5 s. While one learner's token check hangs, the loop keeps serving other requests."""
    entered, release, finished = threading.Event(), threading.Event(), threading.Event()

    class HangingVerifier(FakeVerifier):
        def verify(self, token: str) -> dict:
            entered.set()
            release.wait(3)  # bounded: on the loop this would block every request for 3 s, then the check below fails
            finished.set()
            return super().verify(token)

    router, _ = social.make_router(str(tmp_path / "s.db"), HangingVerifier(), lambda r: False, clock=Clock())
    app = FastAPI()
    app.include_router(router, prefix="/v1/social")

    @app.get("/ping")
    async def ping():
        return {"token_check_finished": finished.is_set()}

    async def main():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
            slow = asyncio.create_task(c.get("/v1/social/me", headers=H("sam")))
            assert await asyncio.to_thread(entered.wait, 3)
            assert (await c.get("/ping")).json() == {"token_check_finished": False}  # served while the check hangs
            release.set()
            assert (await slow).status_code == 200

    asyncio.run(main())


def test_sqlite_and_token_checks_never_run_on_the_event_loop(tmp_path):
    threads: set[int] = set()

    class RecordingVerifier(FakeVerifier):
        def verify(self, token: str) -> dict:
            threads.add(threading.get_ident())
            return super().verify(token)

    router, store = social.make_router(str(tmp_path / "s.db"), RecordingVerifier(), lambda r: r.headers.get("x-admin-token") == ADMIN,
                                       clock=Clock())
    q = store.q

    def recording_q(sql: str, args: tuple = ()):
        threads.add(threading.get_ident())
        return q(sql, args)

    store.q = recording_q  # every query the router runs goes through st.q
    app = FastAPI()
    app.include_router(router, prefix="/v1/social")
    loop_thread: list[int] = []

    @app.get("/loop")
    async def loop():
        loop_thread.append(threading.get_ident())
        return {}

    with TestClient(app) as c:
        maya = befriend(c, "sam", "maya")
        c.post(f"/v1/social/chats/{maya}", json={"text": "hi"}, headers=H("sam"))
        sam = c.get("/v1/social/me", headers=H("sam")).json()["id"]
        c.post("/v1/social/reports", json={"id": sam, "reason": "spam"}, headers=H("maya"))
        post_days(c, "sam", [("2026-12-01", 3)])
        for board in ("friends", "global", "league"):
            assert c.get(f"/v1/social/leaderboard?board={board}", headers=H("sam")).status_code == 200
        for path in ("/v1/social/chats", f"/v1/social/chats/{maya}", "/v1/social/friends", "/v1/social/blocks", "/v1/social/export"):
            assert c.get(path, headers=H("sam")).status_code == 200
        assert c.get("/v1/social/admin/reports", headers={"X-Admin-Token": ADMIN}).status_code == 200
        assert c.post(f"/v1/social/admin/hide/{sam}", headers={"X-Admin-Token": ADMIN}).status_code == 200
        c.get("/loop")
    assert threads and loop_thread and loop_thread[0] not in threads


def _own_calls(fn: ast.AST):
    """The calls a function's body makes itself: not its decorators, not inside the functions and lambdas it defines."""
    todo = list(fn.body)
    while todo:
        node = todo.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            continue
        if isinstance(node, ast.Call):
            yield node
        todo.extend(ast.iter_child_nodes(node))


def test_route_handlers_hand_their_blocking_work_to_a_thread():
    """Static: a route handler's own body calls only signed_in / db (which run the work in a thread), admin_ok (in
    memory) and err. A token check, a query or a store method called straight from a handler fails here."""
    tree = ast.parse((CLOUD / "social.py").read_text())
    make = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "make_router")
    handlers = [n for n in ast.walk(make) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                and any(isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute) and getattr(d.func.value, "id", "") == "r"
                        for d in n.decorator_list)]
    assert len(handlers) >= 20
    for h in handlers:
        assert isinstance(h, ast.AsyncFunctionDef), f"{h.name}: a sync handler would run in the default thread pool"
        called = {getattr(c.func, "id", None) or ast.unparse(c.func) for c in _own_calls(h)}
        assert called <= {"signed_in", "db", "admin_ok", "err"}, (h.name, called)


# ---- moderation: suspend ------------------------------------------------------------------------------------------------

AH = {"X-Admin-Token": ADMIN}


def test_suspended_learner_cannot_send_chat(env):
    c, _, _ = env
    sam = befriend(c, "eve", "sam")
    eve = c.get("/v1/social/me", headers=H("eve")).json()["id"]
    assert c.post(f"/v1/social/admin/suspend/{eve}").status_code == 401
    assert c.post("/v1/social/admin/suspend/u_nobody2345", headers=AH).status_code == 404
    assert c.post(f"/v1/social/admin/suspend/{eve}", headers=AH).json() == {"ok": True, "suspended": True}
    for body in ({"text": "still here"}, {"text": "retry", "client_id": "c1"}):
        r = c.post(f"/v1/social/chats/{sam}", json=body, headers=H("eve"))
        assert r.status_code == 403 and r.json()["error"] == "suspended"
    assert c.get(f"/v1/social/chats/{sam}", headers=H("eve")).json()["messages"] == []
    # The people they talked to can still write to them, and block or report them.
    assert c.post(f"/v1/social/chats/{eve}", json={"text": "bye"}, headers=H("sam")).status_code == 200
    c.post("/v1/social/reports", json={"id": eve, "reason": "spam"}, headers=H("sam"))
    assert c.get("/v1/social/admin/reports", headers=AH).json()["reports"][0]["target_suspended"] is True
    # Lifted: they can send again.
    assert c.delete(f"/v1/social/admin/suspend/{eve}", headers=AH).json() == {"ok": True, "suspended": False}
    assert c.post(f"/v1/social/chats/{sam}", json={"text": "sorry"}, headers=H("eve")).status_code == 200


def test_suspended_learner_leaves_and_cannot_join_the_leagues(env):
    c, _, _ = env
    join(c, "maya", 5)
    join(c, "eve", 9)
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()["entries"]] == ["Eve M.", "Maya O."]
    eve = c.get("/v1/social/me", headers=H("eve")).json()["id"]
    c.post(f"/v1/social/admin/suspend/{eve}", headers=AH)
    # Off the boards at once: the league group, the global board.
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()["entries"]] == ["Maya O."]
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=global", headers=H("maya")).json()["entries"]] == ["Maya O."]
    # Joining is refused server-side, whatever the app sends; steps don't seat them either.
    r = c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("eve"))
    assert r.status_code == 403 and r.json()["error"] == "suspended"
    assert c.get("/v1/social/me", headers=H("eve")).json()["global"] is False
    post_days(c, "eve", [("2026-12-02", 20)])
    mine = c.get("/v1/social/leaderboard?board=league", headers=H("eve")).json()
    assert mine["league"] is None and mine["entries"] == []
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()["entries"]] == ["Maya O."]
    # Lifted: they may opt in again.
    c.delete(f"/v1/social/admin/suspend/{eve}", headers=AH)
    assert c.patch("/v1/social/me", json={"global": True}, headers=H("eve")).json()["global"] is True
    assert [e["name"] for e in c.get("/v1/social/leaderboard?board=league", headers=H("maya")).json()["entries"]] == ["Eve M.", "Maya O."]


# The social_profiles table as it shipped on Dec 5 (013f84f9), before the suspended column.
DEC5_PROFILES = """CREATE TABLE social_profiles (
    account TEXT PRIMARY KEY, pid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, band TEXT NOT NULL DEFAULT '',
    global INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, code TEXT NOT NULL UNIQUE,
    created_at REAL NOT NULL, name_at REAL NOT NULL DEFAULT 0, bon_skin TEXT NOT NULL DEFAULT 'sand',
    bon_level INTEGER NOT NULL DEFAULT 1)"""


def test_a_database_from_before_suspend_gets_the_column(tmp_path):
    import sqlite3

    path = str(tmp_path / "old.db")
    old = sqlite3.connect(path)
    old.execute(DEC5_PROFILES)
    old.execute("INSERT INTO social_profiles (account, pid, name, code, created_at) VALUES ('sub-eve', 'u_eveeveeve2', 'Eve', 'EVE23456', 1)")
    old.commit()
    old.close()
    store = social.SocialStore(path)
    assert store.profile("sub-eve")["suspended"] == 0
    assert store.suspend("u_eveeveeve2", True, "2026-11-30") and store.profile("sub-eve")["suspended"] == 1
    social.SocialStore(path)  # a second start finds the column and changes nothing
    assert store.profile("sub-eve")["suspended"] == 1


# ---- age: only an explicit 18+ is an adult ---------------------------------------------------------------------------------

def names(c, who: str, board: str) -> list[str]:
    return [e["name"] for e in c.get(f"/v1/social/leaderboard?board={board}", headers=H(who)).json()["entries"]]


def test_no_band_counts_as_under_18(env):
    """The app sends no band today: the server must not read that as an adult."""
    c, _, _ = env
    me = c.get("/v1/social/me", headers=H("sam")).json()
    assert me["band"] == "" and me["name"] == "Sam" and me["global"] is False  # first name only
    r = c.patch("/v1/social/me", json={"global": True}, headers=H("sam"))
    assert r.status_code == 403 and r.json()["error"] == "teen_global"
    join(c, "maya", 3)
    post_days(c, "sam", [("2026-12-01", 9)])
    out = c.get("/v1/social/leaderboard?board=league", headers=H("sam")).json()
    assert out["league"] is None and out["entries"] == [] and out["you"] is None
    assert names(c, "maya", "global") == ["Maya O."] and names(c, "maya", "league") == ["Maya O."]
    # The 18+ path stays: an explicit band, then the opt-in (one PATCH or two).
    me = c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=H("sam")).json()
    assert me["name"] == "Sam R." and me["global"] is True
    assert names(c, "maya", "global") == ["Sam R.", "Maya O."] and names(c, "maya", "league") == ["Sam R.", "Maya O."]


def test_opted_in_without_a_band_drops_off_every_public_board(env):
    """Learners who opted in while an empty band still counted as adult (live since Dec 5) keep global = 1 in the file:
    the server reads them as under 18 everywhere, with no data migration. An unknown band counts the same."""
    c, _, store = env
    join(c, "maya", 3)
    join(c, "sam", 9)
    assert names(c, "maya", "league") == ["Sam R.", "Maya O."]
    for band in ("", "adult"):
        store.q("UPDATE social_profiles SET band = ? WHERE account = 'sub-sam'", (band,))
        assert names(c, "maya", "global") == ["Maya O."] and names(c, "maya", "league") == ["Maya O."]
        me = c.get("/v1/social/me", headers=H("sam")).json()
        assert me["global"] is False and me["name"] == "Sam"
        mine = c.get("/v1/social/leaderboard?board=league", headers=H("sam")).json()
        assert mine["league"] is None and mine["entries"] == []
        assert c.get("/v1/social/leaderboard?board=global", headers=H("sam")).json()["you"] is None


def test_clearing_the_band_turns_global_off(env):
    c, _, store = env
    join(c, "maya", 1)
    join(c, "sam", 4)
    me = c.patch("/v1/social/me", json={"band": ""}, headers=H("sam")).json()
    assert me["global"] is False and me["name"] == "Sam"
    assert store.profile("sub-sam")["global"] == 0
    assert names(c, "maya", "league") == ["Maya O."]


# ---- the proxy's account ban (app.py passes the same check /v1/link uses) ----------------------------------------------

def test_a_banned_account_is_refused_on_every_learner_route(tmp_path):
    router, store = social.make_router(str(tmp_path / "s.db"), FakeVerifier(), lambda r: False, clock=Clock(),
                                       banned=lambda claims: claims["sub"] == "sub-eve")
    app = FastAPI()
    app.include_router(router, prefix="/v1/social")
    with TestClient(app) as c:
        maya = c.get("/v1/social/me", headers=H("maya")).json()
        pid = maya["id"]
        calls = {  # every learner route, each with a body it would accept
            ("GET", "/me"): None, ("PATCH", "/me"): {"name": "Eve"}, ("POST", "/me/code"): None,
            ("GET", "/friends"): None, ("POST", "/friends"): {"code": maya["code"]},
            ("POST", "/friends/{pid}/accept"): None, ("DELETE", "/friends/{pid}"): None,
            ("POST", "/blocks/{pid}"): None, ("DELETE", "/blocks/{pid}"): None, ("GET", "/blocks"): None,
            ("GET", "/chats"): None, ("GET", "/chats/{pid}"): None, ("POST", "/chats/{pid}"): {"text": "hi"},
            ("POST", "/chats/{pid}/read"): {"upto": 1}, ("POST", "/reports"): {"id": pid, "reason": "spam"},
            ("POST", "/activity"): {"days": [{"day": "2026-12-01", "reps": 3}]}, ("GET", "/leaderboard"): None,
            ("GET", "/export"): None,
        }
        routes = {(m, rt.path) for rt in router.routes for m in rt.methods if not rt.path.startswith("/admin")}
        assert routes == set(calls)  # a new learner route must be added here
        for (method, path), body in calls.items():
            r = c.request(method, "/v1/social" + path.replace("{pid}", pid), json=body, headers=H("eve"))
            assert r.status_code == 403 and r.json()["error"] == "account_banned", (method, path, r.text)
        assert store.profile("sub-eve") is None  # never given a profile, code or public id
        assert c.get("/v1/social/me", headers=H("maya")).status_code == 200  # others are untouched



def test_suspended_learner_cannot_make_new_friends(env):
    c, _, _ = env
    eve = c.get("/v1/social/me", headers=H("eve")).json()
    maya = c.get("/v1/social/me", headers=H("maya")).json()
    sam = c.get("/v1/social/me", headers=H("sam")).json()
    c.post("/v1/social/friends", json={"code": eve["code"]}, headers=H("sam"))  # sam asked eve before the suspension
    c.post(f"/v1/social/admin/suspend/{eve['id']}", headers=AH)
    for code in (maya["code"], sam["code"], "ZZZZZZZZ"):  # a new request, accepting by code, a wrong code: all refused
        r = c.post("/v1/social/friends", json={"code": code}, headers=H("eve"))
        assert r.status_code == 403 and r.json()["error"] == "suspended"
    r = c.post(f"/v1/social/friends/{sam['id']}/accept", headers=H("eve"))
    assert r.status_code == 403 and r.json()["error"] == "suspended"
    assert c.get("/v1/social/friends", headers=H("maya")).json()["incoming"] == []
    assert c.get("/v1/social/friends", headers=H("eve")).json()["friends"] == []
    # Lifted: the request sam sent is still there to accept, and new requests work.
    c.delete(f"/v1/social/admin/suspend/{eve['id']}", headers=AH)
    assert c.post(f"/v1/social/friends/{sam['id']}/accept", headers=H("eve")).json() == {"state": "friends"}
    assert c.post("/v1/social/friends", json={"code": maya["code"]}, headers=H("eve")).json()["state"] == "requested"

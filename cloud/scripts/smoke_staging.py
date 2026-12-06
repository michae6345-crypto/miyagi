"""Free smoke test for a miyagi-cloud deploy that cannot spend: staging (DEPLOY.md, step 3).

    STAGING_ADMIN_TOKEN=... STAGING_JWT_SECRET=... python cloud/scripts/smoke_staging.py \
        [--base-url https://miyagi-cloud-staging.onrender.com] [--expect-commit <sha>] [--supabase-url <url>]

Never against production. It refuses the production host before sending anything, and it stops after /healthz when the
server reports an upstream key (Anthropic or Gemini): there a model call would be forwarded and billed. On a server
without keys, nothing it sends reaches a provider and nothing costs money.

What it checks, one line each (PASS / FAIL / SKIP):
- health: /healthz ok, db_ok, no upstream keys, and `commit` = --expect-commit when given;
- install + no spend: a fresh install token, then a model call answers 503 upstream_not_configured;
- social (needs STAGING_JWT_SECRET, the staging-only HS256 secret): two made-up users signed for this run, no band
  counts as under 18 (403 teen_global), a friend by code, chat send and read, the friends board, then 18+ joins the
  leagues and leaves again;
- admin (needs STAGING_ADMIN_TOKEN): /admin/proxy, /v1/social/admin/reports, suspend and lift (chat and friend requests
  refused while suspended), and an account ban by user id refusing social until it is lifted.

It sends 6 admin requests (the admin limit is 20 an hour per network) and never tests the admin lockout (it would
lock this network out of staging's admin for an hour). Each run leaves two test profiles on staging (random ids, shown
as "Smoke", off every public board). Secrets come from the environment only, never the command line (shell history and
`ps` keep arguments). Exit 0: every check that ran passed; 1: one failed; 2: it refused to run.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
import uuid
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urlsplit

import httpx
import jwt

DEFAULT_BASE_URL = "https://miyagi-cloud-staging.onrender.com"
DEFAULT_SUPABASE_URL = "https://wssdpsdbaqtnfhoyimit.supabase.co"  # supabase_auth.DEFAULT_SUPABASE_URL
PRODUCTION_HOSTS = frozenset({"miyagi-cloud.onrender.com"})
TIMEOUT_S = 90.0  # a free Render instance asleep takes about a minute to answer its first request
MODEL = "claude-haiku-5-5"


class Failed(Exception):
    """A check's expectation did not hold."""


class Refused(Exception):
    """This server must not be smoke-tested (it could spend money, or it is production)."""


def need(ok: bool, what: str) -> None:
    if not ok:
        raise Failed(what)


def production(base_url: str) -> bool:
    return (urlsplit(base_url).hostname or "").lower() in PRODUCTION_HOSTS


@dataclass
class User:
    name: str
    sub: str
    token: str
    id: str = ""
    code: str = ""

    @property
    def h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}


def sign(secret: str, supabase_url: str, sub: str, full_name: str) -> str:
    """A staging access token, shaped like a Supabase Google sign-in (supabase_auth.check_account), HS256."""
    now = int(time.time())
    claims = {"sub": sub, "aud": "authenticated", "iss": f"{supabase_url.rstrip('/')}/auth/v1", "iat": now,
              "exp": now + 900, "role": "authenticated", "is_anonymous": False,
              "app_metadata": {"provider": "google", "providers": ["google"]}, "user_metadata": {"full_name": full_name}}
    return jwt.encode(claims, secret, algorithm="HS256")


class Smoke:
    def __init__(self, client: httpx.Client, *, jwt_secret: str = "", supabase_url: str = DEFAULT_SUPABASE_URL,
                 admin_token: str = "", expect_commit: str = "", out: Callable[[str], None] = print) -> None:
        self.c, self.secret, self.supabase_url = client, jwt_secret, supabase_url
        self.admin = {"X-Admin-Token": admin_token} if admin_token else None
        self.expect_commit, self.out = expect_commit.strip().lower(), out
        self.results: list[tuple[str, str, str]] = []
        self.a: User | None = None
        self.b: User | None = None

    # ---- running -------------------------------------------------------------------------------------------------
    def check(self, name: str, fn: Callable[[], str | None], skip: str = "") -> bool:
        if skip:
            self.results.append((name, "SKIP", skip))
            self.out(f"SKIP  {name}: {skip}")
            return False
        try:
            detail = fn() or ""
        except Failed as e:
            self.results.append((name, "FAIL", str(e)))
            self.out(f"FAIL  {name}: {e}")
            return False
        except httpx.HTTPError as e:
            self.results.append((name, "FAIL", type(e).__name__))
            self.out(f"FAIL  {name}: {type(e).__name__}")
            return False
        self.results.append((name, "PASS", detail))
        self.out(f"PASS  {name}" + (f": {detail}" if detail else ""))
        return True

    def run(self) -> int:
        try:
            healthy = self.check("health", self.health)
        except Refused as e:
            self.out(f"REFUSED: {e}")
            return 2
        if not healthy:
            return 1  # the wrong build or a broken one: the rest would test the wrong thing
        self.check("install and no spend", self.no_spend)
        social = self.check("social", self.social, skip="" if self.secret else "STAGING_JWT_SECRET is not set")
        no_admin = "STAGING_ADMIN_TOKEN is not set" if not self.admin else ""
        self.check("admin", self.admin_routes, skip=no_admin)
        need_social = no_admin or ("" if social else "needs the social check's users")
        self.check("admin: suspend and lift", self.suspend, skip=need_social)
        self.check("admin: account ban", self.ban, skip=need_social)
        failed = [n for n, status, _ in self.results if status == "FAIL"]
        self.out(f"{len(self.results) - len(failed)} of {len(self.results)} checks passed or skipped"
                 + (f"; failed: {', '.join(failed)}" if failed else ""))
        return 1 if failed else 0

    # ---- checks ----------------------------------------------------------------------------------------------------
    def health(self) -> str:
        r = self.c.get("/healthz")
        need(r.status_code == 200, f"/healthz answered {r.status_code}")
        h = r.json()
        keys = h.get("keys_configured") or {}
        if keys.get("anthropic") is not False or keys.get("gemini") is not False:
            raise Refused("this server reports an upstream key (or none at all): a model call could be billed. "
                          "Smoke-test only a staging service with ANTHROPIC_API_KEY and GEMINI_API_KEY unset.")
        need(h.get("ok") is True and h.get("db_ok") is True, f"ok={h.get('ok')} db_ok={h.get('db_ok')}")
        if self.expect_commit:
            need(h.get("commit") == self.expect_commit, f"commit is {h.get('commit')}, expected {self.expect_commit}")
        return f"commit {h.get('commit')}"

    def no_spend(self) -> str:
        r = self.c.post("/v1/install", json={"app": "smoke", "os": "linux", "arch": "x64"})
        need(r.status_code == 200 and str(r.json().get("token", "")).startswith("mi_"), f"/v1/install answered {r.status_code}")
        tok = r.json()["token"]
        r = self.c.post("/v1/anthropic/v1/messages", headers={"Authorization": f"Bearer {tok}"},
                        json={"model": MODEL, "max_tokens": 1, "messages": [{"role": "user", "content": "hi"}]})
        kind = (r.json().get("error") or {}).get("type") if r.headers.get("content-type", "").startswith("application/json") else None
        need(r.status_code == 503 and kind == "upstream_not_configured", f"a model call answered {r.status_code} {kind}")
        return "a model call is refused before any provider"

    def social(self) -> str:
        run = uuid.uuid4().hex[:6]
        self.a = User(f"Smoke A{run}", str(uuid.uuid4()), "")
        self.b = User(f"Smoke B{run}", str(uuid.uuid4()), "")
        for u in (self.a, self.b):
            u.token = sign(self.secret, self.supabase_url, u.sub, u.name)
            r = self.c.get("/v1/social/me", headers=u.h)
            need(r.status_code == 200, f"GET /me answered {r.status_code} {r.text[:120]}")
            me = r.json()
            need(me["id"].startswith("u_") and u.sub not in r.text, "the profile leaks the account id")
            need(me["band"] == "" and me["global"] is False and me["name"] == "Smoke", f"a new profile is {me}")
            u.id, u.code = me["id"], me["code"]
        a, b = self.a, self.b
        r = self.c.patch("/v1/social/me", json={"global": True}, headers=a.h)
        need(r.status_code == 403 and r.json().get("error") == "teen_global", f"no band joined the global board: {r.status_code}")
        r = self.c.post("/v1/social/friends", json={"code": b.code}, headers=a.h)
        need(r.status_code == 200 and r.json().get("state") == "requested", f"a friend request answered {r.status_code}")
        r = self.c.post(f"/v1/social/friends/{a.id}/accept", headers=b.h)
        need(r.json() == {"state": "friends"}, f"accept answered {r.status_code}")
        r = self.c.post(f"/v1/social/chats/{b.id}", json={"text": f"smoke {run}", "client_id": f"smoke-{run}"}, headers=a.h)
        need(r.status_code == 200, f"chat send answered {r.status_code}")
        msgs = self.c.get(f"/v1/social/chats/{a.id}", headers=b.h).json().get("messages", [])
        need([m["text"] for m in msgs][-1:] == [f"smoke {run}"], "the friend does not see the message")
        need(self.c.post(f"/v1/social/chats/{a.id}/read", json={"upto": msgs[-1]["id"]}, headers=b.h).status_code == 200, "read")
        board = self.c.get("/v1/social/leaderboard?board=friends", headers=a.h).json()
        need({e["id"] for e in board.get("entries", [])} == {a.id, b.id}, "the friends board is wrong")
        r = self.c.patch("/v1/social/me", json={"band": "18+", "global": True}, headers=a.h)
        need(r.status_code == 200 and r.json()["global"] is True, f"18+ could not join: {r.status_code}")
        league = self.c.get("/v1/social/leaderboard?board=league", headers=a.h).json()
        need(league.get("league") is not None, "18+ has no league group")
        r = self.c.patch("/v1/social/me", json={"global": False}, headers=a.h)  # off the public boards again
        need(r.status_code == 200 and r.json()["global"] is False, "could not leave the leagues")
        return "profiles, age rule, friends, chat, boards"

    def admin_routes(self) -> str:
        r = self.c.get("/admin/proxy", headers=self.admin)
        need(r.status_code == 200, f"/admin/proxy answered {r.status_code}")
        r = self.c.get("/v1/social/admin/reports", headers=self.admin)
        need(r.status_code == 200 and "reports" in r.json(), f"/v1/social/admin/reports answered {r.status_code}")
        return ""

    def suspend(self) -> str:
        a, b = self.a, self.b
        need(a is not None and b is not None, "needs the social check's users")
        r = self.c.post(f"/v1/social/admin/suspend/{a.id}", headers=self.admin)
        need(r.status_code == 200 and r.json().get("suspended") is True, f"suspend answered {r.status_code}")
        try:
            r = self.c.post(f"/v1/social/chats/{b.id}", json={"text": "while suspended"}, headers=a.h)
            need(r.status_code == 403 and r.json().get("error") == "suspended", f"a suspended chat send answered {r.status_code}")
            r = self.c.post("/v1/social/friends", json={"code": b.code}, headers=a.h)
            need(r.status_code == 403 and r.json().get("error") == "suspended", f"a suspended friend request answered {r.status_code}")
        finally:
            r = self.c.delete(f"/v1/social/admin/suspend/{a.id}", headers=self.admin)
        need(r.status_code == 200 and r.json().get("suspended") is False, f"lifting answered {r.status_code}")
        r = self.c.post(f"/v1/social/chats/{b.id}", json={"text": "after"}, headers=a.h)
        need(r.status_code == 200, f"a chat send after lifting answered {r.status_code}")
        return ""

    def ban(self) -> str:
        b = self.b
        need(b is not None, "needs the social check's users")
        r = self.c.post("/admin/identities/ban", headers=self.admin, json={"user_id": b.sub, "reason": "smoke test"})
        need(r.status_code == 200 and r.json().get("banned") is True, f"ban answered {r.status_code}")
        try:
            r = self.c.get("/v1/social/me", headers=b.h)
            need(r.status_code == 403 and r.json().get("error") == "account_banned", f"a banned account's /me answered {r.status_code}")
        finally:
            r = self.c.post("/admin/identities/unban", headers=self.admin, json={"user_id": b.sub})
        need(r.status_code == 200 and r.json().get("banned") is False, f"unban answered {r.status_code}")
        need(self.c.get("/v1/social/me", headers=b.h).status_code == 200, "social stays refused after unban")
        return ""


def main(argv: list[str] | None = None, env: dict | None = None) -> int:
    env = os.environ if env is None else env
    p = argparse.ArgumentParser(description="Free smoke test for miyagi-cloud staging (never production).")
    p.add_argument("--base-url", default=env.get("STAGING_URL") or DEFAULT_BASE_URL)
    p.add_argument("--expect-commit", default="", help="the SHA /healthz must report (the -next head you mean to promote)")
    p.add_argument("--supabase-url", default=env.get("STAGING_SUPABASE_URL") or DEFAULT_SUPABASE_URL,
                   help="staging's SUPABASE_URL: the issuer of the test users' tokens")
    a = p.parse_args(argv)
    if production(a.base_url):
        print(f"REFUSED: {a.base_url} is production. This test is for staging only (DEPLOY.md).", file=sys.stderr)
        return 2
    with httpx.Client(base_url=a.base_url.rstrip("/"), timeout=TIMEOUT_S, follow_redirects=False) as client:
        return Smoke(client, jwt_secret=env.get("STAGING_JWT_SECRET", ""), supabase_url=a.supabase_url,
                     admin_token=env.get("STAGING_ADMIN_TOKEN", ""), expect_commit=a.expect_commit).run()


if __name__ == "__main__":
    sys.exit(main())

"""Social for miyagi-cloud: friends by invite code, one-to-one friend chat, weekly leaderboards (docs/SOCIAL.md).

One self-contained module: its own tables in the proxy's database and a router under /v1/social. app.py mounts it with
`make_router(db_path, verifier, admin_ok)`. Auth is the signed-in learner's Supabase access token as the Bearer token;
`verifier.verify(token)` returns its claims (supabase_auth.SupabaseVerifier on the eng-proxy cloud). The account id
(`sub`) never leaves this server: other learners see a random public id ("u_" + 10 characters).

What it keeps: a display name, an invite code, the age band the app reports ("13-17" | "18+"), the global opt-in, the
friend graph, blocks, messages (90 days), steps passed per day (capped), reports. Never an email. Logs carry no names,
no message text, no ids.

Calm rules the API enforces, not just the UI: only a learner whose band is "18+" counts as an adult; no band, an
unknown one or "13-17" counts as under 18 (first name only, never on the global board or in the leagues), so an app that
sends no band never puts a child on a public board. A block hides both ways and is never told; a declined request looks
like a pending one to its sender; a wrong code and a blocked code answer the same 404.
"""

from __future__ import annotations

import json
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Protocol

import anyio
import anyio.to_thread
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

SCHEMA = """
CREATE TABLE IF NOT EXISTS social_profiles (
    account  TEXT PRIMARY KEY,        -- Supabase user id (sub); never sent to another learner
    pid      TEXT NOT NULL UNIQUE,    -- the public id others see
    name     TEXT NOT NULL,
    band     TEXT NOT NULL DEFAULT '',
    global   INTEGER NOT NULL DEFAULT 0,
    hidden   INTEGER NOT NULL DEFAULT 0,  -- admin: off the global board
    suspended INTEGER NOT NULL DEFAULT 0, -- admin: no chat sends, new friends or leagues (PROFILE_COLUMNS adds it to old files)
    code     TEXT NOT NULL UNIQUE,
    created_at REAL NOT NULL,
    name_at  REAL NOT NULL DEFAULT 0,
    bon_skin TEXT NOT NULL DEFAULT 'sand', -- their bon's color (one of BON_SKINS: the colors the app offers)
    bon_level INTEGER NOT NULL DEFAULT 1   -- how far their bon has grown, 1..8 (app features/buddy growth.ts)
);
CREATE TABLE IF NOT EXISTS social_edges (
    a TEXT NOT NULL, b TEXT NOT NULL,     -- a < b
    state TEXT NOT NULL,                  -- 'pending' | 'friends'
    asker TEXT NOT NULL,                  -- who sent the request
    at REAL NOT NULL,
    PRIMARY KEY (a, b)
);
CREATE TABLE IF NOT EXISTS social_blocks (
    blocker TEXT NOT NULL, blocked TEXT NOT NULL, at REAL NOT NULL,
    PRIMARY KEY (blocker, blocked)
);
CREATE TABLE IF NOT EXISTS social_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    a TEXT NOT NULL, b TEXT NOT NULL,     -- the pair, a < b
    sender TEXT NOT NULL,
    text TEXT NOT NULL,
    at REAL NOT NULL,
    client_id TEXT
);
CREATE INDEX IF NOT EXISTS social_messages_pair ON social_messages (a, b, id);
CREATE UNIQUE INDEX IF NOT EXISTS social_messages_client ON social_messages (sender, client_id) WHERE client_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS social_reads (
    account TEXT NOT NULL, peer TEXT NOT NULL, upto INTEGER NOT NULL,
    PRIMARY KEY (account, peer)
);
CREATE TABLE IF NOT EXISTS social_activity (
    account TEXT NOT NULL, day TEXT NOT NULL, reps INTEGER NOT NULL,
    PRIMARY KEY (account, day)
);
-- Leagues (docs/SOCIAL.md section 10): a learner's tier, and each week's groups of up to COHORT_SIZE in one tier.
CREATE TABLE IF NOT EXISTS social_league (
    account TEXT PRIMARY KEY,
    tier INTEGER NOT NULL DEFAULT 0,
    last_week TEXT, last_tier INTEGER, last_rank INTEGER, moved_up INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS social_cohort (
    week TEXT NOT NULL, account TEXT NOT NULL, tier INTEGER NOT NULL, cohort INTEGER NOT NULL,
    PRIMARY KEY (week, account)
);
CREATE INDEX IF NOT EXISTS social_cohort_group ON social_cohort (week, tier, cohort);
CREATE TABLE IF NOT EXISTS social_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter TEXT NOT NULL, target TEXT NOT NULL,
    reason TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    context TEXT NOT NULL DEFAULT '[]',
    at REAL NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0
);
"""

# Columns added to social_profiles after it first shipped (Dec 5): SocialStore adds any an existing file lacks.
PROFILE_COLUMNS = {"suspended": "INTEGER NOT NULL DEFAULT 0"}

# --------------------------------------------------------------------------- rules (docs/SOCIAL.md sections 2 to 4)

CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # no 0/O, 1/I/L look-alikes
CODE_LEN = 8
PID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"
MAX_FRIENDS = 200
REQUESTS_PER_DAY = 20
WRONG_CODES_PER_HOUR = 10
MESSAGES_PER_MINUTE = 30
MAX_TEXT = 1000
KEEP_MESSAGES_S = 90 * 86400
KEEP_REPORTS_S = 365 * 86400
DAILY_REPS_CAP = 60
ACTIVITY_BACK_DAYS = 14
GLOBAL_TOP = 50
NAME_MAX = 24
NAME_EVERY_S = 86400
TEEN = "13-17"
ADULT = "18+"
BANDS = ("", TEEN, ADULT)
REPORT_REASONS = ("spam", "harassment", "other")
# The bon colors a learner can pick in the app (features/buddy palette.ts PICKS) and its growth levels (growth.ts).
BON_SKINS = ("sand", "butter", "peach", "pink", "lilac", "sky", "mint")
BON_LEVELS = range(1, 9)
# Leagues, lowest first. Each week a learner is grouped with up to COHORT_SIZE others in their league; the top PROMOTE
# with at least one step move up the next Monday. Nobody moves down (the founder's calm rule; Duolingo demotes).
LEAGUES = ("Seed", "Sprout", "Leaf", "Blossom", "Grove", "Bonsai")
COHORT_SIZE = 30
PROMOTE = 7
# Worker threads social's requests may use at once (token checks and SQLite, off the event loop: make_router).
WORKER_THREADS = 8
_NAME_RE = re.compile(r"^[\w .'\-]+$", re.UNICODE)


class BadToken(Exception):
    """Not a valid access token (401)."""


class Unavailable(Exception):
    """Tokens can't be checked right now (503)."""


class Verifier(Protocol):
    def verify(self, token: str) -> dict: ...


def err(status: int, kind: str, message: str) -> JSONResponse:
    return JSONResponse({"error": kind, "message": message}, status_code=status)


def pair(x: str, y: str) -> tuple[str, str]:
    return (x, y) if x < y else (y, x)


def new_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LEN))


def clean_code(raw: str) -> str:
    """What a learner typed or pasted (a code with a dash or spaces, or the whole invite link) → the bare code."""
    s = (raw or "").strip()
    s = s.rsplit("/", 1)[-1]  # https://miyagi.study/f/K7QM4ZXP or miyagi://friend/K7QM4ZXP
    return re.sub(r"[\s\-]", "", s).upper()[:32]


def clean_name(raw: str) -> str | None:
    """A display name, or None when it breaks the rules: 1 to 24 characters, letters, numbers, spaces and .-' only."""
    s = unicodedata.normalize("NFC", re.sub(r"\s+", " ", raw or "").strip())
    if not 1 <= len(s) <= NAME_MAX or not _NAME_RE.match(s) or "_" in s:
        return None
    return s


def default_name(claims: dict, teen: bool = False) -> str:
    """'Sam R.' from the Google name Supabase keeps (user_metadata.full_name / name); first name only for a teen.
    Only a default the learner can change: user_metadata is user-editable, so it is never trusted for anything else."""
    meta = claims.get("user_metadata") or {}
    full = str(meta.get("full_name") or meta.get("name") or "").strip()
    parts = [p for p in re.split(r"\s+", full) if p]
    if not parts:
        return "Learner"
    first = clean_name(parts[0][:NAME_MAX]) or "Learner"
    if teen or len(parts) < 2:
        return first
    initial = parts[-1][0].upper()
    return clean_name(f"{first} {initial}.") or first


def adult(row: sqlite3.Row) -> bool:
    """Only an explicit "18+" band is an adult. An empty band (the app may send none) or an unknown one counts as under 18."""
    return row["band"] == ADULT


def teen_name(name: str) -> str:
    """An under-18 learner (any band but 18+) is shown by first name only, whatever they type (docs/SOCIAL.md section 4)."""
    first = name.split(" ")[0].rstrip(".")
    return clean_name(first) or "Learner"


_PID_RE = re.compile(r"u_[a-z0-9]{10}")


def redact_path(path: str) -> str:
    """A request path for the log line: people's public ids hidden (who talks to whom never reaches the logs)."""
    return _PID_RE.sub("u_*", path)


def initial_of(name: str) -> str:
    for ch in name:
        if ch.isalnum():
            return ch.upper()
    return "?"


def week_bounds(now: float, which: str = "this") -> tuple[str, str]:
    """The UTC week (Monday to Sunday) as ISO days, this week or last."""
    d = datetime.fromtimestamp(now, timezone.utc).date()
    start = d - timedelta(days=d.weekday())
    if which == "last":
        start -= timedelta(days=7)
    return start.isoformat(), (start + timedelta(days=6)).isoformat()


def rank(rows: list[tuple[str, int]]) -> list[tuple[str, int, int | None]]:
    """Competition ranking (1, 1, 3) by reps, high first; 0 reps get no rank ("Not yet this week")."""
    out, last, last_rank = [], None, 0
    for i, (who, reps) in enumerate(rows):
        if reps <= 0:
            out.append((who, reps, None))
            continue
        if reps != last:
            last_rank, last = i + 1, reps
        out.append((who, reps, last_rank))
    return out


def top_pct(r: int, of: int) -> int | None:
    """'Top N%' for a rank outside the shown list, in kind steps; nothing below the top half."""
    if of <= 0:
        return None
    pct = r / of * 100
    for step in (1, 5, 10, 20, 30, 40, 50):
        if pct <= step:
            return step
    return None


class Limiter:
    """In-memory sliding windows per key (one Render instance)."""

    def __init__(self, clock: Callable[[], float]) -> None:
        self.clock = clock
        self.hits: dict[str, deque] = defaultdict(deque)

    def allow(self, key: str, limit: int, window: float, record: bool = True) -> bool:
        now, q = self.clock(), self.hits[key]
        while q and q[0] <= now - window:
            q.popleft()
        if len(q) >= limit:
            return False
        if record:
            q.append(now)
        return True

    def note(self, key: str) -> None:
        self.hits[key].append(self.clock())


# --------------------------------------------------------------------------- storage

class SocialStore:
    def __init__(self, path: str, clock: Callable[[], float] = time.time) -> None:
        self.clock = clock
        self.lock = threading.RLock()  # also held by each request's database work (make_router)
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)
        have = {row["name"] for row in self._db.execute("PRAGMA table_info(social_profiles)")}
        for col, decl in PROFILE_COLUMNS.items():
            if col not in have:  # a file from before the column: add it in place (no rewrite, existing rows get the default)
                self._db.execute(f"ALTER TABLE social_profiles ADD COLUMN {col} {decl}")
        self._purged = 0.0

    def q(self, sql: str, args: tuple = ()) -> list[sqlite3.Row]:
        with self.lock:
            return self._db.execute(sql, args).fetchall()

    def one(self, sql: str, args: tuple = ()) -> sqlite3.Row | None:
        rows = self.q(sql, args)
        return rows[0] if rows else None

    # profiles ---------------------------------------------------------------
    def profile(self, account: str) -> sqlite3.Row | None:
        return self.one("SELECT * FROM social_profiles WHERE account = ?", (account,))

    def by_pid(self, pid: str) -> sqlite3.Row | None:
        return self.one("SELECT * FROM social_profiles WHERE pid = ?", (pid,))

    def ensure(self, account: str, claims: dict) -> sqlite3.Row:
        with self.lock:
            row = self.profile(account)
            if row:
                return row
            for _ in range(20):
                pid = "u_" + "".join(secrets.choice(PID_ALPHABET) for _ in range(10))
                try:
                    self.q("INSERT INTO social_profiles (account, pid, name, code, created_at) VALUES (?, ?, ?, ?, ?)",
                           (account, pid, default_name(claims), new_code(), self.clock()))
                    break
                except sqlite3.IntegrityError:
                    continue
            return self.profile(account)  # type: ignore[return-value]

    def rotate_code(self, account: str) -> str:
        with self.lock:
            for _ in range(20):
                code = new_code()
                try:
                    self.q("UPDATE social_profiles SET code = ? WHERE account = ?", (code, account))
                    return code
                except sqlite3.IntegrityError:
                    continue
        raise RuntimeError("no free code")

    # graph ------------------------------------------------------------------
    def edge(self, x: str, y: str) -> sqlite3.Row | None:
        a, b = pair(x, y)
        return self.one("SELECT * FROM social_edges WHERE a = ? AND b = ?", (a, b))

    def blocked_either(self, x: str, y: str) -> bool:
        return self.one("SELECT 1 FROM social_blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)",
                        (x, y, y, x)) is not None

    def friends_of(self, account: str) -> list[str]:
        rows = self.q("SELECT a, b FROM social_edges WHERE state = 'friends' AND (a = ? OR b = ?)", (account, account))
        return [r["b"] if r["a"] == account else r["a"] for r in rows]

    def are_friends(self, x: str, y: str) -> bool:
        e = self.edge(x, y)
        return bool(e and e["state"] == "friends") and not self.blocked_either(x, y)

    def drop_edge(self, x: str, y: str) -> None:
        a, b = pair(x, y)
        self.q("DELETE FROM social_edges WHERE a = ? AND b = ?", (a, b))

    # activity ---------------------------------------------------------------
    def week_reps(self, accounts: list[str], start: str, end: str) -> dict[str, int]:
        if not accounts:
            return {}
        marks = ",".join("?" * len(accounts))
        rows = self.q(f"SELECT account, SUM(reps) AS n FROM social_activity WHERE day >= ? AND day <= ? AND account IN ({marks}) "
                      "GROUP BY account", (start, end, *accounts))
        return {r["account"]: int(r["n"] or 0) for r in rows}

    def league_rank(self, week: str, account: str) -> tuple[int | None, int]:
        """(rank, reps) of an account inside its group for the week starting `week`; rank None with 0 steps."""
        row = self.one("SELECT tier, cohort FROM social_cohort WHERE week = ? AND account = ?", (week, account))
        if not row:
            return None, 0
        members = [x["account"] for x in self.q("SELECT account FROM social_cohort WHERE week = ? AND tier = ? AND cohort = ?",
                                                (week, row["tier"], row["cohort"]))]
        end = (datetime.fromisoformat(week) + timedelta(days=6)).date().isoformat()
        reps = self.week_reps(members, week, end)
        for who, n, rk in rank(sorted(((m, reps.get(m, 0)) for m in members), key=lambda x: -x[1])):
            if who == account:
                return rk, n
        return None, 0

    def join_week(self, account: str, week: str) -> sqlite3.Row:
        """This week's group for an account in the leagues: settle last week (move up from the top PROMOTE), then
        take a seat in the first group of its league with room. Lazy: runs on the first board of the week."""
        with self.lock:
            seat = self.one("SELECT * FROM social_cohort WHERE week = ? AND account = ?", (week, account))
            if seat:
                return seat
            self.q("INSERT OR IGNORE INTO social_league (account) VALUES (?)", (account,))
            league = self.one("SELECT * FROM social_league WHERE account = ?", (account,))
            tier = int(league["tier"])
            last = (datetime.fromisoformat(week) - timedelta(days=7)).date().isoformat()
            if league["last_week"] != last:
                rk, n = self.league_rank(last, account)
                was = self.one("SELECT tier FROM social_cohort WHERE week = ? AND account = ?", (last, account))
                up = bool(was and rk is not None and rk <= PROMOTE and n > 0 and tier < len(LEAGUES) - 1)
                if up:
                    tier += 1
                self.q("UPDATE social_league SET tier = ?, last_week = ?, last_tier = ?, last_rank = ?, moved_up = ? WHERE account = ?",
                       (tier, last, was["tier"] if was else None, rk if was else None, int(up), account))
            room = self.one("SELECT cohort, COUNT(*) AS n FROM social_cohort WHERE week = ? AND tier = ? GROUP BY cohort "
                            "HAVING n < ? ORDER BY cohort LIMIT 1", (week, tier, COHORT_SIZE))
            if room:
                cohort = room["cohort"]
            else:
                top = self.one("SELECT MAX(cohort) AS m FROM social_cohort WHERE week = ? AND tier = ?", (week, tier))
                cohort = (top["m"] if top and top["m"] is not None else -1) + 1
            self.q("INSERT INTO social_cohort (week, account, tier, cohort) VALUES (?, ?, ?, ?)", (week, account, tier, cohort))
            return self.one("SELECT * FROM social_cohort WHERE week = ? AND account = ?", (week, account))  # type: ignore[return-value]

    def leave_week(self, account: str, week: str) -> None:
        self.q("DELETE FROM social_cohort WHERE week = ? AND account = ?", (week, account))

    def suspend(self, pid: str, on: bool, week: str) -> bool:
        """Moderation: a suspended learner can't send chat, make new friends (request or accept) or join the leagues (the
        routes refuse it). Suspending also takes them off the boards at once: out of the leagues and the global board, and
        out of this week's group. Lifting it changes nothing else; they can join again. False when no one has that id."""
        with self.lock:
            row = self.by_pid(pid)
            if not row:
                return False
            if on:
                self.q("UPDATE social_profiles SET suspended = 1, global = 0 WHERE account = ?", (row["account"],))
                self.leave_week(row["account"], week)
            else:
                self.q("UPDATE social_profiles SET suspended = 0 WHERE account = ?", (row["account"],))
            return True

    def purge(self) -> None:
        """Messages past 90 days; at most once an hour."""
        now = self.clock()
        if now - self._purged < 3600:
            return
        self._purged = now
        self.q("DELETE FROM social_messages WHERE at < ?", (now - KEEP_MESSAGES_S,))
        self.q("DELETE FROM social_reports WHERE at < ?", (now - KEEP_REPORTS_S,))

    def delete_account(self, account: str) -> None:
        """Everything social about one account (called from /v1/account/delete). Reports they filed or that name them
        keep only the report row with the account replaced, so moderation history survives without the person."""
        with self.lock:
            for sql in ("DELETE FROM social_profiles WHERE account = ?",
                        "DELETE FROM social_edges WHERE a = ? OR b = ?",
                        "DELETE FROM social_blocks WHERE blocker = ? OR blocked = ?",
                        "DELETE FROM social_messages WHERE a = ? OR b = ?",
                        "DELETE FROM social_reads WHERE account = ? OR peer = ?",
                        "DELETE FROM social_activity WHERE account = ?",
                        "DELETE FROM social_league WHERE account = ?",
                        "DELETE FROM social_cohort WHERE account = ?"):
                self.q(sql, (account,) * sql.count("?"))
            self.q("UPDATE social_reports SET reporter = 'deleted' WHERE reporter = ?", (account,))
            self.q("UPDATE social_reports SET target = 'deleted' WHERE target = ?", (account,))


# --------------------------------------------------------------------------- bodies

class BonBody(BaseModel):
    skin: str = Field(max_length=16)
    level: int = Field(ge=1, le=8)


class PatchMe(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    bon: BonBody | None = None
    global_: bool | None = Field(default=None, alias="global")
    band: str | None = Field(default=None, max_length=8)


class CodeBody(BaseModel):
    code: str = Field(min_length=1, max_length=200)


class MessageBody(BaseModel):
    text: str = Field(max_length=MAX_TEXT * 4)
    client_id: str | None = Field(default=None, max_length=64)


class ReadBody(BaseModel):
    upto: int = Field(ge=0)


class ReportBody(BaseModel):
    id: str = Field(min_length=1, max_length=32)
    reason: str = Field(max_length=16)
    note: str = Field(default="", max_length=500)
    message_id: int | None = None


class Day(BaseModel):
    day: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    reps: int = Field(ge=0, le=10_000)


class ActivityBody(BaseModel):
    days: list[Day] = Field(max_length=ACTIVITY_BACK_DAYS + 1)


# --------------------------------------------------------------------------- the router

def make_router(db_path: str, verifier: Verifier | None, admin_ok: Callable[[Request], bool],
                clock: Callable[[], float] = time.time,
                banned: Callable[[dict], bool] | None = None) -> tuple[APIRouter, SocialStore]:
    """The /v1/social router and its store. `verifier` None: every route answers 503 social_unavailable. `banned(claims)`
    True (app.py: the proxy's account ban, the same check as /v1/link): every learner route answers 403 account_banned.

    No handler checks a token or touches SQLite on the event loop, which every AI request in the proxy shares: the first
    token check (and one every 10 minutes) fetches Supabase's JWKS, up to 5 s, and SQLite blocks. Each route hands its
    work to signed_in() or db(), which run it in a worker thread under social's own limit (WORKER_THREADS), so social
    never uses up the default thread limit that /v1/link and the account delete share. The database part of a request
    holds the store's lock, so it reads and writes as one step, as it did on the loop. Only admin_ok (in memory) and err
    run on the loop."""
    st = SocialStore(db_path, clock)
    lim = Limiter(clock)
    threads = anyio.CapacityLimiter(WORKER_THREADS)
    r = APIRouter()

    def me(auth: str) -> tuple[str | None, JSONResponse | None]:
        """In a worker thread: the signed-in account for an Authorization header, or the error to answer."""
        if verifier is None:
            return None, err(503, "social_unavailable", "Friends aren't available on this server yet.")
        token = auth[7:].strip() if auth[:7].lower() == "bearer " else ""
        if not token or len(token) > 8192:
            return None, err(401, "sign_in", "Sign in to use friends.")
        try:
            claims = verifier.verify(token)
        except Unavailable:
            return None, err(503, "social_unavailable", "Friends can't check your sign-in right now. Try again soon.")
        except Exception:  # BadToken, or the verifier's own bad-token error
            return None, err(401, "sign_in", "Your sign-in expired. Sign in again.")
        sub = str(claims.get("sub") or "")
        if not sub or claims.get("is_anonymous") is True:
            return None, err(401, "sign_in", "Sign in to use friends.")
        if banned is not None and banned(claims):  # before ensure(): a banned account never gets a profile either
            return None, err(403, "account_banned", "This account has been disabled.")
        st.ensure(sub, claims)
        return sub, None

    async def db(work: Callable[[], Any]) -> Any:
        """`work()` under the store lock, in a worker thread."""
        def run():
            with st.lock:
                return work()
        return await anyio.to_thread.run_sync(run, limiter=threads)

    async def signed_in(request: Request, work: Callable[[str], Any]) -> Any:
        """The learner's token checked, then `work(account)` under the store lock, all in a worker thread. The token
        check is outside the lock: a slow JWKS fetch holds up nobody else's database work."""
        auth = request.headers.get("authorization", "")

        def run():
            sub, bad = me(auth)
            if bad:
                return bad
            with st.lock:
                return work(sub)
        return await anyio.to_thread.run_sync(run, limiter=threads)

    def card(row: sqlite3.Row) -> dict:
        name = row["name"] if adult(row) else teen_name(row["name"])
        return {"id": row["pid"], "name": name, "initial": initial_of(name),
                "bon": {"skin": row["bon_skin"], "level": int(row["bon_level"])}}

    def peer(pid: str) -> sqlite3.Row | None:
        return st.by_pid(pid) if re.fullmatch(r"u_[a-z0-9]{10}", pid or "") else None

    def may_join(row: sqlite3.Row) -> bool:
        """Whether this learner may be in the leagues and on the global board, if they opt in."""
        return adult(row) and not row["hidden"] and not row["suspended"]

    def view(row: sqlite3.Row) -> dict:
        return card(row) | {"code": row["code"], "global": bool(row["global"]) and adult(row), "band": row["band"]}

    # ---- me ------------------------------------------------------------------
    @r.get("/me")
    async def get_me(request: Request):
        return await signed_in(request, lambda sub: view(st.profile(sub)))

    @r.patch("/me")
    async def patch_me(body: PatchMe, request: Request):
        def work(sub: str):
            row = st.profile(sub)
            if body.band is not None:
                if body.band not in BANDS:
                    return err(400, "bad_band", "Unknown age band.")
                # Any band but 18+ turns global off at once (and names show as first name only, card()); an adult band
                # never turns global on by itself.
                st.q("UPDATE social_profiles SET band = ?, global = CASE WHEN ? = ? THEN global ELSE 0 END WHERE account = ?",
                     (body.band, body.band, ADULT, sub))
                if body.band != ADULT:
                    st.leave_week(sub, week_bounds(clock())[0])
                row = st.profile(sub)
            if body.global_ is not None:
                if body.global_ and not adult(row):
                    return err(403, "teen_global", "The global board is for learners 18 and over.")
                if body.global_ and row["suspended"]:
                    return err(403, "suspended", "You can't join the leagues right now.")
                st.q("UPDATE social_profiles SET global = ? WHERE account = ?", (int(body.global_), sub))
                if not body.global_:  # leaving the leagues takes you out of this week's group at once
                    st.leave_week(sub, week_bounds(clock())[0])
                elif may_join(row):  # joining seats you in a group straight away
                    st.join_week(sub, week_bounds(clock())[0])
            if body.bon is not None:
                if body.bon.skin not in BON_SKINS:
                    return err(400, "bad_bon", "Unknown bon color.")
                st.q("UPDATE social_profiles SET bon_skin = ?, bon_level = ? WHERE account = ?", (body.bon.skin, body.bon.level, sub))
            if body.name is not None:
                name = clean_name(body.name)
                if name is None:
                    return err(400, "bad_name", "Use 1 to 24 letters, numbers, spaces, dots or dashes.")
                if name != row["name"]:
                    if row["name_at"] and clock() - row["name_at"] < NAME_EVERY_S:
                        return err(429, "name_wait", "You can change your name once a day.")
                    st.q("UPDATE social_profiles SET name = ?, name_at = ? WHERE account = ?", (name, clock(), sub))
            return view(st.profile(sub))
        return await signed_in(request, work)

    @r.post("/me/code")
    async def rotate(request: Request):
        return await signed_in(request, lambda sub: {"code": st.rotate_code(sub)})

    # ---- friends -------------------------------------------------------------
    @r.get("/friends")
    async def friends(request: Request):
        def work(sub: str):
            start, end = week_bounds(clock())
            rows = st.q("SELECT * FROM social_edges WHERE a = ? OR b = ?", (sub, sub))
            out: dict[str, list] = {"friends": [], "incoming": [], "outgoing": []}
            others = [x["b"] if x["a"] == sub else x["a"] for x in rows]
            reps = st.week_reps(others, start, end)
            for e in rows:
                other = e["b"] if e["a"] == sub else e["a"]
                if st.blocked_either(sub, other):
                    continue
                p = st.profile(other)
                if not p:
                    continue
                if e["state"] == "friends":
                    out["friends"].append(card(p) | {"week": reps.get(other, 0), "since": e["at"]})
                elif e["asker"] == sub:
                    out["outgoing"].append(card(p) | {"at": e["at"]})
                else:
                    out["incoming"].append(card(p) | {"at": e["at"]})
            out["friends"].sort(key=lambda f: f["name"].lower())
            return out
        return await signed_in(request, work)

    @r.post("/friends")
    async def add(body: CodeBody, request: Request):
        def work(sub: str):
            if st.profile(sub)["suspended"]:  # first: a suspended learner can't probe codes either
                return err(403, "suspended", "You can't add friends right now.")
            if not lim.allow(f"wrong:{sub}", WRONG_CODES_PER_HOUR, 3600, record=False):
                return err(429, "slow_down", "Too many tries. Try again in an hour.")
            code = clean_code(body.code)
            target = st.one("SELECT * FROM social_profiles WHERE code = ?", (code,)) if len(code) == CODE_LEN else None
            if target and target["account"] == sub:
                return err(409, "self", "That's your own code.")
            if not target or st.blocked_either(sub, target["account"]):
                lim.note(f"wrong:{sub}")
                return err(404, "no_code", "No one has that code. Check it and try again.")
            other = target["account"]
            e = st.edge(sub, other)
            if e and e["state"] == "friends":
                return {"state": "friends", "friend": card(target)}
            if e and e["asker"] == sub:
                return {"state": "requested", "friend": card(target)}
            if len(st.friends_of(sub)) >= MAX_FRIENDS:
                return err(409, "too_many", f"You have {MAX_FRIENDS} friends, the most there can be.")
            a, b = pair(sub, other)
            if e:  # they had already asked you: entering their code accepts
                st.q("UPDATE social_edges SET state = 'friends', at = ? WHERE a = ? AND b = ?", (clock(), a, b))
                return {"state": "friends", "friend": card(target)}
            if not lim.allow(f"req:{sub}", REQUESTS_PER_DAY, 86400):
                return err(429, "slow_down", "That's a lot of requests today. Try again tomorrow.")
            st.q("INSERT INTO social_edges (a, b, state, asker, at) VALUES (?, ?, 'pending', ?, ?)", (a, b, sub, clock()))
            return {"state": "requested", "friend": card(target)}
        return await signed_in(request, work)

    @r.post("/friends/{pid}/accept")
    async def accept(pid: str, request: Request):
        def work(sub: str):
            if st.profile(sub)["suspended"]:  # no new friends while suspended, asked or asking
                return err(403, "suspended", "You can't add friends right now.")
            p = peer(pid)
            e = st.edge(sub, p["account"]) if p else None
            if not p or not e or st.blocked_either(sub, p["account"]) or (e["state"] == "pending" and e["asker"] == sub):
                return err(404, "no_request", "That request is gone.")
            if e["state"] != "friends":
                if len(st.friends_of(sub)) >= MAX_FRIENDS:
                    return err(409, "too_many", f"You have {MAX_FRIENDS} friends, the most there can be.")
                a, b = pair(sub, p["account"])
                st.q("UPDATE social_edges SET state = 'friends', at = ? WHERE a = ? AND b = ?", (clock(), a, b))
            return {"state": "friends"}
        return await signed_in(request, work)

    @r.delete("/friends/{pid}")
    async def remove(pid: str, request: Request):
        """Decline, cancel or unfriend. The other side is never told."""
        def work(sub: str):
            p = peer(pid)
            if p:
                st.drop_edge(sub, p["account"])
            return {"ok": True}
        return await signed_in(request, work)

    # ---- blocks --------------------------------------------------------------
    @r.post("/blocks/{pid}")
    async def block(pid: str, request: Request):
        def work(sub: str):
            p = peer(pid)
            if not p or p["account"] == sub:
                return err(404, "no_one", "No one to block.")
            st.drop_edge(sub, p["account"])
            st.q("INSERT OR IGNORE INTO social_blocks (blocker, blocked, at) VALUES (?, ?, ?)", (sub, p["account"], clock()))
            return {"ok": True}
        return await signed_in(request, work)

    @r.delete("/blocks/{pid}")
    async def unblock(pid: str, request: Request):
        def work(sub: str):
            p = peer(pid)
            if p:
                st.q("DELETE FROM social_blocks WHERE blocker = ? AND blocked = ?", (sub, p["account"]))
            return {"ok": True}
        return await signed_in(request, work)

    @r.get("/blocks")
    async def blocks(request: Request):
        def work(sub: str):
            rows = st.q("SELECT p.* FROM social_blocks b JOIN social_profiles p ON p.account = b.blocked WHERE b.blocker = ? "
                        "ORDER BY b.at DESC", (sub,))
            return {"blocked": [card(x) for x in rows]}
        return await signed_in(request, work)

    # ---- chat ----------------------------------------------------------------
    def msg(row: sqlite3.Row, sub: str) -> dict:
        return {"id": row["id"], "from": "me" if row["sender"] == sub else "them", "text": row["text"], "at": row["at"]}

    @r.get("/chats")
    async def chats(request: Request):
        def work(sub: str):
            st.purge()
            out = []
            for other in st.friends_of(sub):
                if st.blocked_either(sub, other):
                    continue
                a, b = pair(sub, other)
                last = st.one("SELECT * FROM social_messages WHERE a = ? AND b = ? ORDER BY id DESC LIMIT 1", (a, b))
                if not last:
                    continue
                read = st.one("SELECT upto FROM social_reads WHERE account = ? AND peer = ?", (sub, other))
                unread = st.one("SELECT COUNT(*) AS n FROM social_messages WHERE a = ? AND b = ? AND sender = ? AND id > ?",
                                (a, b, other, read["upto"] if read else 0))["n"]
                out.append({"id": st.profile(other)["pid"], "last": msg(last, sub), "unread": int(unread)})
            out.sort(key=lambda c: -c["last"]["id"])
            return {"chats": out}
        return await signed_in(request, work)

    @r.get("/chats/{pid}")
    async def history(pid: str, request: Request, after: int = 0, limit: int = 50):
        def work(sub: str):
            p = peer(pid)
            if not p or not st.are_friends(sub, p["account"]):
                return err(403, "not_friends", "You can only message friends.")
            a, b = pair(sub, p["account"])
            n = max(1, min(limit, 200))
            if after > 0:
                rows = st.q("SELECT * FROM social_messages WHERE a = ? AND b = ? AND id > ? ORDER BY id LIMIT ?", (a, b, after, n))
            else:  # the newest page, oldest first
                rows = st.q("SELECT * FROM (SELECT * FROM social_messages WHERE a = ? AND b = ? ORDER BY id DESC LIMIT ?) ORDER BY id",
                            (a, b, n))
            return {"messages": [msg(x, sub) for x in rows]}
        return await signed_in(request, work)

    @r.post("/chats/{pid}")
    async def send(pid: str, body: MessageBody, request: Request):
        def work(sub: str):
            if st.profile(sub)["suspended"]:
                return err(403, "suspended", "You can't send messages right now.")
            p = peer(pid)
            if not p or not st.are_friends(sub, p["account"]):
                return err(403, "not_friends", "You can only message friends.")
            text = body.text.replace("\r\n", "\n").strip()
            text = "".join(ch for ch in text if ch in "\n\t" or unicodedata.category(ch)[0] != "C")
            if not 1 <= len(text) <= MAX_TEXT:
                return err(400, "bad_text", f"Messages are 1 to {MAX_TEXT} characters.")
            if body.client_id:
                again = st.one("SELECT * FROM social_messages WHERE sender = ? AND client_id = ?", (sub, body.client_id))
                if again:
                    return msg(again, sub)
            if not lim.allow(f"msg:{sub}", MESSAGES_PER_MINUTE, 60):
                return err(429, "slow_down", "Slow down a little. Try again in a minute.")
            a, b = pair(sub, p["account"])
            st.q("INSERT INTO social_messages (a, b, sender, text, at, client_id) VALUES (?, ?, ?, ?, ?, ?)",
                 (a, b, sub, text, clock(), body.client_id))
            row = st.one("SELECT * FROM social_messages WHERE a = ? AND b = ? AND sender = ? ORDER BY id DESC LIMIT 1", (a, b, sub))
            return msg(row, sub)
        return await signed_in(request, work)

    @r.post("/chats/{pid}/read")
    async def mark_read(pid: str, body: ReadBody, request: Request):
        def work(sub: str):
            p = peer(pid)
            if p:
                st.q("INSERT INTO social_reads (account, peer, upto) VALUES (?, ?, ?) "
                     "ON CONFLICT (account, peer) DO UPDATE SET upto = MAX(upto, excluded.upto)", (sub, p["account"], body.upto))
            return {"ok": True}
        return await signed_in(request, work)

    # ---- reports -------------------------------------------------------------
    @r.post("/reports")
    async def report(body: ReportBody, request: Request):
        def work(sub: str):
            if body.reason not in REPORT_REASONS:
                return err(400, "bad_reason", "Pick a reason.")
            p = peer(body.id)
            if not p or p["account"] == sub:
                return err(404, "no_one", "No one to report.")
            if not lim.allow(f"report:{sub}", 20, 86400):
                return err(429, "slow_down", "Thanks. We have your reports.")
            a, b = pair(sub, p["account"])
            rows = st.q("SELECT * FROM (SELECT * FROM social_messages WHERE a = ? AND b = ? ORDER BY id DESC LIMIT 20) ORDER BY id", (a, b))
            context = [{"id": x["id"], "by": "reporter" if x["sender"] == sub else "reported", "text": x["text"], "at": x["at"],
                        "flagged": x["id"] == body.message_id} for x in rows]
            st.q("INSERT INTO social_reports (reporter, target, reason, note, context, at) VALUES (?, ?, ?, ?, ?, ?)",
                 (sub, p["account"], body.reason, body.note.strip()[:500], json.dumps(context), clock()))
            return {"ok": True}
        return await signed_in(request, work)

    # ---- activity and boards -------------------------------------------------
    @r.post("/activity")
    async def activity(body: ActivityBody, request: Request):
        def work(sub: str):
            today = datetime.fromtimestamp(clock(), timezone.utc).date()
            for d in body.days:
                try:
                    day = datetime.strptime(d.day, "%Y-%m-%d").date()
                except ValueError:
                    continue
                # A learner's local day can be a day ahead of UTC; older than two weeks is not this board's business.
                if not (today - timedelta(days=ACTIVITY_BACK_DAYS) <= day <= today + timedelta(days=1)):
                    continue
                reps = min(d.reps, DAILY_REPS_CAP)
                mine = st.profile(sub)
                if mine["global"] and may_join(mine):
                    st.join_week(sub, week_bounds(clock())[0])  # active this week: you have a seat in your league's group
                st.q("INSERT INTO social_activity (account, day, reps) VALUES (?, ?, ?) "
                     "ON CONFLICT (account, day) DO UPDATE SET reps = MAX(reps, excluded.reps)", (sub, d.day, reps))
            return {"ok": True}
        return await signed_in(request, work)

    @r.get("/leaderboard")
    async def board(request: Request, board: str = "friends", week: str = "this"):
        def work(sub: str):
            if board not in ("friends", "global", "league") or week not in ("this", "last"):
                return err(400, "bad_board", "board is friends, league or global; week is this or last.")
            if board == "league":
                return league_board(sub)
            start, end = week_bounds(clock(), week)
            mine = st.profile(sub)
            if board == "friends":
                people = [sub] + [f for f in st.friends_of(sub) if not st.blocked_either(sub, f)]
            else:
                people = [x["account"] for x in st.q("SELECT account FROM social_profiles WHERE global = 1 AND hidden = 0 AND suspended = 0 "
                                                     "AND band = ?", (ADULT,))]
            reps = st.week_reps(people, start, end)
            names = {p: st.profile(p) for p in people}
            order = sorted(people, key=lambda p: (-reps.get(p, 0), names[p]["name"].lower(), names[p]["pid"]))
            ranked = rank([(p, reps.get(p, 0)) for p in order])
            if board == "global":
                ranked = [x for x in ranked if x[1] > 0]
            entries = [card(names[p]) | {"rank": rk, "reps": n, "you": p == sub} for p, n, rk in ranked]
            of = sum(1 for _, n, _ in ranked if n > 0)
            you_row = next((e for e in entries if e["you"]), None)
            you = None
            if board == "friends" or (mine["global"] and adult(mine)):
                you = {"rank": you_row["rank"] if you_row else None, "reps": you_row["reps"] if you_row else st.week_reps([sub], start, end).get(sub, 0), "of": of}
                if board == "global" and you_row and you_row["rank"] and you_row["rank"] > GLOBAL_TOP:
                    pct = top_pct(you_row["rank"], of)
                    if pct is not None:
                        you["top_pct"] = pct
            if board == "global":
                top = entries[:GLOBAL_TOP]
                if you_row and you_row not in top:
                    top.append(you_row)
                entries = top
            return {"board": board, "week": {"start": start, "end": end}, "entries": entries, "you": you}
        return await signed_in(request, work)

    def league_board(sub: str) -> dict:
        """Your league this week: the badge row, your group of up to 30 ranked by steps, the promotion line, and how last
        week ended for you. Not in the leagues (not joined, under 18, hidden, suspended): the league ladder and no group."""
        start, end = week_bounds(clock())
        mine = st.profile(sub)
        joined = bool(mine["global"]) and may_join(mine)
        out: dict = {"board": "league", "week": {"start": start, "end": end}, "promote": PROMOTE, "size": COHORT_SIZE,
                     "leagues": list(LEAGUES), "entries": [], "you": None, "league": None, "last": None}
        if not joined:
            return out
        seat = st.join_week(sub, start)
        members = [x["account"] for x in st.q("SELECT c.account FROM social_cohort c JOIN social_profiles p ON p.account = c.account "
                                              "WHERE c.week = ? AND c.tier = ? AND c.cohort = ? AND p.global = 1 AND p.hidden = 0 "
                                              "AND p.suspended = 0 AND p.band = ?",
                                              (start, seat["tier"], seat["cohort"], ADULT))]
        reps = st.week_reps(members, start, end)
        names = {p: st.profile(p) for p in members}
        order = sorted(members, key=lambda p: (-reps.get(p, 0), names[p]["name"].lower(), names[p]["pid"]))
        ranked = rank([(p, reps.get(p, 0)) for p in order])
        out["entries"] = [card(names[p]) | {"rank": rk, "reps": n, "you": p == sub} for p, n, rk in ranked]
        you = next(e for e in out["entries"] if e["you"])
        out["you"] = {"rank": you["rank"], "reps": you["reps"], "of": len(members)}
        tier = int(seat["tier"])
        out["league"] = {"tier": tier, "name": LEAGUES[tier], "next": LEAGUES[tier + 1] if tier + 1 < len(LEAGUES) else None}
        lg = st.one("SELECT * FROM social_league WHERE account = ?", (sub,))
        if lg and lg["last_tier"] is not None:
            out["last"] = {"league": LEAGUES[int(lg["last_tier"])], "rank": lg["last_rank"], "moved_up": bool(lg["moved_up"])}
        return out

    # ---- your data -------------------------------------------------------------
    @r.get("/export")
    async def export(request: Request):
        """Everything social this server keeps about you (privacy: the right to see your data). Your messages with
        friends are both sides of your own chats; other people appear only as their public id and name."""
        def work(sub: str):
            mine = st.profile(sub)
            edges = st.q("SELECT * FROM social_edges WHERE a = ? OR b = ?", (sub, sub))
            people = {}
            for e in edges:
                other = e["b"] if e["a"] == sub else e["a"]
                p = st.profile(other)
                if p:
                    people[other] = card(p) | {"state": e["state"], "since": e["at"], "asked_by_you": e["asker"] == sub}
            chats = {}
            for other, p in people.items():
                a, b = pair(sub, other)
                rows = st.q("SELECT * FROM social_messages WHERE a = ? AND b = ? ORDER BY id", (a, b))
                if rows:
                    chats[p["id"]] = [msg(x, sub) for x in rows]
            blocked = st.q("SELECT p.pid, p.name, b.at FROM social_blocks b JOIN social_profiles p ON p.account = b.blocked WHERE b.blocker = ?", (sub,))
            activity = st.q("SELECT day, reps FROM social_activity WHERE account = ? ORDER BY day", (sub,))
            reports = st.q("SELECT reason, note, at FROM social_reports WHERE reporter = ?", (sub,))
            return {
                "profile": view(mine) | {"created_at": mine["created_at"]},
                "friends": list(people.values()),
                "chats": chats,
                "blocked": [{"id": x["pid"], "name": x["name"], "at": x["at"]} for x in blocked],
                "activity": [dict(x) for x in activity],
                "reports_you_filed": [dict(x) for x in reports],
                "kept": {"messages_days": KEEP_MESSAGES_S // 86400, "reports_days": KEEP_REPORTS_S // 86400},
            }
        return await signed_in(request, work)

    # ---- admin ---------------------------------------------------------------
    @r.get("/admin/reports")
    async def admin_reports(request: Request):
        if not admin_ok(request):
            return err(401, "unauthorized", "Admin token required.")

        def work():
            rows = st.q("SELECT r.*, t.pid AS target_pid, t.name AS target_name, t.suspended AS target_suspended FROM social_reports r "
                        "LEFT JOIN social_profiles t ON t.account = r.target WHERE r.closed = 0 ORDER BY r.id DESC LIMIT 200")
            return {"reports": [{"id": x["id"], "target": x["target_pid"], "target_name": x["target_name"], "reason": x["reason"],
                                 "note": x["note"], "context": json.loads(x["context"]), "at": x["at"],
                                 "target_suspended": bool(x["target_suspended"])} for x in rows]}
        return await db(work)

    @r.post("/admin/hide/{pid}")
    async def admin_hide(pid: str, request: Request):
        if not admin_ok(request):
            return err(401, "unauthorized", "Admin token required.")
        await db(lambda: st.q("UPDATE social_profiles SET hidden = 1 WHERE pid = ?", (pid,)))
        return {"ok": True}

    @r.post("/admin/suspend/{pid}")
    @r.delete("/admin/suspend/{pid}")
    async def admin_suspend(pid: str, request: Request):
        """POST suspends (no chat sending, no leagues, off the boards at once), DELETE lifts it. By public id."""
        if not admin_ok(request):
            return err(401, "unauthorized", "Admin token required.")
        on = request.method == "POST"
        if not await db(lambda: st.suspend(pid, on, week_bounds(clock())[0])):
            return err(404, "no_one", "No one has that id.")
        return {"ok": True, "suspended": on}

    return r, st


def supabase_adapter() -> Verifier | None:
    """The eng-proxy cloud's verifier (supabase_auth.py), wrapped so its errors map to ours. None when it isn't there."""
    try:
        import supabase_auth  # type: ignore[import-not-found]
    except ImportError:
        return None
    inner = supabase_auth.SupabaseVerifier.from_env()

    class Adapter:
        def verify(self, token: str) -> dict:
            try:
                claims = inner.verify(token)
            except supabase_auth.AuthUnavailable as e:
                raise Unavailable() from e
            except supabase_auth.BadAccessToken as e:
                raise BadToken() from e
            return claims

    return Adapter()

"""SQLite databases and SQL files as the checks read them (Dec 12, SQL lessons for data learners).

A SQL lesson's work lands in a database file (`shop.db`) and in the queries the learner writes (`report.sql`). Before
this reader a check on `shop.db` searched its raw pages: table names and text values were there by luck, numbers never
(SQLite stores them as binary), row counts never, and a deleted row's text stayed in the free pages, so "the row is
gone" could never pass. A check on `report.sql` saw the query but not what it returns.

view(path) writes each one out as text.

A database (.db .sqlite .sqlite3 .db3, checked by its "SQLite format 3" header):

    database shop.db: 3 tables, 1 view
    table albums: 2 rows
    albums columns: id INTEGER primary key, artist_id INTEGER, title TEXT not null, price REAL, year INTEGER
    albums foreign key: artist_id -> artists.id
    albums row 1: 1 | 1 | Abbey Road | 12.5 | 1969
    albums row 2: 2 | 2 | Kind of Blue | 9.99 | 1959
    view best_sellers: SELECT ...
    best_sellers row 1: The Beatles | 7
    index idx_sales_album on sales (album_id)

so a check can say `table sales: [1-9]\\d* rows`, `albums row \\d+: .*Abbey Road \\| 12\\.5`, `albums foreign key:
artist_id -> artists\\.id`. A table shows its first MAX_ROWS rows in rowid order.

A .sql file reads as its own text, then `# miyagi view` (app_files.scan_text), then what each statement returns when
run against the database next to it:

    results on shop.db
    query 1: SELECT title, price FROM albums ORDER BY price DESC LIMIT 5
    query 1 columns: title | price
    query 1 row 1: Abbey Road | 12.5
    query 1: 2 rows
    query 2: not run, only queries that read run here (UPDATE)

The database is the one the file `.open`s, else one named in the file, else the newest in the same folder. Nothing is
ever written: the connection is read-only (`mode=ro`), `PRAGMA query_only` is on, and an authorizer lets a statement
only read (no ATTACH, no PRAGMA, no writes), so an UPDATE / DELETE / CREATE is listed as "not run" and the database
view shows whether the learner ran it. Each file gets DEADLINE_S of SQLite time (a progress handler stops a runaway
query), MAX_STATEMENTS statements and MAX_ROWS rows per result.

Pure, stdlib only, never raises.
"""
from __future__ import annotations

import os
import re
import sqlite3
import time
from pathlib import Path
from urllib.parse import quote

DB_EXTS = (".db", ".sqlite", ".sqlite3", ".db3")
SQL_EXTS = (".sql",)
EXTS = DB_EXTS + SQL_EXTS
HEADER = b"SQLite format 3\x00"
MAX_TABLES = 40
MAX_ROWS = 20           # rows shown per table / per query result
MAX_STATEMENTS = 12     # statements of one .sql file run
MAX_COUNTED = 10_000    # result rows counted past the shown ones
MAX_CELL = 80           # characters of one value
MAX_VIEW = 60_000       # characters of the whole view
MAX_SQL_BYTES = 256 * 1024
DEADLINE_S = 2.0

_READ_ONLY = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION,
              getattr(sqlite3, "SQLITE_RECURSIVE", 33)}
_FIRST_WORD = re.compile(r"^\s*(?:--[^\n]*\n\s*|/\*.*?\*/\s*)*([A-Za-z]+)", re.S)
_OPEN = re.compile(r"^\s*\.open\s+(?:--\S+\s+)*['\"]?([^'\"\s]+)", re.M | re.I)
_DOT_CMD = re.compile(r"^\s*\.[A-Za-z].*$", re.M)  # sqlite3 shell commands (.headers on, .mode column)


def is_sqlite(path: str | os.PathLike) -> bool:
    return os.fspath(path).lower().endswith(EXTS)


def is_database(path: str | os.PathLike) -> bool:
    try:
        with open(path, "rb") as fh:
            return fh.read(len(HEADER)) == HEADER
    except OSError:
        return False


def _cell(v: object) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, bytes):
        return f"<blob {len(v)} bytes>"
    if isinstance(v, float):
        s = repr(v)
        return s[:-2] if s.endswith(".0") else s
    s = " ".join(str(v).split())
    return s if len(s) <= MAX_CELL else s[:MAX_CELL - 1] + "…"


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _connect(path: str) -> sqlite3.Connection | None:
    """A read-only connection that sees the learner's latest commits (WAL included); immutable as a fallback when the
    folder doesn't let a reader make the -shm file."""
    uri = "file:" + quote(os.path.abspath(path))
    for tail in ("?mode=ro", "?mode=ro&immutable=1"):
        con = None
        try:
            con = sqlite3.connect(uri + tail, uri=True, timeout=0.5, check_same_thread=False)
            con.execute("PRAGMA query_only = ON")
            con.execute("SELECT count(*) FROM sqlite_master").fetchone()
            return con
        except sqlite3.Error:
            if con is not None:
                con.close()
    return None


def _guard(con: sqlite3.Connection, deadline: float) -> None:
    con.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 2000)


def _read_only_authorizer(action: int, *_args: object) -> int:
    return sqlite3.SQLITE_OK if action in _READ_ONLY else sqlite3.SQLITE_DENY


def database_view(path: str | os.PathLike, *, deadline: float | None = None) -> str:
    """The database's tables, columns, keys, row counts and first rows, its views and indexes; "" when it is not a
    SQLite database or can't be opened."""
    p = os.fspath(path)
    if not os.path.isfile(p) or not is_database(p):
        return ""
    con = _connect(p)
    if con is None:
        return ""
    deadline = deadline or time.monotonic() + DEADLINE_S
    out: list[str] = []
    try:
        _guard(con, deadline)
        objs = con.execute("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' "
                           "ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 ELSE 2 END, name").fetchall()
        tables = [o for o in objs if o[0] == "table"]
        views = [o for o in objs if o[0] == "view"]
        out.append(f"database {os.path.basename(p)}: {len(tables)} table{'s' * (len(tables) != 1)}, "
                   f"{len(views)} view{'s' * (len(views) != 1)}")
        for _t, name, _tbl, _sql in tables[:MAX_TABLES]:
            out += _table_lines(con, name)
        for _t, name, _tbl, sql in views[:MAX_TABLES]:
            out.append(f"view {name}: {_cell(' '.join((sql or '').split()))}")
            out += _rows(con, f"SELECT * FROM {_q(name)}", name)
        for typ, name, tbl, _sql in objs:
            if typ == "index":
                try:
                    cols = [r[2] for r in con.execute(f"PRAGMA index_info({_q(name)})")]
                except sqlite3.Error:
                    cols = []
                out.append(f"index {name} on {tbl} ({', '.join(c for c in cols if c)})")
            elif typ == "trigger":
                out.append(f"trigger {name} on {tbl}")
        if len(tables) > MAX_TABLES:
            out.append(f"... {len(tables) - MAX_TABLES} more tables")
    except sqlite3.Error as e:
        out.append(f"(stopped reading: {e})")
    finally:
        con.close()
    return _cap("\n".join(out))


def _table_lines(con: sqlite3.Connection, name: str) -> list[str]:
    out: list[str] = []
    try:
        n = con.execute(f"SELECT count(*) FROM {_q(name)}").fetchone()[0]
        count = f"{n} row{'s' * (n != 1)}"
    except sqlite3.Error:
        count = "rows unknown"
    out.append(f"table {name}: {count}")
    try:
        cols = con.execute(f"PRAGMA table_info({_q(name)})").fetchall()
    except sqlite3.Error:
        cols = []
    if cols:
        parts = []
        for _cid, cname, ctype, notnull, default, pk in cols:
            s = f"{cname} {ctype}".strip()
            if pk:
                s += " primary key"
            if notnull:
                s += " not null"
            if default is not None:
                s += f" default {default}"
            parts.append(s)
        out.append(f"{name} columns: {', '.join(parts)}")
    try:
        for fk in con.execute(f"PRAGMA foreign_key_list({_q(name)})").fetchall():
            out.append(f"{name} foreign key: {fk[3]} -> {fk[2]}.{fk[4] or 'rowid'}")
    except sqlite3.Error:
        pass
    out += _rows(con, f"SELECT * FROM {_q(name)}", name)
    return out


def _rows(con: sqlite3.Connection, sql: str, prefix: str) -> list[str]:
    try:
        cur = con.execute(sql)
        rows = cur.fetchmany(MAX_ROWS)
    except sqlite3.Error as e:
        return [f"{prefix}: {e}"]
    return [f"{prefix} row {i}: {' | '.join(_cell(v) for v in r)}" for i, r in enumerate(rows, 1)]


# --------------------------------------------------------------------------- .sql files


def split_statements(text: str) -> list[str]:
    """The file's SQL statements, in order (sqlite3 shell dot-commands dropped). A semicolon inside a string, a quoted
    name or a comment doesn't end a statement (sqlite3.complete_statement decides)."""
    text = _DOT_CMD.sub("", text)
    out, buf = [], ""
    for ch in text:
        buf += ch
        if ch == ";" and sqlite3.complete_statement(buf):
            if _has_sql(buf):
                out.append(buf.strip())
            buf = ""
    if _has_sql(buf):
        out.append(buf.strip())
    return out


def _strip_comments(s: str) -> str:
    """The statement without its leading comments (for the "query N:" line only; strings are never touched)."""
    return re.sub(r"^(?:\s*(?:--[^\n]*(?:\n|$)|/\*.*?\*/))*", "", s, flags=re.S).strip()


def _has_sql(s: str) -> bool:
    s = re.sub(r"--[^\n]*|/\*.*?\*/", "", s, flags=re.S)
    return bool(s.strip(" \t\r\n;"))


def database_for(sql_path: str | os.PathLike, text: str | None = None) -> str | None:
    """The database a .sql file runs against: the one it `.open`s, else a database next to it that the file names,
    else the newest database next to it. None when there is none."""
    p = Path(sql_path)
    folder = p.parent
    if text is None:
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None
    if m := _OPEN.search(text):
        cand = (folder / m.group(1)).resolve()
        if cand.is_file() and is_database(cand) and folder.resolve() in cand.parents:
            return str(cand)
    try:
        dbs = [f for f in folder.iterdir() if f.is_file() and f.name.lower().endswith(DB_EXTS) and is_database(f)]
    except OSError:
        return None
    if not dbs:
        return None
    low = text.lower()
    named = [f for f in dbs if f.name.lower() in low]
    pick = named or dbs
    return str(max(pick, key=lambda f: (f.stat().st_mtime, f.name)))


def sql_view(path: str | os.PathLike) -> str:
    """What each statement of a .sql file returns against its database; "" when there is no database to run on."""
    p = Path(path)
    try:
        if not p.is_file() or p.stat().st_size > MAX_SQL_BYTES:
            return ""
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    db = database_for(p, text)
    if not db:  # no SQLite database next to it: a DuckDB one, else the learner's Postgres (off in tests)
        try:
            from server.checks import duckdb_db

            if duck := duckdb_db.database_for(p, text):
                return duckdb_db.sql_view(p, duck)
        except Exception:  # noqa: BLE001
            pass
        return _postgres_view(p)
    stmts = split_statements(text)
    if not stmts:
        return ""
    con = _connect(db)
    if con is None:
        return ""
    out = [f"results on {os.path.basename(db)}"]
    deadline = time.monotonic() + DEADLINE_S
    try:
        _guard(con, deadline)
        con.set_authorizer(_read_only_authorizer)
        for i, stmt in enumerate(stmts[:MAX_STATEMENTS], 1):
            out.append(f"query {i}: {_cell(' '.join(_strip_comments(stmt).split()))}")
            out += _run(con, stmt, i)
            if time.monotonic() > deadline:
                out.append("(stopped: the queries took too long)")
                break
        if len(stmts) > MAX_STATEMENTS:
            out.append(f"... {len(stmts) - MAX_STATEMENTS} more statements not run")
    finally:
        con.close()
    return _cap("\n".join(out))


def _postgres_view(p: Path) -> str:
    try:
        from server.workspace import postgres_state
    except Exception:  # noqa: BLE001
        return ""
    return postgres_state.sql_view(p)


def _run(con: sqlite3.Connection, stmt: str, i: int) -> list[str]:
    word = (m.group(1).upper() if (m := _FIRST_WORD.match(stmt)) else "")
    try:
        cur = con.execute(stmt)
    except sqlite3.DatabaseError as e:
        msg = str(e)
        if "not authorized" in msg or "readonly" in msg or "query_only" in msg:
            return [f"query {i}: not run, only queries that read run here ({word or 'not a query'})"]
        if "interrupted" in msg:
            return [f"query {i}: stopped, it took too long"]
        return [f"query {i}: error: {msg}"]
    except sqlite3.Warning as e:  # more than one statement in one piece
        return [f"query {i}: error: {e}"]
    if cur.description is None:
        return [f"query {i}: no result"]
    cols = [d[0] for d in cur.description]
    out = [f"query {i} columns: {' | '.join(cols)}"]
    try:
        rows = cur.fetchmany(MAX_ROWS + 1)
        more = 0
        if len(rows) > MAX_ROWS:
            rows = rows[:MAX_ROWS]
            more = 1 + len(cur.fetchmany(MAX_COUNTED))
    except sqlite3.Error as e:
        return out + [f"query {i}: error: {e}"]
    out += [f"query {i} row {n}: {' | '.join(_cell(v) for v in r)}" for n, r in enumerate(rows, 1)]
    total = len(rows) + more
    plus = "+" if more > MAX_COUNTED else ""
    out.append(f"query {i}: {total}{plus} row{'s' * (total != 1)}")
    return out


def _cap(s: str) -> str:
    return s if len(s) <= MAX_VIEW else s[:MAX_VIEW].rsplit("\n", 1)[0] + "\n... (cut)"


def view(path: str | os.PathLike) -> str:
    """The view app_files.scan_text reads: a database's contents, or a .sql file's results. Never raises."""
    try:
        p = os.fspath(path)
        if p.lower().endswith(SQL_EXTS):
            return sql_view(p)
        return database_view(p)
    except Exception:  # noqa: BLE001 - a broken file reads as before, never crashes a check
        return ""

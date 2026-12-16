"""PostgreSQL: what the learner's local database holds, and what their .sql files return (Dec 15, SQL lessons for data
learners who work in Postgres with pgAdmin, DBeaver or VS Code: Luke Barousse's SQL courses).

Unlike SQLite (server/checks/sqlite_db.py) a Postgres database is not a file in the lesson folder, so its state is a
live state file like docker-state.txt, written fresh before a check reads it:

    postgres-state.txt    refresh(path): the database's tables, columns, keys, row counts and first rows
    <query>.sql           sql_view(path): the file's statements run read-only (server/checks/sqlite_db.view hands a
                          .sql file here when no SQLite database sits next to it)

The text, one fact per line (the same shape as SQLite's view, so a lesson's checks read alike):

    postgres: connected, PostgreSQL 17.2, database sql_course
    database sql_course: 4 tables, 0 views
    table job_postings_fact: 787686 rows
    job_postings_fact columns: job_id integer primary key, company_id integer, job_title_short character varying, ...
    job_postings_fact foreign key: company_id -> company_dim.company_id
    job_postings_fact row 1: 4593 | 4593 | Data Analyst | ...

    results on postgres sql_course
    query 1: SELECT job_id, job_title FROM job_postings_fact ORDER BY salary_year_avg DESC LIMIT 10
    query 1 columns: job_id | job_title
    query 1 row 1: 226942 | Data Analyst
    query 1: 10 rows
    query 1 column job_id: no NULL, 10 distinct
    query 1 column job_location: no NULL, all Anywhere           (what a column holds, whatever the data:
    query 1 column salary_year_avg: no NULL, 10 distinct, descending   a query missing its WHERE reads differently)

How it connects: the `psql` the learner already has (Postgres.app, the EDB installer that ships pgAdmin, Homebrew:
setup.CATALOG["postgresql"]["paths"]), with the connection the learner saved in miyagi (connections.json "postgres":
host, port, user, password, database), else the PostgreSQL connection the learner made in VS Code's SQLTools
("sqltools.connections" in the lesson's .vscode/settings.json, then VS Code's user settings: the course's setup),
else libpq's own defaults (the local socket as this Mac's user, ~/.pgpass, PGHOST / PGUSER ...). The password goes in PGPASSWORD for that child only, never on the command line or in a log.

Read only, three times over: every session starts with default_transaction_read_only (PGOPTIONS), a query runs as
`DECLARE ... CURSOR FOR <query>` inside `BEGIN READ ONLY` (Postgres refuses a cursor over anything but a query, and
over a data-modifying WITH), and only SELECT / WITH / VALUES / TABLE statements are sent at all, one per message (a
semicolon outside quotes, read with and without backslash escapes, and it isn't sent). Functions with side
effects outside the transaction (pg_sleep, pg_terminate_backend, pg_read_file, lo_export, dblink, set_config ...) are
never sent. statement_timeout 2 s and lock_timeout 0.5 s per statement; 20 rows a result shown, 500 read for the column
summaries (MOVE counts the rest).

Off until the engine enables it (enable(), server/orchestrator/main.py via app_files.enable_all), like Docker's. Never
raises.
"""
from __future__ import annotations

import csv
import glob
import io
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

from server.config import safe_env

log = logging.getLogger(__name__)

STATE_FILE = "postgres-state.txt"
EVERY_S = 1.0
TIMEOUT_S = 8.0           # one psql process, wall clock
STATEMENT_MS = 2000
MAX_TABLES = 40
MAX_ROWS = 20
SUMMARY_ROWS = 500        # rows a query's column summaries read (MAX_ROWS of them shown)
MAX_STATEMENTS = 12
MAX_CELL = 80
MAX_VIEW = 60_000
MAX_SQL_BYTES = 256 * 1024
READ_WORDS = {"SELECT", "WITH", "VALUES", "TABLE"}
# side effects a read-only transaction doesn't stop (or that only waste the learner's time)
_UNSAFE_CALL = re.compile(
    r"\b(pg_sleep\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_read_file|"
    r"pg_read_binary_file|pg_ls_\w+|pg_stat_file|lo_import|lo_export|lo_\w+|dblink\w*|set_config|pg_advisory\w*|"
    r"pg_notify|txid_current|pg_switch_wal|pg_create_\w+|pg_drop_\w+|pg_file_\w+|nextval|setval|currval)\s*\(", re.I)
_DB_NAMED = re.compile(r"(?:\bCREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?|^\s*\\c(?:onnect)?\s+)\"?([A-Za-z_][\w$]*)",
                       re.I | re.M)
_NAME = re.compile(r"^[A-Za-z_][\w$]{0,62}$")

_on = False
_lock = threading.Lock()
_last: dict[str, float] = {}


def enable(on: bool = True) -> None:
    global _on
    _on = bool(on)


def enabled() -> bool:
    return _on


def reset() -> None:
    global _on
    _on = False
    with _lock:
        _last.clear()
    _sqltools_memo.clear()
    _lesson.clear()


# --------------------------------------------------------------------------- connecting

def psql_path() -> str | None:
    """The learner's psql: on PATH, else where the Postgres installers put it (newest first)."""
    if b := shutil.which("psql"):
        return b
    try:
        from server.workspace.setup import CATALOG

        pats = CATALOG.get("postgresql", {}).get("paths", ())
    except Exception:  # noqa: BLE001
        pats = ()
    for pat in pats:
        hits = sorted(glob.glob(pat), reverse=True)
        if hits:
            return hits[0]
    return None


def saved() -> dict:
    """The connection the learner saved in miyagi ({host, port, user, password, database}), else the PostgreSQL
    connection they made in VS Code's SQLTools (sqltools_connection), else {} (libpq's defaults)."""
    try:
        from server.workspace import connections

        c = connections.get("postgres") or {}
    except Exception:  # noqa: BLE001
        c = {}
    out = {k: str(v) for k, v in c.items() if k in ("host", "port", "user", "password", "database") and v}
    return out or sqltools_connection()


# the lesson folder the current read is for (refresh / sql_view set it): its .vscode/settings.json may hold SQLTools'
# connection (a workspace setting), and its .sql files name the database to prefer among the user's connections
_lesson: list[Path] = []  # nearest first: the .sql file's folder, then the lesson folder above it


def _jsonc(text: str):
    """VS Code's settings.json: JSON with // and /* */ comments and trailing commas. None when it doesn't parse."""
    out, i, n = [], 0, len(text)
    while i < n:
        ch = text[i]
        if ch == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
        else:
            out.append(ch)
            i += 1
    try:
        return json.loads(re.sub(r",(\s*[}\]])", r"\1", "".join(out)))
    except ValueError:
        return None


def _sqltools_files() -> list[Path]:
    from server.workspace import core

    files = [d / ".vscode" / "settings.json" for d in _lesson]
    user = core.vscode_user_settings()
    files.append(user)
    if not os.environ.get("MIYAGI_VSCODE_USER_SETTINGS"):  # Cursor and VS Code Insiders keep theirs beside Code's
        files += [user.parent.parent.parent / app / "User" / "settings.json" for app in ("Code - Insiders", "Cursor")]
    return files


_sqltools_memo: dict = {}


def sqltools_connection() -> dict:
    """_sqltools_connection, read at most once every 2 s per lesson folder (each psql run asks for it)."""
    key, now = "|".join(map(str, _lesson)), time.monotonic()
    hit = _sqltools_memo.get(key)
    if hit and now - hit[0] < 2.0:
        return dict(hit[1])
    got = _sqltools_connection()
    _sqltools_memo.clear()
    _sqltools_memo[key] = (now, got)
    return dict(got)


def _sqltools_connection() -> dict:
    """The PostgreSQL connection the learner saved in VS Code's SQLTools extension ("sqltools.connections" in the
    lesson folder's .vscode/settings.json, else their user settings), as {host, port, user, password?, database?,
    from: "sqltools"}: SQL courses (Luke Barousse's) connect VS Code to Postgres this way. When there are several,
    the one on a database the lesson's .sql files name, else the first. {} when there is none."""
    try:
        files = _sqltools_files()
    except Exception:  # noqa: BLE001
        return {}
    named = set(_lesson_db_names(_lesson[-1])) if _lesson else set()
    for f in files:
        try:
            if not f.is_file() or f.stat().st_size > 1_000_000:
                continue
            data = _jsonc(f.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            continue
        conns = data.get("sqltools.connections") if isinstance(data, dict) else None
        pg = [c for c in conns or [] if isinstance(c, dict) and str(c.get("driver") or "").lower() in
              ("postgresql", "pg", "postgres") and not c.get("connectString")]
        if not pg:
            continue
        c = next((c for c in pg if str(c.get("database") or "") in named), pg[0])
        out = {"host": c.get("server") or c.get("host"), "port": c.get("port"), "user": c.get("username"),
               "password": None if c.get("askForPassword") else c.get("password"), "database": c.get("database")}
        out = {k: str(v) for k, v in out.items() if v not in (None, "")}
        return {**out, "from": "sqltools"}
    return {}


def _env(db: str | None) -> dict[str, str]:
    c = saved()
    extra = {"PGCONNECT_TIMEOUT": "3", "PGAPPNAME": "miyagi",
             "PGOPTIONS": f"-c default_transaction_read_only=on -c statement_timeout={STATEMENT_MS} "
                          "-c lock_timeout=500 -c idle_in_transaction_session_timeout=10000",
             "PSQLRC": os.devnull, "PGCLIENTENCODING": "UTF8"}
    for key, var in (("host", "PGHOST"), ("port", "PGPORT"), ("user", "PGUSER"), ("password", "PGPASSWORD")):
        if c.get(key):
            extra[var] = c[key]
    if db:
        extra["PGDATABASE"] = db
    return safe_env(**extra)


def _psql(args: list[str], db: str | None, runner=subprocess.run) -> tuple[int, str, str]:
    """(exit code, stdout, stderr) of one psql run; (-1, "", reason) when psql isn't there or doesn't answer."""
    psql = psql_path()
    if not psql:
        return -1, "", "psql isn't installed"
    argv = [psql, "-X", "--no-password", "--csv", "-P", "null=NULL", "-v", "ON_ERROR_STOP=1", *args]
    try:
        r = runner(argv, capture_output=True, text=True, timeout=TIMEOUT_S, env=_env(db), stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return -1, "", "the database didn't answer in time"
    except OSError as e:
        return -1, "", str(e)
    return r.returncode, r.stdout or "", r.stderr or ""


_WHERE = re.compile(r'^connection to server (?:at "([^"]*)"(?: \([^)]*\))?, port (\d+)|on socket "([^"]*)") failed:\s*')


def _error(stderr: str) -> str:
    """psql's first error line, without its prefix, said the way a learner can act on (never a password: libpq
    doesn't print one)."""
    for ln in (stderr or "").splitlines():
        ln = ln.strip()
        for pre in ("psql: error: ", "ERROR:  ", "FATAL:  ", "ERROR: ", "FATAL: "):
            if ln.startswith(pre):
                return _friendly(ln[len(pre):].strip())
        if ln:
            return _friendly(ln)
    return "unknown error"


def _friendly(msg: str) -> str:
    where = ""
    if m := _WHERE.match(msg):
        where = f"{m.group(1)}:{m.group(2)}" if m.group(1) else "the local socket"
        msg = re.sub(r"^(?:FATAL|ERROR):\s+", "", msg[m.end():])
    low = msg.lower()
    if "connection refused" in low or "no such file or directory" in low:
        return (f"no PostgreSQL server answers on {where or 'this Mac'}: start it (Postgres.app, "
                "brew services start postgresql, or the PostgreSQL installer's server)")
    if "password authentication failed" in low:
        return f"{msg}: the saved password is wrong"
    if "no password supplied" in low:
        return "the server wants a password: save it in SQLTools' connection, miyagi, or ~/.pgpass"
    if m := re.match(r'role "([^"]+)" does not exist', msg):
        return f'the server has no user "{m.group(1)}" (connect as the user you made, often postgres)'
    return msg


def _rows(text: str) -> list[list[str]]:
    try:
        return list(csv.reader(io.StringIO(text)))
    except csv.Error:
        return []


def _cell(v: str) -> str:
    s = " ".join(str(v).split())
    return s if len(s) <= MAX_CELL else s[:MAX_CELL - 1] + "…"


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def databases(runner=subprocess.run) -> list[str] | None:
    code, out, _err = _psql(["-c", "SELECT datname FROM pg_database WHERE NOT datistemplate AND datallowconn "
                                   "ORDER BY datname"], saved().get("database") or "postgres", runner)
    if code != 0:
        return None
    return [r[0] for r in _rows(out)[1:] if r]


def _sql_files(folder: str | os.PathLike | None, cap: int = 60) -> list[Path]:
    """The .sql files in a folder and its subfolders one level down (sql_load/, project_sql/), at most `cap`."""
    if not folder:
        return []
    root = Path(folder)
    out: list[Path] = []
    try:
        entries = sorted(root.iterdir())
    except OSError:
        return out
    out += [f for f in entries if f.is_file() and f.suffix.lower() == ".sql"]
    for d in entries:
        if d.is_dir() and not d.name.startswith(".") and d.name not in ("node_modules", ".venv", "venv"):
            try:
                out += sorted(f for f in d.iterdir() if f.is_file() and f.suffix.lower() == ".sql")
            except OSError:
                continue
        if len(out) >= cap:
            break
    return out[:cap]


def _lesson_db_names(workdir: str | os.PathLike | None) -> list[str]:
    """The databases the lesson's .sql files create or \\connect to, in order."""
    named: list[str] = []
    for f in _sql_files(workdir):
        try:
            if f.stat().st_size <= MAX_SQL_BYTES:
                named += _DB_NAMED.findall(f.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            continue
    return named


def pick_database(workdir: str | os.PathLike | None = None, runner=subprocess.run) -> str | None:
    """The database the lesson works in: the one the learner saved in miyagi, else one the lesson's .sql files create
    or \\connect to, else SQLTools' (unless it is the default "postgres"), else the only one besides "postgres", else
    the default (None: libpq's default database)."""
    c = saved()
    if (db := c.get("database")) and c.get("from") != "sqltools":
        return db
    named = _lesson_db_names(workdir)
    have = databases(runner) or []
    for n in named:
        if n in have:
            return n
    if db and db != "postgres" and db in have:
        return db
    own = [d for d in have if d != "postgres"]
    return own[0] if len(own) == 1 else None


# --------------------------------------------------------------------------- the database's state

_CATALOG_SQL = """
SELECT json_build_object(
 'version', current_setting('server_version'), 'db', current_database(),
 'tables', COALESCE((SELECT json_agg(json_build_object('schema', n.nspname, 'name', c.relname, 'kind', c.relkind)
                     ORDER BY n.nspname <> 'public', n.nspname, c.relname)
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
             AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND NOT c.relispartition), '[]'),
 'columns', COALESCE((SELECT json_agg(json_build_object('schema', table_schema, 'table', table_name, 'name',
                      column_name, 'type', data_type, 'nullable', is_nullable, 'default', column_default)
                      ORDER BY table_schema, table_name, ordinal_position)
           FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog', 'information_schema')), '[]'),
 'keys', COALESCE((SELECT json_agg(json_build_object('schema', n.nspname, 'table', c.relname, 'type', k.contype,
                   'def', pg_get_constraintdef(k.oid)) ORDER BY n.nspname, c.relname, k.conname)
           FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE k.contype IN ('p', 'f') AND n.nspname NOT IN ('pg_catalog', 'information_schema')), '[]'),
 'indexes', COALESCE((SELECT json_agg(json_build_object('schema', schemaname, 'table', tablename, 'name', indexname)
                      ORDER BY schemaname, tablename, indexname)
           FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog', 'information_schema')), '[]'))
"""
_FK = re.compile(r"FOREIGN KEY \(([^)]*)\) REFERENCES ([\w.\"]+)\(([^)]*)\)")
_PK = re.compile(r"PRIMARY KEY \(([^)]*)\)")


def _label(schema: str, name: str) -> str:
    return name if schema == "public" else f"{schema}.{name}"


def snapshot(db: str | None, runner=subprocess.run) -> dict:
    """{ok, error?, version, db, tables: [{label, kind, count, columns, fks, rows}], indexes}."""
    code, out, err = _psql(["-t", "-A", "--no-align", "-c", _CATALOG_SQL], db, runner)
    if code != 0:
        return {"ok": False, "error": _error(err) if code > 0 else err, "db": db or ""}
    try:
        cat = json.loads(out.strip().splitlines()[-1] if out.strip() else "{}")
    except ValueError:
        return {"ok": False, "error": "couldn't read the database's tables", "db": db or ""}
    cols: dict[tuple[str, str], list[str]] = {}
    pks: dict[tuple[str, str], set[str]] = {}
    fks: dict[tuple[str, str], list[str]] = {}
    for k in cat.get("keys") or []:
        key = (k["schema"], k["table"])
        if k["type"] == "p" and (m := _PK.search(k["def"])):
            pks[key] = {c.strip().strip('"') for c in m.group(1).split(",")}
        elif k["type"] == "f" and (m := _FK.search(k["def"])):
            ref = m.group(2).replace('"', "")
            ref = ref[len("public."):] if ref.startswith("public.") else ref
            fks.setdefault(key, []).append(f"{m.group(1).replace(chr(34), '')} -> {ref}.{m.group(3).replace(chr(34), '')}")
    for c in cat.get("columns") or []:
        key = (c["schema"], c["table"])
        s = f"{c['name']} {c['type']}"
        if c["name"] in pks.get(key, ()):
            s += " primary key"
        elif c.get("nullable") == "NO":
            s += " not null"
        cols.setdefault(key, []).append(s)
    tables = [t for t in cat.get("tables") or []][:MAX_TABLES]
    # one psql run: every table's exact count and first rows, between markers (a slow count stops at the timeout)
    args: list[str] = []
    for i, t in enumerate(tables):
        rel = f"{_q(t['schema'])}.{_q(t['name'])}"
        args += ["-c", f"\\echo @@COUNT {i}", "-c", f"SELECT count(*) FROM {rel}",
                 "-c", f"\\echo @@ROWS {i}", "-c", f"SELECT * FROM {rel} LIMIT {MAX_ROWS}"]
    counts: dict[int, str] = {}
    rows: dict[int, list[list[str]]] = {}
    if args:
        _c, body, _e = _psql(["-v", "ON_ERROR_STOP=0", *args], db, runner)
        for part in re.split(r"^@@", body, flags=re.M)[1:]:
            head, _, rest = part.partition("\n")
            kind, _, idx = head.partition(" ")
            if not idx.isdigit():
                continue
            data = _rows(rest)
            if kind == "COUNT" and len(data) >= 2 and data[1]:
                counts[int(idx)] = data[1][0]
            elif kind == "ROWS" and data:
                rows[int(idx)] = data[1:]
    out_tables = []
    for i, t in enumerate(tables):
        key = (t["schema"], t["name"])
        out_tables.append({"label": _label(*key), "kind": "view" if t["kind"] in ("v", "m") else "table",
                           "count": counts.get(i), "columns": cols.get(key, []), "fks": fks.get(key, []),
                           "rows": rows.get(i, [])})
    idx = [f"{i['name']} on {_label(i['schema'], i['table'])}" for i in cat.get("indexes") or []
           if not i["name"].endswith("_pkey")]
    return {"ok": True, "version": cat.get("version", ""), "db": cat.get("db", db or ""), "tables": out_tables,
            "indexes": idx, "more": max(0, len(cat.get("tables") or []) - MAX_TABLES)}


def state_text(snap: dict | None) -> str:
    if not snap or not snap.get("ok"):
        why = (snap or {}).get("error") or "not set up"
        return f"postgres: not connected ({why})\n"
    t = [x for x in snap["tables"] if x["kind"] == "table"]
    v = [x for x in snap["tables"] if x["kind"] == "view"]
    out = [f"postgres: connected, PostgreSQL {snap['version']}, database {snap['db']}",
           f"database {snap['db']}: {len(t)} table{'s' * (len(t) != 1)}, {len(v)} view{'s' * (len(v) != 1)}"]
    for x in t + v:
        n = x["count"]
        count = "rows unknown" if n is None else f"{n} row{'s' * (n != '1')}"
        out.append(f"{x['kind']} {x['label']}: {count}")
        if x["columns"]:
            out.append(f"{x['label']} columns: {', '.join(x['columns'])}")
        out += [f"{x['label']} foreign key: {fk}" for fk in x["fks"]]
        out += [f"{x['label']} row {i}: {' | '.join(_cell(c) for c in r)}" for i, r in enumerate(x["rows"], 1)]
    out += [f"index {i}" for i in snap.get("indexes") or []]
    if snap.get("more"):
        out.append(f"... {snap['more']} more tables")
    text = "\n".join(out)
    return (text if len(text) <= MAX_VIEW else text[:MAX_VIEW].rsplit("\n", 1)[0] + "\n... (cut)") + "\n"


def is_state_file(rel: str) -> bool:
    return os.path.basename(str(rel or "").strip()).lower() == STATE_FILE


def refresh(path: str | os.PathLike, runner=subprocess.run) -> bool:
    """Bring <lesson>/postgres-state.txt up to date (at most once a second per file). False when off or not written."""
    if not _on:
        return False
    key = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if now - _last.get(key, -1e9) < EVERY_S:
            return False
        _last[key] = now
    try:
        p = Path(key)
        _lesson[:] = [p.parent]
        text = state_text(snapshot(pick_database(p.parent, runner), runner))
        if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
            return True
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, p)
        return True
    except Exception:  # noqa: BLE001  a check reads whatever is on disk
        log.exception("postgres state refresh failed")
        return False


# --------------------------------------------------------------------------- .sql files

def split_statements(text: str) -> list[str]:
    """The SQL statements of a Postgres script, in order: a semicolon inside '...', "...", $tag$...$tag$, a -- or
    /* */ comment doesn't end one; psql's backslash lines (\\c, \\copy, \\i) are dropped."""
    out: list[str] = []
    buf: list[str] = []
    i, n = 0, len(text)
    at_line_start = True
    while i < n:
        ch = text[i]
        if at_line_start and ch == "\\":  # a psql meta-command line
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        at_line_start = ch == "\n" or (at_line_start and ch in " \t")
        if ch == "-" and text.startswith("--", i):
            j = text.find("\n", i)
            j = n if j < 0 else j
            buf.append(text[i:j])
            i = j
            continue
        if ch == "/" and text.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if text.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif text.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            buf.append(text[i:j])
            i = j
            continue
        if ch in ("'", '"'):
            j = i + 1
            escapes = ch == "'" and _e_string(text, i)
            while j < n:
                if escapes and text[j] == "\\":
                    j += 2
                    continue
                if text[j] == ch:
                    if j + 1 < n and text[j + 1] == ch:
                        j += 2
                        continue
                    break
                j += 1
            buf.append(text[i:j + 1])
            i = j + 1
            continue
        if ch == "$" and (m := re.match(r"\$([A-Za-z_]\w*)?\$", text[i:])):
            tag = m.group(0)
            j = text.find(tag, i + len(tag))
            j = n if j < 0 else j + len(tag)
            buf.append(text[i:j])
            i = j
            continue
        if ch == ";":
            if _has_sql("".join(buf)):
                out.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    if _has_sql("".join(buf)):
        out.append("".join(buf).strip())
    return out


def _e_string(text: str, i: int) -> bool:
    """The quote at text[i] opens an E'...' string, where a backslash escapes the next character (E'it\\'s')."""
    return i > 0 and text[i - 1] in "Ee" and (i < 2 or not (text[i - 2].isalnum() or text[i - 2] in "_$"))


def _one_statement(stmt: str) -> bool:
    """No semicolon outside quotes and comments, read both with and without backslash escapes in '...' (a server
    with standard_conforming_strings off reads them so): what the splitter missed never reaches Postgres as a second
    statement (a COMMIT, then a write, in the same message)."""
    for backslash in (False, True):
        i, n = 0, len(stmt)
        while i < n:
            ch = stmt[i]
            if stmt.startswith("--", i):
                j = stmt.find("\n", i)
                i = n if j < 0 else j
            elif stmt.startswith("/*", i):
                depth, i = 1, i + 2
                while i < n and depth:
                    if stmt.startswith("/*", i):
                        depth, i = depth + 1, i + 2
                    elif stmt.startswith("*/", i):
                        depth, i = depth - 1, i + 2
                    else:
                        i += 1
            elif ch in ("'", '"'):
                j = i + 1
                while j < n:
                    if ch == "'" and (backslash or _e_string(stmt, i)) and stmt[j] == "\\":
                        j += 2
                        continue
                    if stmt[j] == ch:
                        if j + 1 < n and stmt[j + 1] == ch:
                            j += 2
                            continue
                        break
                    j += 1
                i = j + 1
            elif ch == "$" and (m := re.match(r"\$([A-Za-z_]\w*)?\$", stmt[i:])):
                j = stmt.find(m.group(0), i + len(m.group(0)))
                i = n if j < 0 else j + len(m.group(0))
            elif ch == ";":
                return False
            else:
                i += 1
    return True


def _strip_comments(s: str) -> str:
    return re.sub(r"^(?:\s*(?:--[^\n]*(?:\n|$)|/\*.*?\*/))*", "", s, flags=re.S).strip()


def _has_sql(s: str) -> bool:
    return bool(re.sub(r"--[^\n]*|/\*.*?\*/", "", s, flags=re.S).strip())


_STMT_START = re.compile(r"^(SELECT|WITH|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|VALUES|TABLE)\b", re.I)
_CONTINUES = {"UNION", "ALL", "INTERSECT", "EXCEPT", "AS", "INTO", "DISTINCT", ",", "(", ")"}


def soft_split(stmt: str) -> list[str]:
    """Queries written one after another with no semicolon between them (run one at a time by selecting them in VS
    Code / pgAdmin, as in many course files): split before a statement word at the start of a line, at bracket depth
    0, when the text before it doesn't continue into it (UNION, AS, a comma, a closing bracket as in WITH x AS (...)
    SELECT ...). Only used once Postgres has called the whole piece a syntax error."""
    clean = re.sub(r"--[^\n]*", lambda m: " " * len(m.group(0)), stmt)
    clean = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), clean, flags=re.S)
    clean = re.sub(r"'(?:[^']|'')*'", lambda m: re.sub(r"[^\n]", "x", m.group(0)), clean)
    cuts, depth, pos = [], 0, 0
    for ln in clean.splitlines(keepends=True):
        if pos and depth == 0 and _STMT_START.match(ln):
            before = clean[:pos].split()
            last = before[-1].upper() if before else ""
            if last and last not in _CONTINUES and not last.endswith((",", "(", ")")):
                cuts.append(pos)
        depth += ln.count("(") - ln.count(")")
        pos += len(ln)
    if not cuts:
        return [stmt]
    # each piece starts at its statement word; the comments above it stay with the piece before (never sent alone)
    bounds = [0, *cuts, len(stmt)]
    return [stmt[a:b].strip() for a, b in zip(bounds, bounds[1:]) if _has_sql(stmt[a:b])]


def _first_word(s: str) -> str:
    m = re.match(r"\(*\s*([A-Za-z]+)", _strip_comments(s))
    return m.group(1).upper() if m else ""


def _run_query(stmt: str, i: int, db: str | None, runner) -> list[str]:
    word = _first_word(stmt)
    if word not in READ_WORDS:
        return [f"query {i}: not run, only queries that read run here ({word or 'not a query'})"]
    if m := _UNSAFE_CALL.search(re.sub(r"'(?:[^']|'')*'", "''", stmt)):
        return [f"query {i}: not run, it calls {m.group(1)}"]
    if not _one_statement(stmt):
        return [f"query {i}: not run, it holds more than one statement (end each query with a semicolon)"]
    code, out, err = _psql(["-c", "BEGIN READ ONLY", "-c", f"DECLARE miyagi_q NO SCROLL CURSOR FOR {stmt}",
                            "-c", "\\echo @@ROWS", "-c", f"FETCH {SUMMARY_ROWS} FROM miyagi_q",
                            "-c", "\\echo @@MOVE", "-c", "MOVE FORWARD ALL IN miyagi_q", "-c", "ROLLBACK"], db, runner)
    if code != 0:
        msg = _error(err) if code > 0 else err
        if "statement timeout" in msg:
            return [f"query {i}: stopped, it took too long"]
        return [f"query {i}: error: {msg}"]
    body = out.split("@@ROWS\n", 1)[-1]
    data_text, _, move_text = body.partition("@@MOVE\n")
    data = _rows(data_text)
    if not data:
        return [f"query {i}: no result"]
    cols, got = data[0], data[1:]
    out_lines = [f"query {i} columns: {' | '.join(cols)}"]
    out_lines += [f"query {i} row {n}: {' | '.join(_cell(c) for c in r)}" for n, r in enumerate(got[:MAX_ROWS], 1)]
    m = re.search(r"^MOVE (\d+)", move_text, re.M)
    more = int(m.group(1)) if m else 0
    total = len(got) + more
    out_lines.append(f"query {i}: {total} row{'s' * (total != 1)}")
    if got:
        tail = f" (first {len(got)} rows)" if more else ""
        out_lines += [f"query {i} column {name}: {column_summary([r[k] if k < len(r) else '' for r in got])}{tail}"
                      for k, name in enumerate(cols)]
    return out_lines


_TIMESTAMP = re.compile(r"^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?(?:[+-]\d\d(?::?\d\d)?)?$")


def _sort_key(v: str):
    """A number or a date/time compares as one (None: neither, so no order is claimed: text collation is the server's)."""
    try:
        return (0, float(v))
    except ValueError:
        return (1, v) if _TIMESTAMP.match(v) else None


def column_summary(values: list[str]) -> str:
    """What a result column holds, for a check that holds whatever the data is: "no NULL" / "3 NULL", then "all
    Anywhere" (one value) or "10 distinct", then "descending" / "ascending" (numbers and dates, NULLs aside).
    A query that forgot its WHERE, IS NOT NULL or ORDER BY reads differently even when its first row is the same."""
    nulls = sum(v == "NULL" for v in values)
    vals = [v for v in values if v != "NULL"]
    parts = ["no NULL" if not nulls else f"{nulls} NULL"]
    distinct = set(vals)
    if len(distinct) == 1:
        parts.append(f"all {_cell(vals[0])}")
    elif distinct:
        parts.append(f"{len(distinct)} distinct")
    keys = [_sort_key(v) for v in vals]
    if len(distinct) > 1 and None not in keys and len({k[0] for k in keys}) == 1:
        pairs = list(zip(keys, keys[1:]))
        if all(a >= b for a, b in pairs):
            parts.append("descending")
        elif all(a <= b for a, b in pairs):
            parts.append("ascending")
    return ", ".join(parts)


def sql_view(path: str | os.PathLike, runner=subprocess.run) -> str:
    """What each statement of a .sql file returns against the learner's Postgres database; "" when off, or when the
    psql is missing; "results on postgres: not connected (why)" when the server can't be reached."""
    if not _on:
        return ""
    p = Path(path)
    try:
        if not p.is_file() or p.stat().st_size > MAX_SQL_BYTES:
            return ""
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    stmts = split_statements(text)
    if not stmts or not psql_path():
        return ""
    # a query in project_sql/ runs on the database sql_load/1_create_database.sql made: look one folder up too
    home = Path.home().resolve()
    up = p.parent.parent
    lesson = up if up.resolve() not in (home, Path("/")) and home in up.resolve().parents else p.parent
    _lesson[:] = [p.parent] if lesson == p.parent else [p.parent, lesson]
    db = pick_database(lesson, runner)
    if m := re.search(r"^\s*\\c(?:onnect)?\s+\"?([A-Za-z_][\w$]*)", text, re.M):  # the file says where it runs
        db = m.group(1)
    if db is not None and not _NAME.match(db):
        return ""
    probe = _psql(["-c", "SELECT 1"], db, runner)
    if probe[0] != 0:  # said in the view, so the tutor can tell the learner why no result shows
        why = _error(probe[2]) if probe[0] > 0 else probe[2]
        return f"results on postgres: not connected ({' '.join(why.split())[:300]})"
    out = [f"results on postgres {db or 'default database'}"]
    t0 = time.monotonic()
    queue, i = list(stmts), 0
    while queue and i < MAX_STATEMENTS:
        stmt = queue.pop(0)
        res = _run_query(stmt, i + 1, db, runner)
        if len(res) == 1 and "error: syntax error" in res[0] and len(parts := soft_split(stmt)) > 1:
            queue[:0] = parts  # queries with no semicolon between them: run each on its own
            continue
        i += 1
        out.append(f"query {i}: {_cell(' '.join(_strip_comments(stmt).split()))}")
        out += res
        if time.monotonic() - t0 > 3 * STATEMENT_MS / 1000:
            out.append("(stopped: the queries took too long)")
            break
    if queue:
        out.append(f"... {len(queue)} more statements not run")
    text_out = "\n".join(out)
    return text_out if len(text_out) <= MAX_VIEW else text_out[:MAX_VIEW].rsplit("\n", 1)[0] + "\n... (cut)"

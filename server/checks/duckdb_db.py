"""DuckDB databases and the .sql files run on them, as the checks read them (Dec 15: Luke Barousse's SQL for Data
Engineering course builds `dw_marts.duckdb` with the DuckDB CLI from VS Code's terminal).

A .duckdb file is binary, so a `file_contains` pattern found nothing in it. view(path) writes it out like SQLite's view
(server/checks/sqlite_db.py), so a lesson's checks read the same whichever database it uses:

    database dw_marts.duckdb: 4 tables, 1 view
    table job_postings_fact: 2000 rows
    job_postings_fact columns: job_id INTEGER primary key, company_id INTEGER, salary_year_avg DOUBLE
    job_postings_fact foreign key: company_id -> company_dim.company_id
    job_postings_fact row 1: 1 | 2 | Data Analyst | 51000.0

A .sql file with a DuckDB database next to it (and no SQLite one) reads as its text, then what each statement returns:

    results on dw_marts.duckdb
    query 1 columns: skills | demand_count
    query 1 row 1: sql | 1200
    query 1: 10 rows

Through the `duckdb` CLI the learner already has (Homebrew, the install script's ~/.duckdb/cli/latest, PATH): the
engine bundles no DuckDB. Read only, three ways: the file is opened `-readonly`; `enable_external_access` is off and
the configuration locked before any learner query (no other file, no network, no extension install, no COPY TO, no
ATTACH); and only SELECT / WITH / VALUES / TABLE / FROM statements are sent, each wrapped as a subquery for its first
MAX_ROWS rows and its count. A query that reads a CSV or a MotherDuck database (`md:`) fails here with DuckDB's own
message, which the view shows. A database another DuckDB process has open for writing can't be read until that
process ends ("open in another program").

Pure in the sense of the other readers: never raises, never writes.
"""
from __future__ import annotations

import csv
import io
import os
import re
import shutil
import subprocess
from pathlib import Path

DB_EXTS = (".duckdb", ".ddb")
MAGIC = b"DUCK"  # at offset 8
MAX_TABLES = 40
MAX_ROWS = 20
MAX_STATEMENTS = 12
MAX_CELL = 80
MAX_VIEW = 60_000
MAX_SQL_BYTES = 256 * 1024
TIMEOUT_S = 6.0
READ_WORDS = {"SELECT", "WITH", "VALUES", "TABLE", "FROM"}
_LOCK = ["SET enable_external_access = false", "SET lock_configuration = true"]
_PATHS = ("/opt/homebrew/bin/duckdb", "/usr/local/bin/duckdb", "~/.duckdb/cli/latest/duckdb")


def duckdb_path() -> str | None:
    if b := shutil.which("duckdb"):
        return b
    for p in _PATHS:
        p = os.path.expanduser(p)
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


def is_database(path: str | os.PathLike) -> bool:
    try:
        with open(path, "rb") as fh:
            head = fh.read(12)
    except OSError:
        return False
    return head[8:12] == MAGIC


def claims(path: str | os.PathLike) -> bool:
    """app_files: a .duckdb / .ddb file, or a .db that is DuckDB inside (SQLite's reader takes the rest)."""
    p = os.fspath(path).lower()
    return p.endswith(DB_EXTS) or (p.endswith(".db") and is_database(path))


def _cell(v: str) -> str:
    s = " ".join(str(v).split())
    return s if len(s) <= MAX_CELL else s[:MAX_CELL - 1] + "…"


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _env() -> dict[str, str]:
    from server.config import safe_env

    env = safe_env()
    env.pop("AI_AGENT", None)  # DuckDB 2's CLI changes its output for agents
    env.pop("motherduck_token", None)
    env.pop("MOTHERDUCK_TOKEN", None)
    return env


def _run(db: str, commands: list[str], runner=subprocess.run) -> tuple[int, str, str]:
    exe = duckdb_path()
    if not exe:
        return -1, "", "the duckdb command isn't installed"
    argv = [exe, "-readonly", "-csv", "-nullvalue", "NULL", db]
    for c in [*_LOCK, *commands]:
        argv += ["-c", c]
    try:
        r = runner(argv, capture_output=True, text=True, timeout=TIMEOUT_S, env=_env(), stdin=subprocess.DEVNULL,
                   cwd=os.path.dirname(db) or None)
    except subprocess.TimeoutExpired:
        return -1, "", "it took too long"
    except OSError as e:
        return -1, "", str(e)
    return r.returncode, r.stdout or "", r.stderr or ""


def _error(err: str) -> str:
    for ln in (err or "").splitlines():
        ln = ln.strip()
        if ln and not ln.startswith("duckdb agent mode"):
            if "Could not set lock" in ln or "Conflicting lock" in ln:
                return "the database is open in another program (close DuckDB there, then check again)"
            return ln
    return "unknown error"


def _sections(out: str) -> dict[str, list[list[str]]]:
    """The CLI output split at its `.print @@<key>` markers, each part as CSV rows."""
    res: dict[str, list[list[str]]] = {}
    for part in re.split(r"^@@", out, flags=re.M)[1:]:
        head, _, rest = part.partition("\n")
        try:
            res[head.strip()] = list(csv.reader(io.StringIO(rest)))
        except csv.Error:
            res[head.strip()] = []
    return res


def _list(v: str) -> list[str]:
    v = (v or "").strip()
    if v.startswith("[") and v.endswith("]"):
        v = v[1:-1]
    return [x.strip().strip("'\"") for x in v.split(",") if x.strip()]


def database_view(path: str | os.PathLike, runner=subprocess.run) -> str:
    p = os.path.abspath(os.fspath(path))
    if not os.path.isfile(p) or not is_database(p):
        return ""
    code, out, err = _run(p, [
        ".print @@T",
        "SELECT * FROM (SELECT schema_name AS s, table_name AS t, 'table' AS kind FROM duckdb_tables() WHERE "
        "database_name = current_database() AND NOT internal UNION ALL SELECT schema_name, view_name, 'view' FROM "
        "duckdb_views() WHERE database_name = current_database() AND NOT internal) ORDER BY kind, s <> 'main', s, t",
        ".print @@C",
        "SELECT schema_name, table_name, column_name, data_type, is_nullable FROM duckdb_columns() WHERE database_name "
        "= current_database() AND NOT internal ORDER BY schema_name, table_name, column_index",
        ".print @@K",
        "SELECT schema_name, table_name, constraint_type, constraint_column_names, referenced_table, "
        "referenced_column_names FROM duckdb_constraints() WHERE database_name = current_database() "
        "AND constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')",
        ".print @@I",
        "SELECT index_name, schema_name, table_name FROM duckdb_indexes() WHERE database_name = current_database()",
    ], runner)
    name = os.path.basename(p)
    if code != 0:
        return f"database {name}: can't be read ({_error(err) if code > 0 else err})"
    sec = _sections(out)
    objs = [r for r in sec.get("T", [])[1:] if len(r) == 3]
    pk: dict[tuple[str, str], set[str]] = {}
    fks: dict[tuple[str, str], list[str]] = {}
    for r in sec.get("K", [])[1:]:
        if len(r) < 6:
            continue
        key = (r[0], r[1])
        if r[2] == "PRIMARY KEY":
            pk[key] = set(_list(r[3]))
        else:
            fks.setdefault(key, []).append(f"{', '.join(_list(r[3]))} -> {r[4]}.{', '.join(_list(r[5]))}")
    cols: dict[tuple[str, str], list[str]] = {}
    for r in sec.get("C", [])[1:]:
        if len(r) < 5:
            continue
        key = (r[0], r[1])
        s = f"{r[2]} {r[3]}"
        if r[2] in pk.get(key, ()):
            s += " primary key"
        elif r[4] == "false":
            s += " not null"
        cols.setdefault(key, []).append(s)
    label = lambda sch, t: t if sch == "main" else f"{sch}.{t}"  # noqa: E731
    shown = objs[:MAX_TABLES]
    cmds: list[str] = []
    for i, (sch, t, _k) in enumerate(shown):
        rel = f"{_q(sch)}.{_q(t)}"
        cmds += [f".print @@N{i}", f"SELECT count(*) FROM {rel}", f".print @@R{i}", f"FROM {rel} LIMIT {MAX_ROWS}"]
    rows: dict[str, list[list[str]]] = {}
    if cmds:
        _c, out2, _e = _run(p, cmds, runner)
        rows = _sections(out2)
    tables = [o for o in shown if o[2] == "table"]
    views = [o for o in shown if o[2] == "view"]
    lines = [f"database {name}: {len(tables)} table{'s' * (len(tables) != 1)}, "
             f"{len(views)} view{'s' * (len(views) != 1)}"]
    for i, (sch, t, kind) in enumerate(shown):
        lab = label(sch, t)
        n = rows.get(f"N{i}", [])
        count = n[1][0] if len(n) >= 2 and n[1] else None
        lines.append(f"{kind} {lab}: " + ("rows unknown" if count is None else f"{count} row{'s' * (count != '1')}"))
        if c := cols.get((sch, t)):
            lines.append(f"{lab} columns: {', '.join(c)}")
        lines += [f"{lab} foreign key: {fk}" for fk in fks.get((sch, t), [])]
        lines += [f"{lab} row {j}: {' | '.join(_cell(x) for x in r)}"
                  for j, r in enumerate(rows.get(f"R{i}", [])[1:], 1)]
    lines += [f"index {r[0]} on {label(r[1], r[2])}" for r in sec.get("I", [])[1:] if len(r) >= 3]
    if len(objs) > MAX_TABLES:
        lines.append(f"... {len(objs) - MAX_TABLES} more tables")
    text = "\n".join(lines)
    return text if len(text) <= MAX_VIEW else text[:MAX_VIEW].rsplit("\n", 1)[0] + "\n... (cut)"


def database_for(sql_path: str | os.PathLike, text: str) -> str | None:
    """The DuckDB database a .sql file runs on: one it names (`duckdb dw_marts.duckdb -c ".read ..."` in a comment,
    or ATTACH '<file>.duckdb'), else the newest DuckDB database in its folder."""
    folder = Path(sql_path).parent
    try:
        dbs = [f for f in folder.iterdir() if f.is_file() and claims(f) and is_database(f)]
    except OSError:
        return None
    if not dbs:
        return None
    low = text.lower()
    named = [f for f in dbs if f.name.lower() in low]
    return str(max(named or dbs, key=lambda f: (f.stat().st_mtime, f.name)))


def _first_word(s: str) -> str:
    from server.checks.sqlite_db import _strip_comments

    m = re.match(r"\(*\s*([A-Za-z]+)", _strip_comments(s))
    return m.group(1).upper() if m else ""


def sql_view(path: str | os.PathLike, db: str, runner=subprocess.run) -> str:
    """Each statement of a .sql file run read-only on the DuckDB database `db`."""
    from server.checks.sqlite_db import _strip_comments, split_statements

    p = Path(path)
    try:
        if not p.is_file() or p.stat().st_size > MAX_SQL_BYTES:
            return ""
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    stmts = split_statements(text)
    if not stmts or not duckdb_path():
        return ""
    out = [f"results on {os.path.basename(db)}"]
    for i, stmt in enumerate(stmts[:MAX_STATEMENTS], 1):
        out.append(f"query {i}: {_cell(' '.join(_strip_comments(stmt).split()))}")
        word = _first_word(stmt)
        if word not in READ_WORDS:
            out.append(f"query {i}: not run, only queries that read run here ({word or 'not a query'})")
            continue
        body = stmt.rstrip().rstrip(";")
        code, res, err = _run(db, [".print @@R", f"SELECT * FROM ({body}) LIMIT {MAX_ROWS}",
                                   ".print @@N", f"SELECT count(*) FROM ({body})"], runner)
        if code != 0 and "@@N" not in res:
            msg = _error(err) if code > 0 else err
            out.append(f"query {i}: stopped, it took too long" if msg == "it took too long" else f"query {i}: error: {msg}")
            continue
        sec = _sections(res)
        data = sec.get("R", [])
        if not data:
            out.append(f"query {i}: no result")
            continue
        out.append(f"query {i} columns: {' | '.join(data[0])}")
        out += [f"query {i} row {n}: {' | '.join(_cell(c) for c in r)}" for n, r in enumerate(data[1:], 1)]
        n = sec.get("N", [])
        total = n[1][0] if len(n) >= 2 and n[1] else str(len(data) - 1)
        out.append(f"query {i}: {total} row{'s' * (total != '1')}")
    if len(stmts) > MAX_STATEMENTS:
        out.append(f"... {len(stmts) - MAX_STATEMENTS} more statements not run")
    text_out = "\n".join(out)
    return text_out if len(text_out) <= MAX_VIEW else text_out[:MAX_VIEW].rsplit("\n", 1)[0] + "\n... (cut)"


def view(path: str | os.PathLike) -> str:
    """app_files' view of a DuckDB database. Never raises."""
    try:
        return database_view(path)
    except Exception:  # noqa: BLE001
        return ""

"""server.workspace.postgres_state: the learner's local Postgres read for the checks, never written.

The pure parts run everywhere. The rest runs against a real server: a throwaway cluster this test starts with the
machine's initdb (skipped when there is none, or as root), or an existing one named by MIYAGI_TEST_PG
("host:port:user:password", a scratch server: the tests create and drop the database miyagi_pg_test)."""
from __future__ import annotations

import glob
import os
import shutil
import socket
import subprocess
import time
from pathlib import Path

import pytest

from server.checks import app_files
from server.checks.evaluator import RunContext, evaluate_check, read_for_scan
from server.workspace import connections
from server.workspace import postgres_state as pg

DB = "miyagi_pg_test"


# --------------------------------------------------------------------------- pure parts

def test_split_statements_quotes_dollars_comments_and_meta_lines():
    sql = ("\\c sql_course\n-- a ; in a comment\nSELECT 'a;b', \"we;ird\" FROM t;\n"
           "CREATE FUNCTION f() RETURNS int AS $$ SELECT 1; $$ LANGUAGE sql;\n"
           "/* block ; /* nested ; */ */ SELECT 2;\n\\copy t FROM 'x.csv'\nSELECT 3")
    got = pg.split_statements(sql)
    assert len(got) == 4
    assert got[0].endswith("SELECT 'a;b', \"we;ird\" FROM t") and "$$ SELECT 1; $$" in got[1]
    assert got[2].endswith("SELECT 2") and got[3] == "SELECT 3"


def test_soft_split_queries_with_no_semicolons():
    """Course files hold one query after another, run by selecting each in VS Code."""
    text = ("/* companies */\nSELECT company_id\nFROM company_dim\nWHERE company_id IN (\n    SELECT company_id\n"
            "    FROM jobs\n)\nORDER BY name ASC\n\n/* most jobs */\n\nWITH c AS (\n    SELECT 1 AS n\n)\n\n"
            "SELECT * FROM c\n\n-- jan\nSELECT a FROM jan\n\nUNION ALL\n\nSELECT a FROM feb\n")
    parts = pg.soft_split(text)
    assert len(parts) == 3
    assert parts[0].startswith("/* companies */") and parts[0].rstrip().endswith("/* most jobs */")
    assert parts[1].startswith("WITH c AS") and "SELECT * FROM c" in parts[1]  # a CTE stays whole
    assert parts[2].startswith("SELECT a FROM jan") and "UNION ALL" in parts[2] and parts[2].endswith("feb")
    assert pg.soft_split("CREATE TABLE x AS\nSELECT 1") == ["CREATE TABLE x AS\nSELECT 1"]


def test_unsafe_calls_and_statement_words():
    for q in ("SELECT pg_sleep(10)", "select pg_terminate_backend(1)", "SELECT pg_read_file('/etc/passwd')",
              "SELECT lo_export(1, '/tmp/x')", "SELECT set_config('a', 'b', false)", "SELECT nextval('s')"):
        assert pg._run_query(q, 1, None, runner=None)[0].startswith("query 1: not run, it calls"), q
    assert pg._run_query("SELECT 'pg_sleep(1)'", 1, None, runner=lambda *a, **k: _done(2, "", "x")) != \
        ["query 1: not run, it calls pg_sleep"]  # inside a string it's text
    for q, w in (("UPDATE t SET a = 1", "UPDATE"), ("DROP TABLE t", "DROP"), ("COPY t FROM '/x'", "COPY"),
                 ("EXPLAIN ANALYZE DELETE FROM t", "EXPLAIN")):
        assert pg._run_query(q, 2, None, runner=None) == [f"query 2: not run, only queries that read run here ({w})"]


def _done(code, out, err):
    return subprocess.CompletedProcess([], code, out, err)


def test_password_goes_in_the_env_never_the_argv(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path))
    monkeypatch.setattr(pg, "psql_path", lambda: "/usr/bin/psql")
    connections.set_("postgres", {"host": "localhost", "port": "5432", "user": "postgres", "password": "s3cret",
                                  "database": "sql_course"})
    seen = []

    def runner(argv, **kw):
        seen.append((argv, kw["env"]))
        return _done(0, "datname\nsql_course\n", "")

    assert pg.pick_database(tmp_path, runner) == "sql_course"  # the saved database wins, no query needed
    pg.databases(runner)
    argv, env = seen[-1]
    assert "s3cret" not in " ".join(argv)
    assert env["PGPASSWORD"] == "s3cret" and env["PGUSER"] == "postgres" and env["PGDATABASE"] == "sql_course"
    assert "default_transaction_read_only=on" in env["PGOPTIONS"] and "statement_timeout=" in env["PGOPTIONS"]
    assert env["PSQLRC"] == os.devnull and "ANTHROPIC_API_KEY" not in env


def test_pick_database_from_the_lesson_files(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    monkeypatch.setattr(pg, "psql_path", lambda: "/usr/bin/psql")
    (tmp_path / "sql_load").mkdir()
    (tmp_path / "sql_load" / "1_create_database.sql").write_text("CREATE DATABASE sql_course;\n")
    runner = lambda argv, **kw: _done(0, "datname\nother\npostgres\nsql_course\n", "")  # noqa: E731
    assert pg.pick_database(tmp_path, runner) == "sql_course"
    assert pg.pick_database(tmp_path / "empty", lambda argv, **kw: _done(0, "datname\npostgres\nshop\n", "")) == "shop"
    assert pg.pick_database(None, lambda argv, **kw: _done(0, "datname\npostgres\na\nb\n", "")) is None


def test_not_connected_says_why_and_off_writes_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(pg, "psql_path", lambda: None)
    assert pg.state_text(pg.snapshot(None)) == "postgres: not connected (psql isn't installed)\n"
    pg.reset()
    assert pg.refresh(tmp_path / pg.STATE_FILE) is False and not (tmp_path / pg.STATE_FILE).exists()
    (tmp_path / "q.sql").write_text("SELECT 1;")
    assert pg.sql_view(tmp_path / "q.sql") == ""  # off: the file reads as its text
    assert read_for_scan(tmp_path / "q.sql") == "SELECT 1;"
    assert app_files.is_state_file("postgres-state.txt")


def test_e_strings_split_like_postgres_and_one_statement_per_message():
    """E'\\'' is one quote in Postgres: a splitter that ends the string there let "COMMIT; BEGIN READ WRITE; UPDATE"
    reach the server in the same message as the read-only cursor (Dec 16)."""
    sql = "SELECT E'\\'' ; COMMIT; BEGIN READ WRITE; UPDATE t SET a = 99; COMMIT; SELECT '';"
    assert pg.split_statements(sql) == ["SELECT E'\\''", "COMMIT", "BEGIN READ WRITE", "UPDATE t SET a = 99", "COMMIT",
                                        "SELECT ''"]
    assert pg.split_statements("SELECT 'a\\'; SELECT 2") == ["SELECT 'a\\'", "SELECT 2"]  # plain '' strings: no escapes
    for one in ("SELECT 'a;b'", "SELECT $x$;$x$", "SELECT 1 -- ;", 'SELECT "a;" FROM t', "SELECT /* ; */ 1"):
        assert pg._one_statement(one), one
    for two in ("SELECT 1; COMMIT", "SELECT 'x\\'; COMMIT; --'"):  # the second: a server reading backslashes
        assert not pg._one_statement(two), two
        assert pg._run_query(two, 3, None, runner=None) == [
            "query 3: not run, it holds more than one statement (end each query with a semicolon)"]


def test_column_summary_tells_a_wrong_result_from_a_right_one():
    assert pg.column_summary(["Anywhere"] * 3) == "no NULL, all Anywhere"
    assert pg.column_summary(["Anywhere", "Boston", "NULL"]) == "1 NULL, 2 distinct"
    assert pg.column_summary(["650000.0", "336500", "255829.5"]) == "no NULL, 3 distinct, descending"
    assert pg.column_summary(["1", "2", "2", "10"]) == "no NULL, 3 distinct, ascending"  # as numbers, not text
    assert pg.column_summary(["2023-02-01 10:00:00", "2023-01-05 09:00:00"]) == "no NULL, 2 distinct, descending"
    assert pg.column_summary(["b", "a"]) == "no NULL, 2 distinct"  # text order is the server's collation: not claimed
    assert pg.column_summary(["3", "1", "2"]) == "no NULL, 3 distinct"
    assert pg.column_summary([""]) == "no NULL, all "


def test_errors_say_what_to_do():
    assert pg._error('psql: error: connection to server at "localhost" (::1), port 5432 failed: Connection refused\n'
                     '\tIs the server running on that host and accepting TCP/IP connections?').startswith(
        "no PostgreSQL server answers on localhost:5432: start it")
    assert pg._error('psql: error: connection to server on socket "/tmp/.s.PGSQL.5432" failed: No such file or '
                     'directory').startswith("no PostgreSQL server answers on the local socket")
    assert pg._error('psql: error: connection to server at "127.0.0.1", port 5432 failed: FATAL:  password '
                     'authentication failed for user "postgres"') == \
        'password authentication failed for user "postgres": the saved password is wrong'
    assert pg._error('psql: error: connection to server on socket "/tmp/.s.PGSQL.5432" failed: FATAL:  role "luke" '
                     'does not exist').startswith('the server has no user "luke"')
    assert pg._error("ERROR:  relation \"jobs\" does not exist\nLINE 1: ...") == 'relation "jobs" does not exist'


SQLTOOLS = """{
  // user settings: JSON with comments
  "editor.fontSize": 14,
  "sqltools.connections": [
    {"driver": "SQLite", "name": "shop", "database": "/x/shop.db"},
    {"previewLimit": 50, "server": "localhost", "port": 5432, "driver": "PostgreSQL", "name": "other",
     "database": "postgres", "username": "postgres", "password": "pw1"},
    {"server": "localhost", "port": 5433, "driver": "PostgreSQL", "name": "course", /* the course's */
     "database": "sql_course", "username": "postgres", "askForPassword": true, "password": "ignored"},
  ],
}"""


def test_sqltools_connection_from_vs_code_settings(tmp_path, monkeypatch):
    """Luke Barousse's SQL course connects VS Code to Postgres with SQLTools: with nothing saved in miyagi, that is
    the connection (the one on the database the lesson's files name), and a password it asks for is never used."""
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    user = tmp_path / "user-settings.json"
    user.write_text(SQLTOOLS)
    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(user))
    pg.reset()
    assert pg.saved() == {"host": "localhost", "port": "5432", "user": "postgres", "password": "pw1",
                          "database": "postgres", "from": "sqltools"}  # no lesson: the first Postgres one
    lesson = tmp_path / "lesson"
    (lesson / "sql_load").mkdir(parents=True)
    (lesson / "sql_load" / "1_create_database.sql").write_text("CREATE DATABASE sql_course;\n")
    pg._lesson[:] = [lesson]
    pg._sqltools_memo.clear()
    assert pg.saved() == {"host": "localhost", "port": "5433", "user": "postgres", "database": "sql_course",
                          "from": "sqltools"}
    env = pg._env("sql_course")
    assert env["PGPORT"] == "5433" and env["PGUSER"] == "postgres" and "PGPASSWORD" not in env
    (lesson / ".vscode").mkdir()
    (lesson / ".vscode" / "settings.json").write_text('{"sqltools.connections": [{"driver": "PostgreSQL", '
                                                     '"server": "db.local", "username": "me", "password": "pw2"}]}')
    pg._sqltools_memo.clear()
    assert pg.saved()["host"] == "db.local" and pg.saved()["password"] == "pw2"  # the workspace's wins
    connections.set_("postgres", {"host": "h", "user": "u", "database": "d"})
    assert pg.saved() == {"host": "h", "user": "u", "database": "d"}  # saved in miyagi wins over both
    pg.reset()
    assert pg._jsonc("{") is None and pg._jsonc('{"a": "//not a comment", }') == {"a": "//not a comment"}


# --------------------------------------------------------------------------- a real server

def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    """(host, port, user, password) of a Postgres to test against, with a fresh database DB."""
    given = os.environ.get("MIYAGI_TEST_PG")
    proc_dir = None
    if given:
        host, port, user, password = given.split(":", 3)
    else:
        initdb = shutil.which("initdb") or next(iter(sorted(glob.glob("/usr/lib/postgresql/*/bin/initdb"),
                                                             reverse=True)), None) \
            or next(iter(sorted(glob.glob("/opt/homebrew/opt/postgresql@*/bin/initdb"), reverse=True)), None)
        if not initdb or not shutil.which("psql") or (hasattr(os, "geteuid") and os.geteuid() == 0):
            pytest.skip("no Postgres to test against (initdb + psql, not as root)")
        bindir = Path(initdb).parent
        proc_dir = tmp_path_factory.mktemp("pg")
        data, sock = proc_dir / "data", proc_dir / "s"
        sock.mkdir()
        host, port, user, password = "127.0.0.1", str(_free_port()), "postgres", "pw"
        pwfile = proc_dir / "pw"
        pwfile.write_text(password)
        subprocess.run([str(initdb), "-D", str(data), "-U", user, "--auth=md5", f"--pwfile={pwfile}"],
                       check=True, capture_output=True)
        subprocess.run([str(bindir / "pg_ctl"), "-D", str(data), "-l", str(proc_dir / "log"), "-w", "-o",
                        f"-p {port} -k {sock} -c listen_addresses=127.0.0.1", "start"], check=True,
                       capture_output=True)
    env = {**os.environ, "PGHOST": host, "PGPORT": port, "PGUSER": user, "PGPASSWORD": password}

    def psql(db, sql):
        subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql], env=env, check=True,
                       capture_output=True)

    psql("postgres", f"DROP DATABASE IF EXISTS {DB}")
    psql("postgres", f"CREATE DATABASE {DB}")
    psql(DB, """
        CREATE TABLE company_dim (company_id INT PRIMARY KEY, name TEXT);
        CREATE TABLE job_postings_fact (job_id INT PRIMARY KEY, company_id INT REFERENCES company_dim(company_id),
            job_title_short VARCHAR(255), job_location TEXT, salary_year_avg NUMERIC);
        CREATE INDEX idx_company_id ON job_postings_fact (company_id);
        CREATE VIEW remote AS SELECT * FROM job_postings_fact WHERE job_location = 'Anywhere';
        INSERT INTO company_dim VALUES (1, 'Mantys'), (2, 'Meta');
        INSERT INTO job_postings_fact SELECT i, 1 + i % 2, CASE WHEN i % 2 = 0 THEN 'Data Analyst'
            ELSE 'Data Scientist' END, CASE WHEN i % 3 = 0 THEN 'Anywhere' ELSE 'Boston' END,
            CASE WHEN i % 5 = 0 THEN NULL ELSE 50000 + i * 1000 END FROM generate_series(1, 60) i;
    """)
    yield host, port, user, password, psql
    try:
        psql("postgres", f"DROP DATABASE IF EXISTS {DB}")
    finally:
        if proc_dir:
            subprocess.run([str(Path(initdb).parent / "pg_ctl"), "-D", str(proc_dir / "data"), "-m", "immediate",
                            "stop"], capture_output=True)


@pytest.fixture
def connected(server, tmp_path, monkeypatch):
    host, port, user, password, psql = server
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(tmp_path / "no-user-settings.json"))
    connections.set_("postgres", {"host": host, "port": port, "user": user, "password": password, "database": DB})
    pg.reset()
    pg.enable()
    yield tmp_path, psql
    pg.reset()


def test_state_file(connected):
    lesson, _psql = connected
    assert app_files.refresh_state("postgres-state.txt", str(lesson / "postgres-state.txt")) is None
    v = (lesson / "postgres-state.txt").read_text()
    assert v.startswith("postgres: connected, PostgreSQL ") and f", database {DB}\n" in v
    assert f"database {DB}: 2 tables, 1 view" in v
    assert "table job_postings_fact: 60 rows" in v and "table company_dim: 2 rows" in v
    assert ("job_postings_fact columns: job_id integer primary key, company_id integer, job_title_short character "
            "varying, job_location text, salary_year_avg numeric") in v
    assert "job_postings_fact foreign key: company_id -> company_dim.company_id" in v
    assert "company_dim row 1: 1 | Mantys" in v and "job_postings_fact row 5: 5 | 2 | Data Scientist | Boston | NULL" in v
    assert "view remote: 20 rows" in v and "index idx_company_id on job_postings_fact" in v
    ctx = RunContext(workdir=str(lesson))
    chk = {"id": "c", "type": "file_contains", "label": "x", "file": "postgres-state.txt",
           "pattern": r"^table job_postings_fact: [1-9]\d* rows"}
    pg.reset()  # read what refresh wrote (the evaluator refreshes only while enabled)
    assert evaluate_check(chk, ctx)["status"] == "pass"


def test_sql_file_results_read_only(connected):
    lesson, psql = connected
    q = lesson / "project_sql" / "1_top_paying_jobs.sql"
    q.parent.mkdir()
    q.write_text("/* top paying */\nSELECT job_id, name AS company_name, salary_year_avg\nFROM job_postings_fact\n"
                 "LEFT JOIN company_dim USING (company_id)\nWHERE job_location = 'Anywhere' AND salary_year_avg IS "
                 "NOT NULL\nORDER BY salary_year_avg DESC\nLIMIT 3;\n"
                 "UPDATE job_postings_fact SET salary_year_avg = 0;\n"
                 "WITH d AS (DELETE FROM company_dim RETURNING *) SELECT * FROM d;\n"
                 "SELECT job_id FROM job_postings_fact;\n"
                 "SELECT nope FROM job_postings_fact;\n")
    v = read_for_scan(q)
    assert f"results on postgres {DB}" in v
    assert "query 1 columns: job_id | company_name | salary_year_avg" in v
    assert "query 1 row 1: 57 | Meta | 107000" in v and "query 1: 3 rows" in v
    assert "query 2: not run, only queries that read run here (UPDATE)" in v
    assert "query 3: error: DECLARE CURSOR must not contain data-modifying statements in WITH" in v
    assert f"query 4 row {pg.MAX_ROWS}: {pg.MAX_ROWS}" in v and f"query 4 row {pg.MAX_ROWS + 1}" not in v
    assert "query 4: 60 rows" in v  # counted past the rows shown
    assert 'query 5: error: column "nope" does not exist' in v
    out = subprocess.run(["psql", "-X", "-tA", "-d", DB, "-c", "SELECT count(*), min(salary_year_avg) FROM "
                          "job_postings_fact JOIN company_dim USING (company_id)"],
                         env={**os.environ, "PGHOST": connections.get("postgres")["host"],
                              "PGPORT": connections.get("postgres")["port"], "PGUSER": connections.get("postgres")["user"],
                              "PGPASSWORD": connections.get("postgres")["password"]},
                         capture_output=True, text=True).stdout.strip()
    assert out == "60|51000"  # nothing changed: every row still there, no salary set to 0


def test_queries_with_no_semicolons(connected):
    lesson, _psql = connected
    q = lesson / "4_subqueries_CTE.sql"
    q.write_text("SELECT company_id\nFROM company_dim\nORDER BY company_id\n\n/* most jobs */\n\n"
                 "WITH c AS (\n    SELECT company_id, COUNT(*) AS total FROM job_postings_fact GROUP BY company_id\n)\n\n"
                 "SELECT name, total\nFROM company_dim JOIN c USING (company_id)\nORDER BY total DESC, name\n")
    v = pg.sql_view(q)
    assert "query 1 columns: company_id" in v and "query 1: 2 rows" in v
    assert "query 2: WITH c AS" in v and "query 2 row 1: Mantys | 30" in v and "query 2: 2 rows" in v


def test_runaway_query_stops(connected, monkeypatch):
    lesson, _psql = connected
    monkeypatch.setattr(pg, "STATEMENT_MS", 300)
    q = lesson / "slow.sql"
    q.write_text("SELECT count(*) FROM generate_series(1, 1000000000);")
    t = time.monotonic()
    assert "query 1: stopped, it took too long" in pg.sql_view(q)
    assert time.monotonic() - t < 5


def test_wrong_password_reads_not_connected(connected, tmp_path):
    lesson, _psql = connected
    c = connections.get("postgres")
    connections.set_("postgres", {**c, "password": "n0t-it"})
    snap = pg.snapshot(DB)
    assert not snap["ok"] and "password authentication failed" in pg.state_text(snap)
    assert "n0t-it" not in pg.state_text(snap)
    (lesson / "q.sql").write_text("SELECT 1;")
    assert pg.sql_view(lesson / "q.sql") == ('results on postgres: not connected (password authentication failed for '
                                             f'user "{c["user"]}": the saved password is wrong)')  # the tutor can say why


def test_result_summaries_and_a_write_smuggled_after_a_quote(connected):
    lesson, psql = connected
    q = lesson / "q.sql"
    q.write_text("SELECT job_id, job_location, salary_year_avg FROM job_postings_fact WHERE job_location = 'Anywhere'"
                 " AND salary_year_avg IS NOT NULL ORDER BY salary_year_avg DESC LIMIT 5;\n"
                 "SELECT job_id, job_location FROM job_postings_fact ORDER BY salary_year_avg DESC NULLS LAST LIMIT 5;\n"
                 "SELECT E'\\'' ; COMMIT; BEGIN READ WRITE; DELETE FROM company_dim; COMMIT; SELECT '';\n")
    v = pg.sql_view(q)
    assert "query 1 column job_location: no NULL, all Anywhere" in v
    assert "query 1 column salary_year_avg: no NULL, 5 distinct, descending" in v
    assert "query 2 column job_location: no NULL, 2 distinct" in v  # forgot the WHERE: reads differently
    assert "not run, only queries that read run here (DELETE)" in v and "(COMMIT)" in v
    c = connections.get("postgres")
    out = subprocess.run(["psql", "-X", "-tA", "-d", DB, "-c", "SELECT count(*) FROM company_dim"],
                         env={**os.environ, "PGHOST": c["host"], "PGPORT": c["port"], "PGUSER": c["user"],
                              "PGPASSWORD": c["password"]}, capture_output=True, text=True).stdout.strip()
    assert out == "2"


def test_sqltools_connection_reaches_the_server(server, tmp_path, monkeypatch):
    host, port, user, password, _psql = server
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "dot"))
    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(tmp_path / "none.json"))
    (tmp_path / ".vscode").mkdir()
    (tmp_path / ".vscode" / "settings.json").write_text(
        '{"sqltools.connections": [{"driver": "PostgreSQL", "server": "%s", "port": %s, "username": "%s", '
        '"password": "%s", "database": "%s"}]}' % (host, port, user, password, DB))
    pg.reset()
    pg.enable()
    try:
        assert pg.refresh(tmp_path / pg.STATE_FILE)
        assert (tmp_path / pg.STATE_FILE).read_text().startswith("postgres: connected")
        assert f"database {DB}: 2 tables" in (tmp_path / pg.STATE_FILE).read_text()
    finally:
        pg.reset()

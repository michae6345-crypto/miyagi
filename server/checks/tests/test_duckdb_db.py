"""server.checks.duckdb_db: DuckDB databases and their .sql files read for the checks, through the duckdb CLI, read only.

The real-CLI tests need `duckdb` on PATH (Homebrew on a Mac; `pip install duckdb-cli` elsewhere) and skip without it."""
from __future__ import annotations

import subprocess

import pytest

from server.checks import app_files, duckdb_db
from server.checks.evaluator import RunContext, evaluate_check, read_for_scan

DUCK_HEADER = b"\x00" * 8 + b"DUCK" + b"\x00" * 100

SCHEMA = """
CREATE TABLE company_dim(company_id INTEGER PRIMARY KEY, name VARCHAR);
CREATE TABLE job_postings_fact(job_id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES company_dim(company_id),
    job_title_short VARCHAR, salary_year_avg DOUBLE);
CREATE VIEW well_paid AS SELECT * FROM job_postings_fact WHERE salary_year_avg > 150000;
INSERT INTO company_dim VALUES (1, 'Mantys'), (2, 'Meta');
INSERT INTO job_postings_fact SELECT i, 1 + i % 2, CASE WHEN i % 2 = 0 THEN 'Data Engineer' ELSE 'Data Analyst' END,
    CASE WHEN i % 5 = 0 THEN NULL ELSE 100000 + i * 1000 END FROM range(1, 61) t(i);
"""


def test_claims_by_extension_and_magic(tmp_path):
    db = tmp_path / "jobs.db"
    db.write_bytes(DUCK_HEADER)
    assert duckdb_db.claims(db) and app_files.reader_for(db)[0] == "duckdb"
    sq = tmp_path / "shop.db"
    sq.write_bytes(b"SQLite format 3\x00" + b"\x00" * 100)
    assert app_files.reader_for(sq)[0] == "sqlite"
    assert app_files.reader_for("dw_marts.duckdb")[0] == "duckdb"


def test_no_cli_reads_as_before(tmp_path, monkeypatch):
    monkeypatch.setattr(duckdb_db, "duckdb_path", lambda: None)
    db = tmp_path / "dw.duckdb"
    db.write_bytes(DUCK_HEADER)
    assert "the duckdb command isn't installed" in duckdb_db.view(db)
    (tmp_path / "q.sql").write_text("SELECT 1;")
    assert read_for_scan(tmp_path / "q.sql") == "SELECT 1;"


def test_every_learner_query_runs_after_the_lock(tmp_path, monkeypatch):
    """The argv: -readonly, external access off and the configuration locked before anything of the learner's."""
    monkeypatch.setattr(duckdb_db, "duckdb_path", lambda: "/usr/local/bin/duckdb")
    db = tmp_path / "dw.duckdb"
    db.write_bytes(DUCK_HEADER)
    (tmp_path / "q.sql").write_text(".read other.sql\nSELECT 1 AS one;\nCOPY t TO 'x.csv';\nATTACH 'y.duckdb';\n")
    seen = []

    def runner(argv, **kw):
        seen.append(argv)
        assert "AI_AGENT" not in kw["env"] and "ANTHROPIC_API_KEY" not in kw["env"]
        return subprocess.CompletedProcess(argv, 0, "@@R\none\n1\n@@N\ncount_star()\n1\n", "")

    v = duckdb_db.sql_view(tmp_path / "q.sql", str(db), runner)
    assert "query 1 row 1: 1" in v and "query 1: 1 row" in v
    assert "query 2: not run, only queries that read run here (COPY)" in v
    assert "query 3: not run, only queries that read run here (ATTACH)" in v
    assert len(seen) == 1  # only the SELECT reached duckdb
    argv = seen[0]
    assert argv[1] == "-readonly" and str(db) in argv
    cmds = [argv[i + 1] for i, a in enumerate(argv) if a == "-c"]
    assert cmds[:2] == ["SET enable_external_access = false", "SET lock_configuration = true"]
    assert ".read other.sql" not in " ".join(cmds)


# --------------------------------------------------------------------------- the real CLI

needs_cli = pytest.mark.skipif(duckdb_db.duckdb_path() is None, reason="duckdb CLI not installed")


@pytest.fixture
def dw(tmp_path):
    db = tmp_path / "dw_marts.duckdb"
    r = subprocess.run([duckdb_db.duckdb_path(), str(db), "-c", SCHEMA], capture_output=True, text=True,
                       env=duckdb_db._env())
    assert r.returncode == 0, r.stderr
    return db


@needs_cli
def test_database_view(dw):
    v = read_for_scan(dw)
    assert v.startswith("database dw_marts.duckdb: 2 tables, 1 view")
    assert "table job_postings_fact: 60 rows" in v and "table company_dim: 2 rows" in v
    assert ("job_postings_fact columns: job_id INTEGER primary key, company_id INTEGER, job_title_short VARCHAR, "
            "salary_year_avg DOUBLE") in v
    assert "job_postings_fact foreign key: company_id -> company_dim.company_id" in v
    assert "company_dim row 2: 2 | Meta" in v and "job_postings_fact row 5: 5 | 2 | Data Analyst | NULL" in v
    assert "view well_paid: 8 rows" in v  # 151k..160k, minus the NULL every fifth
    chk = {"id": "c", "type": "file_contains", "label": "x", "file": "dw_marts.duckdb",
           "pattern": r"^table job_postings_fact: [1-9]\d* rows"}
    assert evaluate_check(chk, RunContext(workdir=str(dw.parent)))["status"] == "pass"


@needs_cli
def test_sql_file_results_and_nothing_written(dw):
    before = dw.read_bytes()
    q = dw.parent / "01_top_paying.sql"
    q.write_text("-- duckdb dw_marts.duckdb -c \".read 01_top_paying.sql\"\n"
                 "SELECT job_id, name, salary_year_avg FROM job_postings_fact JOIN company_dim USING (company_id)\n"
                 "WHERE salary_year_avg IS NOT NULL ORDER BY salary_year_avg DESC LIMIT 3;\n"
                 "FROM job_postings_fact;\n"
                 "DELETE FROM job_postings_fact;\n"
                 "SELECT * FROM read_csv('/etc/passwd');\n"
                 "SELECT nope FROM company_dim;\n")
    v = read_for_scan(q)
    assert "results on dw_marts.duckdb" in v
    assert "query 1 columns: job_id | name | salary_year_avg" in v
    assert "query 1 row 1: 59 | Meta | 159000.0" in v and "query 1: 3 rows" in v
    assert f"query 2 row {duckdb_db.MAX_ROWS}:" in v and f"query 2 row {duckdb_db.MAX_ROWS + 1}:" not in v
    assert "query 2: 60 rows" in v  # FROM-first DuckDB syntax, counted past the rows shown
    assert "query 3: not run, only queries that read run here (DELETE)" in v
    assert "query 4: error:" in v and "disabled by configuration" in v  # no other file
    assert "query 5: error:" in v and "nope" in v
    assert dw.read_bytes() == before

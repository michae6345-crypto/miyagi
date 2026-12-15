"""server.checks.sqlite_db: SQL lessons' databases and queries read as text for the checks, never written."""
from __future__ import annotations

import sqlite3
import time

from server.checks import app_files, sqlite_db
from server.checks.evaluator import RunContext, evaluate_check, read_for_scan

SHOP = """
CREATE TABLE artists(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE albums(id INTEGER PRIMARY KEY, artist_id INTEGER REFERENCES artists(id), title TEXT, price REAL,
                    year INTEGER);
CREATE TABLE sales(id INTEGER PRIMARY KEY, album_id INTEGER REFERENCES albums(id), copies INTEGER);
CREATE INDEX idx_sales_album ON sales(album_id);
CREATE VIEW best AS SELECT a.title, s.copies FROM albums a JOIN sales s ON s.album_id = a.id ORDER BY s.copies DESC;
INSERT INTO artists(name) VALUES ('The Beatles'), ('Miles Davis');
INSERT INTO albums(artist_id, title, price, year) VALUES (1, 'Abbey Road', 12.5, 1969), (2, 'Kind of Blue', 9.99, 1959);
INSERT INTO sales(album_id, copies) VALUES (1, 7), (2, 3);
"""


def make_shop(folder, name="shop.db", script=SHOP):
    p = folder / name
    con = sqlite3.connect(p)
    con.executescript(script)
    con.commit()
    con.close()
    return p


def check(folder, file, pattern, kind="file_contains"):
    return evaluate_check({"id": "c", "type": kind, "label": "x", "file": file, "pattern": pattern},
                          RunContext(workdir=str(folder)))["status"]


def test_registered():
    assert app_files.reader_for("shop.db")[0] == "sqlite"
    assert app_files.reader_for("data/app.sqlite3")[0] == "sqlite"
    assert app_files.reader_for("report.sql")[0] == "sqlite"


def test_database_view(tmp_path):
    db = make_shop(tmp_path)
    v = read_for_scan(db)
    assert v.startswith("database shop.db: 3 tables, 1 view")
    assert "table albums: 2 rows" in v
    assert "albums columns: id INTEGER primary key, artist_id INTEGER, title TEXT, price REAL, year INTEGER" in v
    assert "artists columns: id INTEGER primary key, name TEXT not null" in v
    assert "albums foreign key: artist_id -> artists.id" in v
    assert "albums row 2: 2 | 2 | Kind of Blue | 9.99 | 1959" in v
    assert "best row 1: Abbey Road | 7" in v
    assert "index idx_sales_album on sales (album_id)" in v
    assert "SQLite format" not in v  # never the raw pages


def test_checks_on_numbers_counts_and_deleted_rows(tmp_path):
    db = make_shop(tmp_path)
    # numbers are binary in the file: before this reader a price could never be found
    assert check(tmp_path, "shop.db", r"albums row \d+: .*Kind of Blue \| 9\.99") == "pass"
    assert check(tmp_path, "shop.db", r"table sales: [1-9]\d* rows") == "pass"
    con = sqlite3.connect(db)
    con.execute("DELETE FROM albums WHERE year < 1960")
    con.commit()
    con.close()
    # the deleted row's text can stay in SQLite's free pages (unless SQLite was built with secure_delete, as on some
    # Linux builds); either way the view shows only what's in the table
    assert check(tmp_path, "shop.db", r"Kind of Blue") == "fail"
    assert check(tmp_path, "shop.db", r"table albums: 1 row\b") == "pass"


def test_wal_commits_are_seen(tmp_path):
    p = tmp_path / "wal.db"
    con = sqlite3.connect(p)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("CREATE TABLE t(x)")
    con.execute("INSERT INTO t VALUES (42)")
    con.commit()  # in the -wal file, not checkpointed while this connection stays open
    try:
        assert "t row 1: 42" in sqlite_db.view(p)
    finally:
        con.close()


def test_sql_results(tmp_path):
    make_shop(tmp_path)
    (tmp_path / "report.sql").write_text(
        ".headers on\n.mode column\n-- best sellers; a ; in a comment\n"
        "SELECT a.title, s.copies FROM albums a JOIN sales s ON s.album_id = a.id ORDER BY s.copies DESC;\n"
        "SELECT 'semi;colon' AS t;\n"
        "SELECT nope FROM albums;\n")
    v = read_for_scan(tmp_path / "report.sql")
    assert v.startswith(".headers on")  # the file's own text first, so a pattern on the query still matches
    assert "results on shop.db" in v
    assert "query 1: SELECT a.title, s.copies FROM albums a JOIN" in v
    assert "query 1 columns: title | copies" in v
    assert "query 1 row 1: Abbey Road | 7" in v and "query 1 row 2: Kind of Blue | 3" in v
    assert "query 1: 2 rows" in v
    assert "query 2 row 1: semi;colon" in v
    assert "query 3: error: no such column: nope" in v
    assert check(tmp_path, "report.sql", r"query 1 row 1: Abbey Road \| 7") == "pass"
    assert check(tmp_path, "report.sql", r"JOIN") == "pass"


def test_sql_never_writes(tmp_path):
    db = make_shop(tmp_path)
    before = db.read_bytes()
    (tmp_path / "markdown.sql").write_text(
        "UPDATE albums SET price = price - 2 WHERE year < 1980;\n"
        "DELETE FROM sales;\n"
        "CREATE TABLE x(y);\n"
        "ATTACH 'other.db' AS o;\n"
        "PRAGMA journal_mode=WAL;\n"
        "SELECT count(*) FROM sales;\n")
    v = sqlite_db.view(tmp_path / "markdown.sql")
    for i, word in enumerate(["UPDATE", "DELETE", "CREATE", "ATTACH", "PRAGMA"], 1):
        assert f"query {i}: not run, only queries that read run here ({word})" in v
    assert "query 6 row 1: 2" in v
    assert db.read_bytes() == before
    assert not (tmp_path / "other.db").exists()


def test_which_database(tmp_path):
    make_shop(tmp_path, "old.db")
    time.sleep(0.01)
    make_shop(tmp_path, "new.db", "CREATE TABLE t(x); INSERT INTO t VALUES ('new');")
    sql = tmp_path / "q.sql"
    sql.write_text("SELECT * FROM t;")
    assert sqlite_db.database_for(sql).endswith("new.db")  # the newest
    sql.write_text("-- runs on old.db\nSELECT count(*) FROM albums;")
    assert sqlite_db.database_for(sql).endswith("old.db")  # the one the file names
    sql.write_text(".open old.db\nSELECT 1;")
    assert sqlite_db.database_for(sql).endswith("old.db")
    sql.write_text(".open ../elsewhere.db\nSELECT * FROM t;")
    assert sqlite_db.database_for(sql).endswith("new.db")  # never outside the folder


def test_long_results_are_cut_and_counted(tmp_path):
    make_shop(tmp_path, "n.db", "CREATE TABLE n(i); WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c "
                                "WHERE i < 500) INSERT INTO n SELECT i FROM c;")
    (tmp_path / "all.sql").write_text("SELECT i FROM n;")
    v = sqlite_db.view(tmp_path / "all.sql")
    assert f"query 1 row {sqlite_db.MAX_ROWS}: {sqlite_db.MAX_ROWS}" in v
    assert f"query 1 row {sqlite_db.MAX_ROWS + 1}:" not in v
    assert "query 1: 500 rows" in v
    assert "table n: 500 rows" in sqlite_db.view(tmp_path / "n.db")


def test_runaway_query_stops(tmp_path, monkeypatch):
    make_shop(tmp_path)
    monkeypatch.setattr(sqlite_db, "DEADLINE_S", 0.2)
    (tmp_path / "slow.sql").write_text("WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c) "
                                       "SELECT count(*) FROM c;")
    t = time.monotonic()
    v = sqlite_db.view(tmp_path / "slow.sql")
    assert time.monotonic() - t < 3
    assert "query 1: stopped, it took too long" in v


def test_not_sqlite_reads_as_before(tmp_path):
    thumbs = tmp_path / "Thumbs.db"
    thumbs.write_bytes(b"\xd0\xcf\x11\xe0 not sqlite \x00 binary")
    assert app_files.scan_text(thumbs) is None
    (tmp_path / "schema.sql").write_text("CREATE TABLE t(x);")  # no database next to it: the text alone
    assert read_for_scan(tmp_path / "schema.sql") == "CREATE TABLE t(x);"
    empty = tmp_path / "new.db"
    empty.write_bytes(b"")
    assert sqlite_db.view(empty) == ""

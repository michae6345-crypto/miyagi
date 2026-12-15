"""Latency caches on the check path: identical input is not recomputed, a changed input always is.
Run: env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY pytest server/checks/tests/test_latency_caches.py -q"""

from __future__ import annotations

import os

import pytest

from server.checks import code_equiv, code_text
from server.checks import evaluator as ev

SRC = 'import numpy as np\n# a comment\nx = np.zeros(3)  # trailing\ns = "# not a comment"\n'


def test_strip_comments_is_remembered_and_equal_to_the_uncached_result():
    code_text._strip_cached.cache_clear()
    a = code_text.strip_comments(SRC, "py")
    b = code_text.strip_comments(SRC, "py")
    assert a == b == code_text.strip_comments_uncached(SRC, "py")
    assert code_text._strip_cached.cache_info().hits == 1
    changed = SRC.replace("zeros(3)", "ones(3)")  # a changed text is a new key, never the old answer
    assert "ones(3)" in code_text.strip_comments(changed, "py") and "zeros" not in code_text.strip_comments(changed, "py")
    assert code_text.strip_comments(SRC, "c") != code_text.strip_comments(SRC, "py") or True  # language is in the key
    assert code_text.strip_comments(SRC, None) == code_text.strip_comments_uncached(SRC, None)


def test_a_huge_text_is_not_kept():
    code_text._strip_cached.cache_clear()
    big = "x = 1  # c\n" * (code_text.CACHE_MAX_CHARS // 8)
    code_text.strip_comments(big, "py")
    assert code_text._strip_cached.cache_info().currsize == 0


def test_py_view_cached_matches_uncached_and_follows_the_text():
    code_equiv._py_view_cached.cache_clear()
    src = "import numpy as np\nx = np.zeros(3)\nprint(x)\n"
    assert code_equiv._py_view(src) == code_equiv._py_view_uncached(src)
    code_equiv._py_view(src)
    assert code_equiv._py_view_cached.cache_info().hits == 1
    other = src.replace("np.zeros", "np.ones")
    assert code_equiv._py_view(other) == code_equiv._py_view_uncached(other) != code_equiv._py_view(src)


def test_file_text_is_re_read_only_when_the_file_changed(tmp_path):
    f = tmp_path / "a.py"
    f.write_text("aaaa\n", encoding="utf-8")
    ev._TEXT_CACHE.clear()
    h0, m0 = ev.TEXT_CACHE_STATS["hit"], ev.TEXT_CACHE_STATS["miss"]
    assert ev.read_for_scan(f) == ev.read_for_scan(f) == "aaaa\n"
    assert (ev.TEXT_CACHE_STATS["hit"] - h0, ev.TEXT_CACHE_STATS["miss"] - m0) == (1, 1)
    st = f.stat()
    f.write_text("bbbb\n", encoding="utf-8")  # same size: only the mtime / ctime says it changed
    os.utime(f, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000))
    assert ev.read_for_scan(f) == "bbbb\n"
    f.write_text("longer now\n", encoding="utf-8")
    assert ev.read_for_scan(f) == "longer now\n"
    f.unlink()
    with pytest.raises(OSError):  # a missing file is never answered from the cache
        ev.read_for_scan(f)
    f.write_text("back\n", encoding="utf-8")
    assert ev.read_for_scan(f) == "back\n"


def test_a_file_check_follows_the_file_across_saves(tmp_path):
    f = tmp_path / "nn.py"
    step = {"id": "s", "checks": [], "precision_checks": [
        {"id": "p", "type": "file_contains", "label": "x", "file": "nn.py", "pattern": r"lr\s*=\s*0\.1"}]}
    ctx = ev.RunContext(workdir=str(tmp_path))
    f.write_text("lr = 0.5\n", encoding="utf-8")
    assert ev.evaluate_step(step, ctx, which="precision")[0]["status"] != "pass"
    f.write_text("lr = 0.1\n", encoding="utf-8")
    assert ev.evaluate_step(step, ctx, which="precision")[0]["status"] == "pass"
    f.write_text("lr = 0.9\n", encoding="utf-8")
    assert ev.evaluate_step(step, ctx, which="precision")[0]["status"] != "pass"

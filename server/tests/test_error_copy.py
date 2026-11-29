"""Error copy, engine side (Michael, Nov 28, before demo test 1): every line the engine sends the app when something
fails is correct, calm and formatted the same way. The app shows an `error` message on the pill's one line (about 55
characters), so each is one sentence of what happened and one of what to do, 12 words or fewer, lowercase miyagi, no
exclamation marks, and never raw text (an exception's "Error:", a traceback, an errno, "None", a status code), an
editor miyagi doesn't support or a hex color. The raw reason stays in the engine log.

Two layers: a scan of every emit("error", {"message": ...}) in server/ (literals, f-strings and the constants they
name), and the catalogs and builders those messages come from. Offline only (no model, no network)."""

from __future__ import annotations

import ast
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

SERVER = Path(__file__).resolve().parents[1]

BANNED = [
    (re.compile(r"\b(?:[A-Z]\w*Error|Error|Exception)\s*:"), 'a raw "Error:"'),
    (re.compile(r"\b(?:undefined|null|None|NaN)\b"), "a leaked value"),
    (re.compile(r"\bTraceback\b|\bFile \"|\.py\", line|\[Errno|\bErrno\b"), "a stack frame or errno"),
    (re.compile(r"!"), "an exclamation mark"),
    (re.compile(r"\bCursor\b"), "an editor miyagi does not support"),
    (re.compile(r"#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b"), "a hex color"),
    (re.compile(r"\bMiyagi\b"), "a capital M (the brand is lowercase)"),
    (re.compile("—"), "an em dash"),
    (re.compile(r"\b(?:API|HTTP|status) ?\d{3}\b"), "a status code"),
    (re.compile(r"[{}]"), "raw JSON"),  # ">" stays: "System Settings > Accessibility" is a path to follow
]
MAX_WORDS = 12


def problems(text: str, *, max_words: int | None = MAX_WORDS) -> list[str]:
    out = [why for rx, why in BANNED if rx.search(text)]
    if not text.strip():
        out.append("empty")
    if max_words is not None and len(text.split()) > max_words:
        out.append(f"{len(text.split())} words")
    return out


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.?])\s+", text.strip()) if s]


# ---- the scan: every emit("error", ...) in the engine ------------------------------------------------------------

def _modules() -> list[Path]:
    skip = {"tests", "evals", "__pycache__", "venv", ".venv"}
    return [p for p in SERVER.rglob("*.py") if not skip & set(p.relative_to(SERVER).parts)]


def _constants(tree: ast.Module) -> dict[str, str]:
    """Module-level NAME = "text" (and class-level, for the session's own constants)."""
    out: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            for t in node.targets:
                if isinstance(t, ast.Name):
                    out[t.id] = node.value.value
    return out


def _render(node: ast.AST) -> str | None:
    """A literal or an f-string as the learner reads it ({...} as X); None when it isn't one."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(v.value if isinstance(v, ast.Constant) else "X" for v in node.values)
    return None


def _error_messages() -> tuple[list[tuple[str, str]], list[str]]:
    """(where, text) for every message the scan can read, and where each one it can't (a parameter, a call) sits."""
    trees = {p: ast.parse(p.read_text(encoding="utf-8")) for p in _modules()}
    names: dict[str, set[str]] = {}
    for tree in trees.values():
        for k, v in _constants(tree).items():
            names.setdefault(k, set()).add(v)
    found: list[tuple[str, str]] = []
    dynamic: list[str] = []
    for path, tree in trees.items():
        rel = path.relative_to(SERVER).as_posix()
        for node in ast.walk(tree):
            if not (isinstance(node, ast.Call) and len(node.args) >= 2):
                continue
            fn = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", None)
            first, payload = node.args[0], node.args[1]
            if fn not in ("emit", "_emit", "reply") or not (isinstance(first, ast.Constant) and first.value == "error"):
                continue
            if not isinstance(payload, ast.Dict):
                continue
            for k, v in zip(payload.keys, payload.values):
                if not (isinstance(k, ast.Constant) and k.value == "message"):
                    continue
                where = f"{rel}:{node.lineno}"
                if isinstance(v, ast.BoolOp):  # `_model_line(e) or COACH_DOWN`: the cloud's line, else the fallback
                    v = v.values[-1]
                if (text := _render(v)) is not None:
                    found.append((where, text))
                elif isinstance(v, (ast.Name, ast.Attribute)):
                    key = v.id if isinstance(v, ast.Name) else v.attr
                    if key in names:
                        found += [(f"{where} ({key})", t) for t in sorted(names[key])]
                    else:
                        dynamic.append(f"{where} {key}")
                else:
                    dynamic.append(f"{where} {ast.unparse(v)}")
    return found, dynamic


def test_every_engine_error_message_is_one_calm_short_line():
    found, _ = _error_messages()
    assert len(found) >= 20, found  # the scan sees them (if this drops, the scan broke, not the copy)
    bad = [f"{w}: {problems(t)}: {t!r}" for w, t in found if problems(t)]
    assert bad == []


def test_the_messages_the_scan_cant_read_are_the_known_builders():
    """A message from a variable is fine only when it comes from a builder these tests hold to the same rules."""
    _, dynamic = _error_messages()
    known = ("message", "screen_down_message(reason)")  # _build_failed / plans fail(message); the screen toast
    assert [d for d in dynamic if not d.endswith(known)] == []


def test_no_raw_action_kind_or_exception_reaches_the_pill():
    from server.orchestrator import session

    src = (SERVER / "orchestrator" / "session.py").read_text(encoding="utf-8")
    assert "Unknown action:" not in src and "str(e), kind=" not in src
    assert session.UNKNOWN_ACTION == "miyagi can't do that yet."


# ---- the catalogs ------------------------------------------------------------------------------------------------

def test_the_cloud_and_offline_lines():
    from server import config
    from server.lesson import claude
    from server.orchestrator import lesson_menu, main, session

    lines = {**{f"CLOUD_ERRORS[{k}]": v for k, v in config.CLOUD_ERRORS.items()},
             "OFFLINE_LINE": claude.OFFLINE_LINE, "COACH_DOWN": session.COACH_DOWN,
             "BUILD_FAILED": session.BUILD_FAILED, "REST_FAILED": session.REST_FAILED,
             "NEXT_PART_FAILED": session.NEXT_PART_FAILED, "NO_LESSON": session.NO_LESSON,
             "FOLDER_FAILED": session.FOLDER_FAILED, "KEYS_FAILED": main.KEYS_FAILED, "V2_FAILED": main.V2_FAILED,
             "COMMAND_FAILED": main.COMMAND_FAILED, "LIBRARY_GONE": main.LIBRARY_GONE,
             "REVIEW_GONE": main.REVIEW_GONE, "LIBRARY_FAILED": main.LIBRARY_FAILED,
             "lesson_menu.UNKNOWN": lesson_menu.UNKNOWN, "lesson_menu.KEPT": lesson_menu.KEPT}
    bad = {k: (problems(v), v) for k, v in lines.items() if problems(v)}
    assert bad == {}
    assert "reopen" not in config.CLOUD_ERRORS["miyagi_auth"].lower()  # the app heals a 401 itself: a moment, not a relaunch
    assert "coach" not in session.COACH_DOWN.lower()  # not a word the learner ever meets


@pytest.mark.parametrize("bundled", [True, False])
def test_the_screen_toast(monkeypatch, bundled):
    from server.orchestrator.session import LessonSession
    from server.screen import health

    if bundled:
        monkeypatch.setenv(health.BUNDLED_ENV, "/Applications/miyagi.app/Contents/Resources/python/bin/python3.12")
    else:
        monkeypatch.delenv(health.BUNDLED_ENV, raising=False)
    for reason in ("no_permission", "no_accessibility", "ScreenUnavailableError: blank frame", "capture failed",
                   "display asleep or screen locked"):
        msg = LessonSession.screen_down_message(reason)
        # inside the app: the pill's one line; a dev engine keeps the long hint that names the program to allow
        assert problems(msg, max_words=MAX_WORDS if bundled else None) == [], (reason, msg)


def test_the_answer_card_when_a_question_fails():
    from server.coach.llm import CoachUnavailable
    from server.orchestrator.session import LessonSession

    for raw in ("explain: connection error (ReadError)", "explain: API 429: rate limited", "explain: API 503: overloaded",
                "explain: API 401: invalid x-api-key", "explain: KeyError: 'x'"):
        card = LessonSession._ask_failed_card(SimpleNamespace(step={"id": "s1"}), "ask", "why is the loss flat",
                                             CoachUnavailable(f"explanation unavailable: {raw}"))
        assert problems(card["title"], max_words=6) == [], card
        assert "Claude" not in card["title"], card  # the product names itself
        assert problems(card["body"].split("” ", 1)[-1]) == [], card  # after the quoted question: one calm line


def test_the_check_issues():
    from server.orchestrator import check_health

    rep = {"screen": "ok", "ocr": "ok", "vscode": "connected", "cloud": "unknown"}
    cases = [
        dict(rep=rep, eval_error="KeyError: x"),
        dict(rep={**rep, "screen": "off"}),
        dict(rep={**rep, "screen": "off"}, has_files=True, file="nn.py"),
        dict(rep={**rep, "screen": "error"}),
        dict(rep={**rep, "screen": "stale"}),
        dict(rep=rep, judge_error={"kind": "cloud", "message": "miyagi_quota: ..."}),
        dict(rep=rep, judge_error={"kind": "cloud", "message": "miyagi_auth: ..."}),
        dict(rep=rep, judge_error={"kind": "cloud", "message": "miyagi_paused: ..."}),
        dict(rep=rep, judge_error={"kind": "api", "message": "judge: API 529: overloaded"}),
        dict(rep=rep, judge_error={"kind": "connection", "message": "judge: connection error"}),
        dict(rep={**rep, "vscode": "not_connected"}, has_files=True, file="nn.py", lesson_mode=True),
    ]
    for c in cases:
        issue = check_health.issue_for(c["rep"], has_files=c.get("has_files", False), file=c.get("file"),
                                       judge_error=c.get("judge_error"), eval_error=c.get("eval_error"),
                                       lesson_mode=c.get("lesson_mode", False))
        assert issue is not None, c
        assert problems(issue["title"], max_words=6) == [], issue
        assert "Claude" not in issue["title"] and "said no" not in issue["title"], issue
        assert problems(issue["next"]) == [], issue  # the one action
        for s in _sentences(issue["body"]):
            assert problems(s, max_words=14) == [], (s, issue)
    cloud = check_health.issue_for(rep, has_files=True, judge_error={"kind": "cloud", "message": "miyagi_auth: x"})
    assert "Settings" not in cloud["next"] and "sign in" not in cloud["next"].lower()  # sign-in isn't in Settings


def test_a_failed_build_never_shows_its_exception():
    """Long build lines (Gemini's, a rate-limited YouTube) are pinned by their own tests; none may carry raw text."""
    from server.orchestrator.session import human_build_error

    for raw in ("429 RESOURCE_EXHAUSTED daily quota", "building the lesson took over 300s", "401 authentication",
                "KeyError: 'steps'", "Traceback (most recent call last): File \"x.py\", line 1",
                "transcript unavailable", "only YouTube sources are supported for now: ''", "Errno 2"):
        line = human_build_error(RuntimeError(raw))
        assert problems(line, max_words=None) == [], (raw, line)

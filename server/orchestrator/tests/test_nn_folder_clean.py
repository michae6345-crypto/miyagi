"""G12 (Nov 28 demo test: VS Code showed 12 errors and 13 warnings in the NN lesson folder after miyagi reopened).

The cause was not the folder miyagi writes: line 44 of the learner's nn.py held "build a neural network" typed four
times (the launcher's words, typed while miyagi was restarting and VS Code had the keys; files.autoSave kept them).
13 bare words = 13 undefined names (warnings) and 12 "statements must be separated" errors. These tests pin the
parts miyagi does own: its settings stay one valid JSON object however often they are written, and the starter and
the finished lesson file are clean Python."""

from __future__ import annotations

import ast
import builtins
import json

from server.orchestrator import curated

LESSON = json.loads(curated.LESSON_FILE.read_text(encoding="utf-8"))


def test_the_nn_folder_settings_stay_one_valid_json_object_when_written_again(tmp_path, monkeypatch):
    from server.workspace import core

    monkeypatch.setenv("MIYAGI_VSCODE_USER_SETTINGS", str(tmp_path / "no-user-settings.json"))
    folder = tmp_path / "nn"
    folder.mkdir()
    for _ in range(3):  # a new lesson, a resume, a reopen: each writes the folder's settings again
        curated._folder_extras(folder, LESSON)
        core.ensure_python_terminal(folder)
        core.ensure_autosave(folder)
        core.ensure_calm_view(folder)
    raw = (folder / ".vscode" / "settings.json").read_text(encoding="utf-8")
    pairs: list = []
    data = json.loads(raw, object_pairs_hook=lambda kv: pairs.extend(k for k, _ in kv) or dict(kv))
    assert isinstance(data, dict)
    assert len(pairs) == len(set(pairs))  # no key twice (a duplicated key is a VS Code settings warning)
    assert data["python.defaultInterpreterPath"].endswith((".venv/bin/python", ".venv/Scripts/python.exe"))
    assert data["files.autoSave"] == "afterDelay"


def _names_used_before_defined(src: str) -> set[str]:
    """Module-level names read but never bound anywhere in the file (what Pylance flags as undefined)."""
    tree = ast.parse(src)
    bound = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del))}
    bound |= {a.asname or a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom))
              for a in n.names}
    bound |= {n.name for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.ClassDef))}
    bound |= {a.arg for n in ast.walk(tree) if isinstance(n, ast.arguments) for a in n.args}
    used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
    return used - bound - set(dir(builtins))


def test_the_starter_and_the_finished_lesson_file_are_clean_python():
    starter = curated.STARTER_FILE.read_text(encoding="utf-8")
    assert not _names_used_before_defined(starter)
    text = starter
    for step in LESSON["steps"]:  # every step's code under its own mark, as Do it for me places it
        code = (step.get("code") or "").strip("\n")
        if not code or step.get("kind") == "run":  # a run step's code is the terminal command
            continue
        from server.orchestrator import step_code

        text, _line, _replaced = step_code.place_step(code + "\n", text, step_code.anchors(step), True, [])
    assert not _names_used_before_defined(text)
    compile(text, "nn.py", "exec")


"""Arduino: does the learner's sketch build? arduino-cli compiles it, and the result is what an Arduino check reads
(Dec 6, integrations, docs/INTEGRATIONS.md). The sketch itself (.ino) is code: checks read it raw, as any code file.

    refresh(path)   <lesson>/arduino-build.txt brought up to date: the lesson's sketch is compiled again in the
                    background whenever its source changed (never while a check waits), and the file says
                    "build: compiling" until the result is in. Off unless enable() (the engine; never in tests).
    state_text()    the lines a check reads:

        arduino-cli: 1.1.1
        sketch Blink: Blink/Blink.ino
        board: arduino:avr:uno
        build: ok
        program storage: 924 bytes (2%)
        memory: 9 bytes (0%)

        build: failed
        error: Blink.ino:5:3: error: 'pinMod' was not declared in this scope

        arduino-cli: not installed     (the Arduino IDE 2 bundles one; Homebrew: arduino-cli)

The board is the sketch's sketch.yaml `default_fqbn`, else arduino:avr:uno (the Uno most beginner kits use). Nothing is
uploaded to a board and nothing leaves this Mac (arduino-cli's core index is the learner's own, installed by the IDE).
"""
from __future__ import annotations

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

STATE_FILE = "arduino-build.txt"
DEFAULT_FQBN = "arduino:avr:uno"
TIMEOUT_S = 180
EVERY_S = 1.0
MAX_ERRORS = 8

_on = False
_lock = threading.Lock()
_state: dict[str, dict] = {}  # per state file: {key, text, running}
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
        _state.clear()
        _last.clear()


def cli() -> str | None:
    """arduino-cli: $MIYAGI_ARDUINO_CLI, PATH, else the one inside the Arduino IDE 2 app."""
    if env := os.environ.get("MIYAGI_ARDUINO_CLI"):
        return env if os.path.isfile(env) else None
    if found := shutil.which("arduino-cli"):
        return found
    bundled = "/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli"
    return bundled if os.path.isfile(bundled) else None


def find_sketch(folder: str | os.PathLike) -> Path | None:
    """The lesson's sketch folder: <folder> itself or a subfolder holding <name>/<name>.ino (Arduino's rule), else the
    folder of the newest .ino (two levels at most)."""
    root = Path(folder)
    cands: list[Path] = []
    for d in [root, *(p for p in root.iterdir() if p.is_dir() and not p.name.startswith("."))] if root.is_dir() else []:
        if (d / f"{d.name}.ino").is_file():
            return d
        cands += [p for p in d.glob("*.ino") if p.is_file()]
    if not cands:
        return None
    return max(cands, key=lambda p: p.stat().st_mtime).parent


def _fqbn(sketch: Path) -> str:
    try:
        m = re.search(r"^\s*default_fqbn:\s*(\S+)", (sketch / "sketch.yaml").read_text(encoding="utf-8"), re.M)
    except OSError:
        m = None
    fq = m.group(1) if m else DEFAULT_FQBN
    return fq if re.fullmatch(r"[\w.-]+:[\w.-]+:[\w.-]+(?::[\w.=,-]+)?", fq) else DEFAULT_FQBN


def _key(sketch: Path) -> tuple:
    files = sorted(p for p in sketch.iterdir() if p.is_file() and p.suffix.lower() in
                   (".ino", ".h", ".hpp", ".c", ".cpp", ".yaml"))
    return tuple((p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in files)


def _version(exe: str) -> str:
    try:
        r = subprocess.run([exe, "version"], capture_output=True, text=True, timeout=10, env=safe_env(),
                           stdin=subprocess.DEVNULL)
        m = re.search(r"Version:\s*(\S+)", r.stdout or "")
        return m.group(1) if m else "?"
    except (OSError, subprocess.SubprocessError):
        return "?"


_ERR = re.compile(r"^(?:.*/)?([^/\s]+\.(?:ino|cpp|c|h|hpp):\d+(?::\d+)?: (?:fatal )?error: .*)$", re.M)
_FLASH = re.compile(r"Sketch uses (\d+) bytes \((\d+)%\) of program storage")
_RAM = re.compile(r"Global variables use (\d+) bytes \((\d+)%\) of dynamic memory")


def compile_text(sketch: Path, exe: str | None = None, runner=subprocess.run) -> str:
    """Compile the sketch now and return the state text (blocking: run it off the event loop)."""
    exe = exe or cli()
    rel = f"{sketch.name}/{sketch.name}.ino" if (sketch / f"{sketch.name}.ino").is_file() else sketch.name
    head = [f"sketch {sketch.name}: {rel}"]
    if not exe:
        return "\n".join(["arduino-cli: not installed", *head]) + "\n"
    fqbn = _fqbn(sketch)
    head = [f"arduino-cli: {_version(exe)}", *head, f"board: {fqbn}"]
    try:
        r = runner([exe, "compile", "--fqbn", fqbn, str(sketch)], capture_output=True, text=True, timeout=TIMEOUT_S,
                   env=safe_env(), stdin=subprocess.DEVNULL)
        out = (r.stdout or "") + "\n" + (r.stderr or "")
        ok = r.returncode == 0
    except subprocess.TimeoutExpired:
        return "\n".join([*head, "build: failed", "error: the build took too long"]) + "\n"
    except (OSError, subprocess.SubprocessError) as exc:
        return "\n".join([*head, "build: failed", f"error: {exc}"]) + "\n"
    lines = [*head, "build: ok" if ok else "build: failed"]
    if m := _FLASH.search(out):
        lines.append(f"program storage: {m.group(1)} bytes ({m.group(2)}%)")
    if m := _RAM.search(out):
        lines.append(f"memory: {m.group(1)} bytes ({m.group(2)}%)")
    if not ok:
        errs = [f"error: {e}" for e in dict.fromkeys(_ERR.findall(out))][:MAX_ERRORS]
        if not errs:
            tail = [ln.strip() for ln in out.splitlines() if ln.strip()][-3:]
            errs = [f"error: {t}" for t in tail] or ["error: the build failed"]
        if re.search(r"platform not installed|Platform '[^']+' not found", out, re.I):
            errs.append(f"error: board package for {fqbn} not installed (Arduino IDE: Tools > Board > Boards Manager)")
        lines += errs
    return "\n".join(lines) + "\n"


def _write(path: str, text: str) -> None:
    p = Path(path)
    if p.is_file() and p.read_text(encoding="utf-8", errors="replace") == text:
        return
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, p)


def refresh(path: str | os.PathLike, runner=subprocess.run, wait: bool = False) -> bool:
    """Keep <lesson>/arduino-build.txt current. A changed sketch starts a background compile and the file says
    "build: compiling" meanwhile (a stale "build: ok" never stands for new code). wait=True (tests) joins it."""
    if not _on:
        return False
    key_path = os.path.abspath(path)
    now = time.monotonic()
    with _lock:
        if not wait and now - _last.get(key_path, -1e9) < EVERY_S:
            return False
        _last[key_path] = now
    try:
        sketch = find_sketch(os.path.dirname(key_path))
        if sketch is None:
            _write(key_path, "sketch: none in the lesson folder\n")
            return True
        key = (str(sketch), _key(sketch))
        with _lock:
            st = _state.setdefault(key_path, {})
            if st.get("key") == key and (st.get("text") or st.get("thread")):
                thread = st.get("thread")
                start = False
            else:
                st["key"], st["text"] = key, None
                start = True
        if start:
            _write(key_path, f"sketch {sketch.name}\nbuild: compiling\n")

            def run() -> None:
                text = compile_text(sketch, runner=runner)
                with _lock:
                    if st.get("key") != key:
                        return  # the sketch changed again: a newer compile owns the file
                    st["text"], st["thread"] = text, None
                _write(key_path, text)

            thread = threading.Thread(target=run, daemon=True, name="arduino-compile")
            with _lock:
                st["thread"] = thread
            thread.start()
        if wait and thread is not None:
            thread.join(TIMEOUT_S + 5)
        return True
    except Exception:  # noqa: BLE001
        log.exception("arduino build refresh failed")
        return False

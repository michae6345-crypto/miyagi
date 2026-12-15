"""The learner's connections to cloud apps (Dec 6, integrations): what they chose to give miyagi so its checks can read
their Google Sheets, Notion and Onshape work. Nothing here is set unless the learner adds it in Settings › Apps
(app/src/main/features/connections.ts writes the file, removes an entry on Disconnect, and the whole file with
Delete my data).

    ~/.miyagi/connections.json   (MIYAGI_DOT_DIR overrides ~/.miyagi), mode 0600, folder 0700:
    {
      "google_sheets": {"links": [{"url": "https://docs.google.com/spreadsheets/d/<id>/edit#gid=0", "id": "<id>",
                                   "gid": "0", "added": 1733450000}]},     a sheet shared "Anyone with the link"
      "notion": {"token": "ntn_..."},                                       an internal integration's secret
      "onshape": {"access_key": "...", "secret_key": "..."}                 API keys from the Onshape dev portal
      "postgres": {"host": "localhost", "port": "5432", "user": "postgres", "password": "...",
                   "database": "sql_course"}                                the learner's own local Postgres (Dec 15)
    }

get(service) / set_(service, data) / remove(service) never raise. The engine only reads it; secrets in it are never
logged and never sent anywhere but the service they belong to (each reader pins its host).
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from pathlib import Path

log = logging.getLogger(__name__)

SERVICES = ("google_sheets", "notion", "onshape", "postgres")
_lock = threading.Lock()
_SHEET = re.compile(r"^https://docs\.google\.com/spreadsheets/d/([A-Za-z0-9_-]{20,100})(?:/[^?#]*)?(?:\?[^#]*)?(?:#gid=(\d+))?$")


def path() -> Path:
    return Path(os.environ.get("MIYAGI_DOT_DIR") or Path.home() / ".miyagi").expanduser() / "connections.json"


def _read() -> dict:
    try:
        data = json.loads(path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def get(service: str) -> dict | None:
    with _lock:
        val = _read().get(service)
    return val if isinstance(val, dict) else None


def set_(service: str, data: dict) -> bool:
    """Write one service's entry (tests and the dev CLI; the app writes the same file itself)."""
    if service not in SERVICES or not isinstance(data, dict):
        return False
    with _lock:
        cur = _read()
        cur[service] = data
        try:
            p = path()
            p.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            tmp = p.with_suffix(".tmp")
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(cur, fh, indent=1)
            os.replace(tmp, p)
            return True
        except OSError as exc:
            log.warning("connections: cannot write %s: %s", path(), exc.strerror)
            return False


def remove(service: str) -> bool:
    with _lock:
        cur = _read()
        if service not in cur:
            return True
        cur.pop(service)
        return _write_all(cur)


def _write_all(cur: dict) -> bool:
    try:
        p = path()
        if not cur:
            p.unlink(missing_ok=True)
            return True
        fd = os.open(p.with_suffix(".tmp"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(cur, fh, indent=1)
        os.replace(p.with_suffix(".tmp"), p)
        return True
    except OSError:
        return False


def parse_sheet_link(url: str) -> dict | None:
    """{url, id, gid} for a Google Sheets link (https://docs.google.com/spreadsheets/d/<id>/...), else None."""
    m = _SHEET.match(str(url or "").strip())
    if not m:
        return None
    return {"url": m.group(0), "id": m.group(1), "gid": m.group(2) or ""}

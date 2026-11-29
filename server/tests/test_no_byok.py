"""No own key (Michael, Nov 29): miyagi-cloud is the only path in the shipped app.

- The app can't set a provider key: config.keys anthropic / gemini / elevenlabs are ignored (never stored, exported or used).
- MIYAGI_CLOUD_ONLY=1 at engine start (the packaged app pins it, app/src/main/localEngine.ts launchPins): provider keys in
  the environment are ignored too and dropped from os.environ. Each case runs in a fresh interpreter, because the flag is
  read once at import. Offline: no client is built against a network, no call is made.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from server import config

ROOT = Path(__file__).resolve().parents[2]
CLOUD = "https://miyagi-cloud.onrender.com/v1"
TOKEN = "mi_" + "t" * 43

PROBE = r"""
import json, os
from server import config
before = {m: config.mode(m) for m in ("anthropic", "gemini", "elevenlabs")}
config.set_app_keys({"anthropic": "sk-ant-from-app", "gemini": "g-from-app"})
app_only = {m: config.mode(m) for m in ("anthropic", "gemini")}
config.set_app_keys({"anthropic": "sk-ant-from-app", "miyagiCloud": %r, "miyagiToken": %r})
kw = config.anthropic_kwargs("coach")
print(json.dumps({
    "cloud_only": config.CLOUD_ONLY,
    "before": before,
    "app_only": app_only,
    "with_cloud": config.mode("anthropic"),
    "base_url": kw.get("base_url"),
    "key_is_token": kw.get("api_key") == %r,
    "env_left": [v for v in config.PROVIDER_ENV if os.environ.get(v)],
    "status": {m: config.key_source(m) for m in ("anthropic", "gemini", "elevenlabs")},
}))
""" % (CLOUD, TOKEN, TOKEN)


def _run(extra_env: dict[str, str]) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in config.PROVIDER_ENV and k != config.CLOUD_ONLY_ENV}
    env.update(extra_env)
    out = subprocess.run([sys.executable, "-c", PROBE], cwd=ROOT, env=env, capture_output=True, text=True, timeout=60, check=True)
    return json.loads(out.stdout.strip().splitlines()[-1])


FAKE_ENV = {"ANTHROPIC_API_KEY": "sk-ant-fake-env", "GEMINI_API_KEY": "g-fake-env", "GOOGLE_API_KEY": "g2-fake-env",
            "ELEVENLABS_API_KEY": "el-fake-env"}


def test_packaged_engine_ignores_environment_keys_and_app_keys():
    r = _run({**FAKE_ENV, "MIYAGI_CLOUD_ONLY": "1"})
    assert r["cloud_only"] is True
    assert r["before"] == {"anthropic": "missing", "gemini": "missing", "elevenlabs": "missing"}
    assert r["app_only"] == {"anthropic": "missing", "gemini": "missing"}
    assert r["env_left"] == []  # emptied in os.environ, so no child process inherits one either
    assert r["with_cloud"] == "cloud" and r["base_url"] == f"{CLOUD}/anthropic" and r["key_is_token"]
    assert r["status"]["anthropic"] == "cloud" and r["status"]["elevenlabs"] == "missing"


def test_dev_engine_still_uses_its_env_key_but_never_an_app_key():
    r = _run({"ANTHROPIC_API_KEY": "sk-ant-fake-env"})
    assert r["cloud_only"] is False
    assert r["before"]["anthropic"] == "env"
    assert r["app_only"]["anthropic"] == "env"  # the app's key did not replace it
    assert r["with_cloud"] == "cloud"  # the cloud wins over .env once the app sends a token
    assert r["env_left"] == ["ANTHROPIC_API_KEY"]


def test_app_provider_keys_are_never_stored(caplog):
    config.set_app_keys({"anthropic": "sk-ant-x" * 3, "gemini": "g-x" * 5, "elevenlabs": "el-x" * 5, "miyagiToken": TOKEN})
    assert set(config._app_keys) == {"miyagiToken"}
    assert all("sk-ant-x" not in r.getMessage() for r in caplog.records)  # logged without the value
    config.set_app_keys({})


DOTENV_PROBE = r"""
import json, os
from server import config
from server.orchestrator import main  # imports orchestrator/config.py, which loads TUT_ENV with load_dotenv
from server.lesson import gemini
main.apply_keys({"anthropic": "sk-ant-from-app"})
print(json.dumps({
    "env_left": [v for v in config.PROVIDER_ENV if os.environ.get(v)],
    "kwargs_key": config.anthropic_kwargs().get("api_key"),
    "gemini_has_key": gemini.has_key(),
    "mode": config.mode("anthropic"),
}))
"""


def test_packaged_engine_a_dotenv_loaded_later_brings_no_key_back(tmp_path):
    """The packaged engine sets TUT_ENV=~/miyagi/engine/engine.env, and orchestrator/config.py loads it AFTER
    server.config ran. Every loader uses override=False, so the empty variables set under MIYAGI_CLOUD_ONLY win."""
    env_file = tmp_path / "engine.env"
    env_file.write_text("ANTHROPIC_API_KEY=sk-ant-fake-dotenv\nGEMINI_API_KEY=g-fake-dotenv\nGOOGLE_API_KEY=g2-fake\n")
    env = {k: v for k, v in os.environ.items() if k not in config.PROVIDER_ENV and k != config.CLOUD_ONLY_ENV}
    env.update({"MIYAGI_CLOUD_ONLY": "1", "TUT_ENV": str(env_file), "MIYAGI_STATE_DIR": str(tmp_path / "state")})
    out = subprocess.run([sys.executable, "-c", DOTENV_PROBE], cwd=ROOT, env=env, capture_output=True, text=True,
                         timeout=120, check=True)
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["env_left"] == []
    assert r["kwargs_key"] == ""  # never {} (the SDK would look in os.environ), never the .env key
    assert r["gemini_has_key"] is False
    assert r["mode"] == "missing"


def test_the_same_dotenv_in_a_dev_engine_still_works(tmp_path):
    env_file = tmp_path / "engine.env"
    env_file.write_text("ANTHROPIC_API_KEY=sk-ant-fake-dotenv\n")
    env = {k: v for k, v in os.environ.items() if k not in config.PROVIDER_ENV and k != config.CLOUD_ONLY_ENV}
    env.update({"TUT_ENV": str(env_file), "MIYAGI_STATE_DIR": str(tmp_path / "state")})
    out = subprocess.run([sys.executable, "-c", DOTENV_PROBE], cwd=ROOT, env=env, capture_output=True, text=True,
                         timeout=120, check=True)
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["mode"] == "env" and r["kwargs_key"] == "sk-ant-fake-dotenv"

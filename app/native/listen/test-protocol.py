#!/usr/bin/env python3
"""Protocol tests for miyagi-listen --stdin-only. No key tap, no mic, no prompts.
Drives sessions with the hidden {"cmd":"_simulate"} command. Usage: test-protocol.py <path to miyagi-listen>"""
import json, os, subprocess, sys, threading, time

BIN = sys.argv[1]
failures = []


class Helper:
    def __init__(self):
        self.p = subprocess.Popen([BIN, "--stdin-only"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.events = []
        self.t0 = time.time()
        self.lock = threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.p.stdout:
            try:
                ev = json.loads(line)
            except ValueError:
                failures.append(f"non-JSON line: {line!r}")
                continue
            with self.lock:
                self.events.append((time.time() - self.t0, ev))

    def send(self, **cmd):
        self.p.stdin.write(json.dumps(cmd) + "\n")
        self.p.stdin.flush()

    def sim(self, state, **kw):
        self.send(cmd="_simulate", state=state, **kw)

    def mark(self):
        with self.lock:
            return len(self.events)

    def since(self, mark):
        with self.lock:
            return [e for _, e in self.events[mark:]]

    def timed_since(self, mark):
        with self.lock:
            return list(self.events[mark:])

    def wait(self, pred, timeout=6.0, mark=0):
        end = time.time() + timeout
        while time.time() < end:
            if pred(self.since(mark)):
                return True
            time.sleep(0.02)
        return False

    def close(self):
        self.p.stdin.close()
        try:
            self.p.wait(timeout=3)
            return True
        except subprocess.TimeoutExpired:
            self.p.kill()
            return False


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  {detail}"))
    if not ok:
        failures.append(name)


def types(evs):
    return [(e["type"], e.get("state") or e.get("reason") or "") for e in evs]


def term(evs, sid):
    return [e for e in evs if e.get("id") == sid and e["type"] in ("final", "cancelled")]


def fresh(**cfg):
    h = Helper()
    h.send(cmd="config", enabled=True, chord="control+option", minHoldMs=250, **cfg)
    assert h.wait(lambda e: any(x["type"] == "ready" for x in e)), "no ready event"
    assert h.wait(lambda e: any(x["type"] == "perm" for x in e)), "no perm event"
    return h


# --- startup ---------------------------------------------------------------------------------------------------
h = fresh()
ready = next(e for e in h.since(0) if e["type"] == "ready")
perm = next(e for e in h.since(0) if e["type"] == "perm")
check("ready has stt/locale/chord", ready["stt"] in ("speechanalyzer", "sfspeech", "none") and ready["locale"] == "en-US"
      and ready["chord"] == "control+option", str(ready))
check("perm has mic/input/assets", set(perm) >= {"mic", "input", "assets"}, str(perm))

# --- repeated config must not make the helper repeat `ready` (the app answers ready with config: a loop otherwise) ------------
m = h.mark()
for _ in range(3):
    h.send(cmd="config", enabled=True, chord="control+option", minHoldMs=250, maxHoldMs=60000, locale="en-US")
time.sleep(1.0)
check("same config again does not emit ready again", not any(e["type"] == "ready" for e in h.since(m)), str(h.since(m)))

# --- short hold -> cancelled short ---------------------------------------------------------------------------
m = h.mark()
h.sim("down"); time.sleep(0.08); h.sim("up")
h.wait(lambda e: any(x["type"] == "cancelled" for x in e), mark=m)
ev = h.since(m)
check("short hold: down, up, cancelled short, same id, no listening",
      types(ev) == [("ptt", "down"), ("ptt", "up"), ("cancelled", "short")] and len({e["id"] for e in ev}) == 1, str(ev))

# --- idempotent down ------------------------------------------------------------------------------------------
m = h.mark()
h.sim("down"); h.sim("down"); time.sleep(0.05)
check("second down while held is ignored", types(h.since(m)) == [("ptt", "down")], str(h.since(m)))
h.sim("up"); h.wait(lambda e: any(x["type"] == "cancelled" for x in e), mark=m)

# --- empty transcript -> cancelled empty -----------------------------------------------------------------------
m = h.mark()
h.sim("down", fakeText=""); time.sleep(0.45); h.sim("up")
h.wait(lambda e: any(x["type"] in ("final", "cancelled") and x.get("reason") != "short" for x in e), mark=m)
ev = h.since(m)
check("empty hold: listening, then cancelled empty (no final)",
      [t for t in types(ev)] == [("ptt", "down"), ("listening", ""), ("ptt", "up"), ("cancelled", "empty")], str(ev))

# --- normal final (fake STT) ----------------------------------------------------------------------------------
m = h.mark()
h.sim("down", fakeText="how do I import numpy"); time.sleep(0.45); h.sim("up")
h.wait(lambda e: any(x["type"] == "final" for x in e), mark=m)
ev = h.since(m)
fin = [e for e in ev if e["type"] == "final"]
check("fake STT: partial then final with the text, ids agree",
      [t for t, _ in types(ev)] == ["ptt", "listening", "partial", "ptt", "final"] and fin and fin[0]["text"] == "how do I import numpy"
      and len({e["id"] for e in ev}) == 1, str(ev))

# --- stale final carries the old id ---------------------------------------------------------------------------
m = h.mark()
h.sim("down", fakeText="first question", finalDelayMs=900); time.sleep(0.45); h.sim("up")
time.sleep(0.05)
h.sim("down", fakeText="second question"); time.sleep(0.45)
h.wait(lambda e: any(x["type"] == "final" and x["text"] == "first question" for x in e), mark=m)
h.sim("up")
h.wait(lambda e: any(x["type"] == "final" and x["text"] == "second question" for x in e), mark=m)
ev = h.since(m)
downs = [e for e in ev if e["type"] == "ptt" and e["state"] == "down"]
finals = [e for e in ev if e["type"] == "final"]
id1, id2 = (downs[0]["id"], downs[1]["id"]) if len(downs) == 2 else (None, None)
pos = {json.dumps(e): i for i, e in enumerate(ev)}
stale_after_new = (len(finals) == 2 and ev.index(finals[0]) > ev.index(downs[1]))
check("stale final arrives after the new down and carries the OLD id",
      id1 != id2 and stale_after_new and finals[0]["id"] == id1 and finals[0]["text"] == "first question"
      and finals[1]["id"] == id2, str(ev))

# --- final slower than the tail cap, text whole and quiet: the best text goes at the cap (1 s), the late final is dropped
m = h.mark()
h.sim("down", fakeText="slow one", finalDelayMs=4000); time.sleep(0.45)
h.sim("up"); t_up = time.time() - h.t0
h.wait(lambda e: any(x["type"] == "final" for x in e), mark=m)
tev = h.timed_since(m)
tf = next((t for t, e in tev if e["type"] == "final"), None)
check("slow final, quiet text: best text sent at the 1 s cap after release (not 300 ms: a quiet text may be behind)",
      tf is not None and 0.9 <= tf - t_up <= 1.4, f"dt={None if tf is None else round(tf - t_up, 2)}")

# --- word loss (Tail.swift): a fake recognizer whose text lags the audio like SpeechAnalyzer (ACCURACY.md "Release
# tail"): the last word is missing until lagMs after the input ends. The first cut (a flat 300 ms tail) sent the text
# without the last word in each of these; FakeStt with no lag (above) could never show that.
def lag_case(name, text, hold_s=0.45, **sim):
    m = h.mark()
    h.sim("down", fakeText=text, **sim); time.sleep(hold_s)
    h.sim("up"); t_up = time.time() - h.t0
    h.wait(lambda e: any(x["type"] in ("final", "cancelled") and x.get("reason") != "short" for x in e), mark=m, timeout=6)
    tev = h.timed_since(m)
    fin = [(t, e) for t, e in tev if e["type"] == "final"]
    ok = bool(fin) and fin[0][1]["text"] == text
    check(f"{name}: the last word is kept", ok, str([e for _, e in tev]))
    return (fin[0][0] - t_up) if fin else None

dt = lag_case("warm, last word only in a 600 ms final", "how do I install it with pip", finalDelayMs=600, lagMs=600)
check("warm, last word only in the final: sent with the final, about 600 ms after release",
      dt is not None and 0.5 <= dt <= 0.95, f"dt={dt}")
dt = lag_case("warm, last word in a partial 200 ms after release, final 3 s", "why is my tensorflow loss nan", finalDelayMs=3000,
              lagMs=200)
check("warm, the final never comes in time: the best text at the 1 s cap, with the late partial's word",
      dt is not None and 0.9 <= dt <= 1.4, f"dt={dt}")
# Cold start: the mic opens 250 ms after down, the recognizer is ready 900 ms later, after the release (450 ms); the tail
# starts there. The last word comes 400 ms into the tail, the final only after 3 s: sent at the cap with the word.
dt = lag_case("cold start, release before the recognizer is ready", "what does this error mean", finalDelayMs=3000, lagMs=400,
              startDelayMs=900)
check("cold start: the tail starts when the recognizer is ready, then the 1 s cap: about 1.7 s after release",
      dt is not None and 1.4 <= dt <= 2.4, f"dt={dt}")
time.sleep(0.2)
h.sim("down", fakeText="x"); h.sim("up")   # (short) just flush
time.sleep(0.4)

# --- keypress and esc abort; hold is then ignored until release ----------------------------------------------
for code, reason in ((0, "keypress"), (53, "esc")):
    m = h.mark()
    h.sim("down", fakeText="abort me"); time.sleep(0.45)
    h.sim("key", code=code); time.sleep(0.05)
    h.sim("down", fakeText="ignored")   # still held: ignored
    time.sleep(0.1)
    ev = h.since(m)
    cancelled = [e for e in ev if e["type"] == "cancelled"]
    check(f"keyDown code {code} during hold -> cancelled {reason}, and no second session",
          len(cancelled) == 1 and cancelled[0]["reason"] == reason and sum(1 for e in ev if e["type"] == "ptt") == 1, str(ev))
    h.sim("up"); time.sleep(0.1)
    m = h.mark(); h.sim("down", fakeText="after"); time.sleep(0.05)
    check(f"after release a new hold works again ({reason})", ("ptt", "down") in types(h.since(m)), str(h.since(m)))
    h.sim("up"); time.sleep(0.2)

# --- modifier / Globe keyDowns during the hold are not key presses (some keyboards report them) -----------------
for code in (63, 179, 59, 62):
    m = h.mark()
    h.sim("down", fakeText="still talking"); time.sleep(0.45)
    h.sim("key", code=code); time.sleep(0.05)
    h.sim("up"); time.sleep(0.4)
    ev = h.since(m)
    check(f"keyDown code {code} (modifier/Globe) does not abort the hold",
          not any(e["type"] == "cancelled" and e["reason"] in ("keypress", "esc") for e in ev) and any(e["type"] == "final" for e in ev), str(ev))
    time.sleep(0.1)

# --- cancel command and disabling ----------------------------------------------------------------------------
m = h.mark()
h.sim("down", fakeText="cancel me"); time.sleep(0.45); h.send(cmd="cancel"); time.sleep(0.1)
check("cancel command ends the hold with cancelled esc", ("cancelled", "esc") in types(h.since(m)), str(h.since(m)))
h.sim("up"); time.sleep(0.1)
m = h.mark()
h.sim("down", fakeText="disable me"); time.sleep(0.45); h.send(cmd="config", enabled=False); time.sleep(0.1)
check("disabling mid-hold -> cancelled disabled", ("cancelled", "disabled") in types(h.since(m)), str(h.since(m)))
h.sim("up")
h.send(cmd="config", enabled=True); time.sleep(0.1)
m = h.mark(); h.sim("down"); time.sleep(0.05); h.sim("up"); time.sleep(0.1)
check("re-enabled works", ("cancelled", "short") in types(h.since(m)), str(h.since(m)))

# --- hold cap ---------------------------------------------------------------------------------------------------
h.send(cmd="config", enabled=True, maxHoldMs=700); time.sleep(0.1)
m = h.mark()
h.sim("down", fakeText="too long"); h.wait(lambda e: any(x["type"] == "cancelled" for x in e), mark=m, timeout=3)
check("hold past maxHoldMs -> cancelled timeout", ("cancelled", "timeout") in types(h.since(m)), str(h.since(m)))
h.sim("up"); time.sleep(0.1)
h.send(cmd="config", enabled=True, maxHoldMs=60000)

# --- real SpeechAnalyzer fed from a file through the session path -----------------------------------------------
if ready["stt"] == "speechanalyzer":
    wav = "/tmp/ptt-protocol.aiff"
    subprocess.run(["say", "-o", wav, "why is my TensorFlow loss NaN"], check=True)
    h.send(cmd="context", terms=["TensorFlow", "NaN"])
    m = h.mark()
    h.sim("down", file=wav); time.sleep(1.2); h.sim("up")
    h.wait(lambda e: any(x["type"] in ("final", "cancelled") and x.get("reason") != "short" for x in e), mark=m)
    fin = [e for e in h.since(m) if e["type"] == "final"]
    check("file-fed real STT through a session -> final mentions tensor flow",
          bool(fin) and "flow" in fin[0]["text"].lower(), str(h.since(m)))
    check("no level lines unless the app asks (talk to bon off)", not [e for e in h.since(m) if e["type"] == "level"])

    # talk to bon: config levels=true -> level lines with the session id, 0..1, at most ~16 a second
    h.send(cmd="config", enabled=True, levels=True); time.sleep(0.1)
    m = h.mark()
    h.sim("down", file=wav); time.sleep(1.2); h.sim("up")
    h.wait(lambda e: any(x["type"] in ("final", "cancelled") and x.get("reason") != "short" for x in e), mark=m)
    ev = h.since(m)
    lv = [e for e in ev if e["type"] == "level"]
    sid = next((e["id"] for e in ev if e["type"] == "ptt"), None)
    check("levels=true -> level lines for this session, 0..1, some above silence",
          bool(lv) and all(e.get("id") == sid and 0 <= e["v"] <= 1 for e in lv) and max(e["v"] for e in lv) > 0.2, str(lv[:5]))
    h.send(cmd="config", enabled=True, levels=False); time.sleep(0.1)

    # release while the STT is still starting (minHold 0, release 5 ms after the mic opens)
    h.send(cmd="config", enabled=True, minHoldMs=0); time.sleep(0.1)
    m = h.mark()
    h.sim("down", file=wav); h.sim("up")
    ok = h.wait(lambda e: any(x["type"] in ("final", "cancelled") for x in e), mark=m, timeout=5)
    ev = h.since(m)
    ids = {e["id"] for e in ev}
    check("release during async STT start still ends the session exactly once",
          ok and len(ids) == 1 and len([e for e in ev if e["type"] in ("final", "cancelled")]) == 1
          and ("ptt", "up") in types(ev), str(ev))
    h.send(cmd="config", enabled=True, minHoldMs=250)
else:
    print("SKIP file-fed real STT (no speechanalyzer on this Mac)")

# --- talk to bon's button: {"cmd": "hold"} starts and ends a hold with no keys (same session rules) --------------
h.send(cmd="config", enabled=True, minHoldMs=200); time.sleep(0.1)
m = h.mark()
h.send(cmd="hold", down=True); time.sleep(0.5); h.send(cmd="hold", down=False)
ok = h.wait(lambda e: any(x["type"] in ("final", "cancelled") for x in e), mark=m, timeout=5)
ev = h.since(m)
check("hold down/up from the app -> ptt down, listening, ptt up, one end, one id",
      ok and ("ptt", "down") in types(ev) and ("ptt", "up") in types(ev)
      and any(e["type"] == "listening" for e in ev) and len({e["id"] for e in ev if e.get("id")}) == 1, str(ev))
# a button hold past the cap: it ends (timeout); a new hold waits for "up" (the app sends it), then works again
h.send(cmd="config", enabled=True, minHoldMs=200, maxHoldMs=700); time.sleep(0.1)
m = h.mark()
h.send(cmd="hold", down=True)
h.wait(lambda e: any(x["type"] == "cancelled" for x in e), mark=m, timeout=4)
check("a capped button hold ends with cancelled timeout", ("cancelled", "timeout") in types(h.since(m)), str(h.since(m)))
m = h.mark()
h.send(cmd="hold", down=True); time.sleep(0.4)
check("after the cap, no new hold until up", not [e for e in h.since(m) if e["type"] == "ptt"], str(h.since(m)))
h.send(cmd="hold", down=False); time.sleep(0.1)
m = h.mark()
h.send(cmd="hold", down=True); time.sleep(0.4); h.send(cmd="hold", down=False)
h.wait(lambda e: any(x["type"] in ("final", "cancelled") for x in e), mark=m, timeout=5)
check("after up, the button holds again", ("ptt", "down") in types(h.since(m)), str(h.since(m)))
h.send(cmd="config", enabled=True, minHoldMs=200, maxHoldMs=60000); time.sleep(0.1)

m = h.mark()
h.send(cmd="config", enabled=False); time.sleep(0.1)
h.send(cmd="hold", down=True); time.sleep(0.3); h.send(cmd="hold", down=False); time.sleep(0.2)
check("hold is ignored while push to talk is disabled", not [e for e in h.since(m) if e["type"] == "ptt"], str(h.since(m)))
h.send(cmd="config", enabled=True); time.sleep(0.1)

# --- every session event carries an id; closing stdin exits ------------------------------------------------------
sess_types = {"ptt", "listening", "partial", "final", "cancelled", "level"}
bad = [e for _, e in h.events if e["type"] in sess_types and not e.get("id")]
check("every ptt/listening/partial/final/cancelled event carries an id", not bad, str(bad))
check("stdin closing makes the helper exit", h.close())

# --- SIGTERM -----------------------------------------------------------------------------------------------------
h2 = Helper()
h2.wait(lambda e: any(x["type"] == "ready" for x in e))
h2.p.terminate()
try:
    h2.p.wait(timeout=3); ok = True
except subprocess.TimeoutExpired:
    h2.p.kill(); ok = False
check("SIGTERM exits cleanly", ok and h2.p.returncode == 0, f"rc={h2.p.returncode}")

print(f"\n{'ALL PASSED' if not failures else str(len(failures)) + ' FAILED: ' + ', '.join(failures)}")
sys.exit(1 if failures else 0)

# Speech to text through miyagi-cloud (Deepgram): plan, not built

Status (Nov 28 2026): **design only.** No route, no env var, no deploy, no paid call. Talk to bon (app PR #350,
`michael/app-bon-voice-ask`) turns speech into text **on the Mac** with the bundled `miyagi-listen` helper, which stays
the default. This file is how a cloud option plugs in later. The app side already has the seam:
`app/src/main/stt.ts` (`SttProvider`, `pickStt`, `cloudLine`), where `cloud-deepgram` is never available in that build.

## Why a cloud option at all

- Accuracy on technical words. The helper already feeds lesson terms to Apple's recognizer (77% -> 94% on synthetic
  speech, `app/native/listen/ACCURACY.md`). Deepgram Nova-3 takes up to 100 key terms per stream ("keyterm prompting").
- Macs without SpeechAnalyzer (before macOS 26) fall back to SFSpeechRecognizer, which is weaker.
- Later: Windows (no on-device recognizer in the helper), other languages.

On-device stays the default: free, private, no network, works offline (the demo laptop).

## Where the key lives

- `DEEPGRAM_API_KEY` is an **environment variable on the Render service** (srv-dc0fbemk1f9s738vq2r0), set by Michael
  in the Render dashboard, exactly like `ANTHROPIC_API_KEY`. Never in the app, the engine, git, a log or `/healthz`.
- Use a Deepgram **project key with the Member role** (no admin scopes), so a leaked key can't make more keys.
- The app authenticates to miyagi-cloud with its install token (as for every model call); the cloud talks to
  Deepgram with its own key. The learner never sees or needs a key.

## Cost

Deepgram pay-as-you-go, from deepgram.com/pricing (check it before budgeting; the streaming rate there is a
promotion when this was written):

| Item | Per minute of audio |
|---|---|
| Nova-3 monolingual, streaming (regular rate; promo $0.0048) | $0.0077 |
| Keyterm prompting (lesson terms) | + $0.0013 |
| **What we'd pay** | **about $0.009** |

- A spoken question is 3 to 8 s of audio (the mic opens 250 ms into the hold and closes on release). At 5 s:
  **about $0.00075 a question**, roughly the same as the Haiku answer it leads to (~$0.0002 to $0.0005) and a fifth of
  a Sonnet answer (~$0.004).
- Caps (below) hold the worst case: 10 minutes a day per signed-in learner is at most **$0.09 a day**; 2 minutes a day
  per anonymous network is at most $0.02.
- Michael's Deepgram credits: $200 is about 22,000 minutes, about 260,000 five-second questions.
- `mip_opt_out=true` (keep audio out of Deepgram's model improvement program): Deepgram's docs say to check the pricing
  impact first. Decide before launch; the privacy line in Settings depends on it.

## Latency

| Step | On this Mac (today) | Through miyagi-cloud |
|---|---|---|
| Words while talking | Partials every ~100 to 300 ms | Interim results every ~200 to 300 ms, plus one hop Mac -> Render -> Deepgram (~40 to 100 ms in the US) |
| Hold start | Mic opens at 250 ms | Same, plus one WebSocket per hold (TLS + upgrade ~150 to 300 ms): audio is buffered in main until it opens, so nothing said is lost |
| Release to final words | The helper's tail: the final as soon as it comes, at most 1 s (`Tail.swift`) | `Finalize` -> final in ~200 to 500 ms, plus the hop; the same 1.5 s cap, then the best text so far |
| Offline | Works | Falls back to on-device for that hold |

So: about the same speed. The gain is accuracy, not latency. Measure it before choosing a default (the `ptt.log`
"final N ms after release" line already times every hold).

## The route: `GET /v1/stt/stream` (WebSocket)

Off unless `STT_PROVIDER=deepgram` and `DEEPGRAM_API_KEY` are set: otherwise 404 `stt_disabled`, and `/healthz` says
`stt_ready: false` (a boolean, never the key). The app offers the cloud option only when `stt_ready` is true.

**Auth.** The install token in the upgrade's `Authorization: Bearer` header (never in the URL: URLs reach logs). The
same checks as a model call: token known and enabled, not banned, `REQUIRE_SIGNIN`, the kill switch (`/admin/proxy/pause`
closes new streams with `paused`), the per-IP and per-token rate limits (one upgrade counts as one request).

**Client -> cloud.**
- First text frame: `{"type": "start", "id": "<hold id>", "lang": "en-US", "terms": ["numpy", ...]}`. Terms: at most
  50, each at most 40 characters, letters, digits, spaces and `._-+#` only (the app's `cleanTerms` already does this).
- Binary frames: 16 kHz mono PCM16 little-endian, at most 8 KB each (~250 ms).
- `{"type": "finish"}` when the keys come up; `{"type": "cancel"}` on Esc.

**Cloud -> client** (miyagi's own protocol, never Deepgram's, so a vendor swap changes only the cloud):
`{"type": "ready"}`, `{"type": "partial", "text"}`, `{"type": "final", "text"}`,
`{"type": "error", "code": "stt_disabled" | "quota" | "auth" | "paused" | "busy" | "too_long" | "upstream"}`.
The app maps them with `cloudLine()` into the helper events push to talk already handles.

**Upstream.** `wss://api.deepgram.com/v1/listen?model=nova-3&language=en-US&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&smart_format=true&punctuate=true`
plus one `keyterm=` per term, header `Authorization: Token $DEEPGRAM_API_KEY`. No endpointing: the key-up ends the
utterance. Text = every `is_final` segment so far + the current interim (a `partial` on each change). On `finish`:
send `{"type": "Finalize"}`, wait for the result marked `from_finalize` (at most 1.5 s), send one `final`, then
`{"type": "CloseStream"}`. On `cancel`: `CloseStream`, no final.

**Limits** (env, all with defaults):
- `STT_MAX_STREAM_S` 65 (the hold cap is 60 s): past it, `too_long` and close. Bytes are capped to match (2.1 MB).
- `STT_IDLE_S` 10: no frame for that long closes the stream.
- One open stream per install token (a second gets `busy`).
- Per day: `STT_SECONDS_PER_DAY_USER` 600 (signed in), `STT_SECONDS_PER_DAY_ANON` 120 per network (the same pool as
  `ANON_DAILY_USD_PER_NETWORK`). Checked before the upstream opens; at the limit, `quota` with the reset time.
- Dollars: each stream reserves its worst case (`STT_MAX_STREAM_S` at `STT_USD_PER_MIN`, default 0.009) against the
  existing USD caps and settles at the real seconds, exactly like a model call's in-flight reservation. So
  `DAILY_USD_CAP`, the per-user caps and the alerts cover speech too.

**Usage.** One `usage` row per stream: seconds (bytes / 32000, rounded up), estimated dollars, `role = "stt"`.
`/admin/usage` shows it beside the model calls.

**Privacy.** Audio and text are never logged or stored, here or at Deepgram (see `mip_opt_out` above). Logs carry the
token prefix, seconds, open/first-result/final timings and the close reason. Nothing else.

## Build order (each its own lane, after the Dec 1 interview)

1. `claude/eng-proxy-stt` (into `claude/eng-proxy-next`): the route, the mapper, the caps, `/healthz.stt_ready`.
   Offline tests with a fake upstream WebSocket (like `tests/test_stream.py`): auth, disabled, paused, busy, quota,
   too_long, idle, interim -> partial, Finalize -> one final, cancel, no text or audio in logs. No paid call.
2. `michael/app-stt-cloud`: the helper's `audio` mode (config `stream: "pcm16"`: frames out on a second pipe, no
   on-device STT), the main-process client (`stt.ts` provider `cloud-deepgram`, buffer until open, fall back on any
   error), Settings "Speech to text: On this Mac / miyagi cloud" with one line saying the voice then goes to Deepgram.
3. Michael: create the Deepgram key (Member role), set `DEEPGRAM_API_KEY` and `STT_PROVIDER=deepgram` on Render,
   then (his "yes, deploy") move `claude/eng-proxy`. One real hold from one install, then check `/admin/usage`.
4. Policy and site: "your voice goes to Deepgram when you choose miyagi cloud" before it is offered to anyone
   (launch risks R05/R06; push to talk itself needs the same disclosure).

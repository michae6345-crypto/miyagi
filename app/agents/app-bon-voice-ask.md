# app-bon-voice-ask

**Status:** claimed Nov 28, in progress · **Port:** 5265 (ports.json `app-bon-voice-ask`) · **Branch:** `michael/app-bon-voice-ask`, stacked on `michael/app-bon-explain` (#324, the right-side panel it reuses). Engine part: `claude/eng-voice-ask` (merged in here). **Merge:** after the Dec 1 interview, after #324.

## Goal
Michael, Nov 28: let the learner talk to bon. Hold push to talk (Fn+Control), ask "bon, what does this part mean?". Beside bon a voice bubble shows while they speak: a pill with a waveform that moves with their voice and the words appearing as they talk. On release the bubble says Thinking, then bon answers in the right-side panel (text only; voice output stays off).

## Owns
- `app/src/renderer/src/features/voice-ask/` (new): the Settings toggle (off by default), the store (claims push to talk's words while on), the bubble, the answer panel (shares #324's panel), the stage driver.
- `app/test/voiceAsk*.test.ts`, `app/mock/scenarios/voice-ask.json`, shots `app/agents/shots/app-bon-voice-ask-*.png`.
- Engine (`claude/eng-voice-ask`): `bon.ask` -> `bon.answer` (additive `contract:` commit), `server/orchestrator/bon_ask.py`, `server/coach/bon_ask.py`, tests.

Small edits outside the folder (Michael's features unless noted):
- `features/ptt/store.ts`: more than one claimer for a session's words (circle first, then voice ask); a level seam for the waveform.
- `main/features/ptt.ts` + `main/pttProtocol.ts` + `native/listen`: mic levels (`level` lines, only while voice ask asked for them), and the voice ask opt-in that starts the helper while `PTT_ENABLED` is false.
- `features/explain-select/`: the right-side panel split into a shared view, so a spoken answer and a highlight answer use one panel slot.
- **Adrian's, flagged for review:** `features/buddy/Companion.tsx` (bon's bubble shows the voice pill while voice ask owns the session), `features/settings` (one row).

## Open questions (Adrian: Linear issue, design review)
- The bubble's look: waveform bars, words on one line, Thinking, the "answered" moment, the no-mic line.
- bon's listening and thinking poses while the pill shows.
- `PTT_ENABLED` is false for launch (R05/R06, Nov 21). The "Talk to bon" toggle is the learner's explicit opt-in. The site and policy line ("miyagi never uses the microphone", #188) must change before this ships.

## Core requests
(none yet)

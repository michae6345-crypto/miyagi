# app-bon-voice-ask

**Status:** built Nov 28, in review (PR #350, draft until review passes) · **Port:** 5265 (ports.json `app-bon-voice-ask`) · **Branch:** `michael/app-bon-voice-ask`, stacked on `michael/app-bon-explain` (#324, the right-side panel it reuses). Engine part: `claude/eng-voice-ask` (merged in here). **Merge:** after the Dec 1 interview, after #324.

## Goal
Michael, Nov 28: let the learner talk to bon. Hold push to talk (Fn+Control), ask "bon, what does this part mean?". Beside bon a voice bubble shows while they speak: a pill with a waveform that moves with their voice and the words appearing as they talk. On release the bubble says Thinking, then bon answers in the right-side panel (text only; voice output stays off).

## Owns
- `app/src/renderer/src/features/voice-ask/` (new): the Settings toggle (off by default), the store (claims push to talk's words while on), the bubble, the answer panel (shares #324's panel), the stage driver.
- `app/test/voiceAsk*.test.ts`, `app/mock/scenarios/voice-ask.json`, shots `app/agents/shots/app-bon-voice-ask-*.jpg`.
- Engine (`claude/eng-voice-ask`): `bon.ask` -> `bon.answer` (additive `contract:` commit), `server/orchestrator/bon_ask.py`, `server/coach/bon_ask.py`, tests.

Small edits outside the folder (Michael's features unless noted):
- `features/ptt/store.ts`: ordered claimers for a session's words (order -1 notes a final arrived, 0 circle, 10 voice ask); the level seam; the opt-in state.
- `features/ptt/index.tsx`: the feature always registers (no `enabled: PTT_ENABLED`); its listening pill needs `PTT_ENABLED` and Talk to bon off, its Allow card `PTT_ENABLED` or Talk to bon on. `features/ptt/SettingsRows.tsx`: rows show with Talk to bon; its toggle hides then. `features/ptt/web.ts`: the stage's talk scripts and opt-in stand-ins.
- `main/stt.ts` (new): the speech-to-text seam. `test/fakes/electron.ts`: an `ipcMain` stub for the main gate test.
- `main/features/ptt.ts` + `main/pttProtocol.ts` + `native/listen`: mic levels (`level` lines, only while voice ask asked for them), and the voice ask opt-in that starts the helper while `PTT_ENABLED` is false.
- `features/explain-select/`: the right-side panel split into a shared view, so a spoken answer and a highlight answer use one panel slot.
- **Adrian's, flagged for review:** `features/buddy/Companion.tsx` (bon's bubble shows the voice pill while voice ask owns the session), `features/buddy/wire.ts` (bon's thinking ends with the bubble's), `features/settings` (one row); core lists `common/wire.ts`, `main/engine.ts` (Core requests below).

## Open questions (Adrian: Linear issue, design review)
- The bubble's look: waveform bars, words on one line, Thinking, the "answered" moment, the error lines. No mic: push to talk's island card is the one surface; bon's body can sit over it while flying home (click-through, so its buttons still work).
- bon's listening and thinking poses while the pill shows.
- `PTT_ENABLED` is false for launch (R05/R06, Nov 21). The "Talk to bon" toggle is the learner's explicit opt-in. The site and policy line ("miyagi never uses the microphone", #188) must change before this ships.

## How it works
- Settings > "Talk to bon" (off by default) calls main `ptt:voice-ask`, kept in `<userData>/voice-ask.json`. While `PTT_ENABLED` is false the helper runs only with it on, and is parked (stopped, no respawn) when it goes off. Turning it on raises the mic prompt (and keyboard access) once, on that click.
- A hold: bon comes to the pointer and its bubble is the voice pill (`voice-ask/Bubble.tsx`): seven bars from the helper's `level` lines (fallback: a beat per partial), the words on one line (newest in view, "bon," dropped). Release: Thinking. A 600 ms grace covers main's state-then-final order.
- The words (ptt `claimFinals`, order 10, after circle): in a lesson or with a held highlight -> `bon.ask` (selId from Explain what I highlight's last selection). Neither -> push to talk's own route (launcher prefill). Engine link down -> "miyagi isn't connected yet." An engine without `bon.ask` -> the typed ask.
- `bon.answer` -> the right-side panel (`explain-select/PanelView.tsx`, one slot with highlight answers, `slot.ts`): title, the question quoted, 1-4 lines, Simpler / More, Try again. The bubble says "My answer is on the right" for 2.6 s. Errors: nothing heard, no mic, failed, cap, offline.
- Esc (where the key arrives: the stage; in Electron the overlay never has the key, so the panel's X closes it and a pending answer simply lands): stops a pending answer (its late answer is dropped) or closes the panel; a field keeps its Esc. Not onUi('dismiss'): that is another card's ✕ in Electron.
- Speech to text is pluggable (`main/stt.ts`): on-device only in this build. Cloud plan: `cloud/STT-RELAY.md` (PR #354, docs only).

## How to see it (stage, port 5265)
- `?scenario=voice-ask&voice=1&ptt=talk` (listening), `ptt=talk-send` (thinking), `ptt=talk-happy` (answer + panel), `ptt=talk-empty`, `ptt=talk-nomic` (the island card), `ptt=talk-happy&va-answer=failed`. Shots: `app/agents/shots/app-bon-voice-ask-*.jpg` (headless, `~/miyagi/tools/playwright/voice-ask-shots.mjs`).

## Checks
- App: typecheck; `test/voiceAsk.test.ts` (37) and `test/voiceAskMain.test.ts` (4: the main-process gate with Electron and spawn faked), plus the ptt, circle, explain-select, buddy, bon, settings and reconnect files.
- Engine: `server/orchestrator/tests/test_bon_ask.py` (20, offline, fake coach + the real socket with stubs).
- Helper: `native/listen/test-protocol.py` (levels off by default; on: this hold's id, 0..1).

## Core requests (done here, flagged for Adrian)
1. `common/wire.ts`: `bon.answer` in KNOWN, `bon.ask` in V2_COMMANDS (like #324's selection.*).
2. `main/engine.ts`: `bon.answer` in NOT_REPLAYED (the learner's spoken question is not replayed to a reloaded window).
3. `features/buddy/Companion.tsx`: a `voice` bubble model that renders `VoiceBubble` while voice ask owns a hold; `features/buddy/wire.ts`: bon's thinking ends with the voice bubble's (bon.answer sends no engine status).
4. `features/settings` (General and v4 Panels): the Talk to bon row after Explain what I highlight.

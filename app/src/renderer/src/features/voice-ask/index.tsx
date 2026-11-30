/**
 * Feature: voice-ask ("Talk to bon", Michael Nov 28: "let the learner speak to bon").
 *
 * Hold push to talk (Control+Option, ⌃⌥), ask "bon, what does this part mean?". Beside bon a voice bubble shows while they
 * speak: a waveform that moves with the mic level and the words as they are said (bubbleState.ts, Bubble.tsx, drawn in bon's
 * own bubble by features/buddy). Let go: the bubble says Thinking, then bon answers in the right-side panel (Layer.tsx,
 * the panel Explain what I highlight uses). Text only: miyagi never talks back. Speech becomes text on this Mac (the
 * miyagi-listen helper); only the words go to Claude, through the engine (bon.ask -> bon.answer).
 *
 * Off by default: Settings > "Talk to bon" (SettingsRow.tsx). It is also the learner's opt-in that runs the listener
 * while push to talk is off for launch (PTT_ENABLED, main/features/ptt.ts). Off: nothing here runs.
 * One overlay layer at z 49 (the island is 50, the lesson panel 40), like explain-select's. On the dashboard (Home, no
 * lesson, the home window in front) the hold and its answer are the bon row's instead (Dashboard.tsx, home.ts).
 */
import { defineFeature } from '../../core/registry'
import { VoiceAskLayer } from './Layer'
import './store'
import './home'
import './web'

export default defineFeature({ id: 'voice-ask', overlayLayers: [{ id: 'voice-ask', z: 49, Component: VoiceAskLayer }] })

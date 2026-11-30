/**
 * Feature: explain-select ("Explain what I highlight", Michael Nov 28: "If I highlight something, bon starts explaining.
 * Make it on the right side. Even when the step is done, I can still get something explained.")
 *
 * Highlight code in VS Code (the companion reports it, 0.0.9+) -> bon's Explain chip beside it -> the explanation in the
 * right column, with Simpler and More. Off by default: Settings > "Explain what I highlight" (SettingsRow.tsx).
 * Contract: selection.watch / selection.explain -> selection.seen / selection.explanation (shared/contracts/events.ts).
 * One overlay layer at z 49 (the island is 50, the lesson panel 40, bon's strokes 48). No island mode, no card.
 */
import { defineFeature } from '../../core/registry'
import { ExplainSelectLayer } from './Layer'
import './store'

export default defineFeature({ id: 'explain-select', overlayLayers: [{ id: 'explain-select', z: 49, Component: ExplainSelectLayer }] })

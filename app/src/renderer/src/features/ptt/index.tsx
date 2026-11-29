/**
 * Feature: ptt. Push to talk (hold Fn+Control, or Control+Option, to ask by voice). Main side: src/main/features/ptt.ts
 * (the miyagi-listen helper). This folder: the island's listening pill, the first-use Allow card, the final-text routing
 * (store.ts, route.ts) and the browser stage's mock helper (web.ts). Off with PTT_ENABLED = false (common/flags.ts), unless
 * the learner opts in to Talk to bon (features/voice-ask).
 *
 * Priority: both sit ABOVE the lesson cards (a session in flight must be visible), and below nothing the learner is
 * typing into (the launcher and settings are their own windows). The listening pill is pill-sized; the card is a card.
 * Each claims the island only while it has a reason to (store.ts: owned, released on every exit and after 65 s).
 */
import { PTT_ENABLED } from '../../../../common/flags'
import { defineFeature } from '../../core/registry'
import { AllowCard, CARD_W, ListeningPill, NotchRing } from './Island'
import { usePtt } from './store'
import './web'

// Talk to bon (features/voice-ask) runs the listener by the learner's opt-in while PTT_ENABLED is false: the feature is
// registered then too. Its listening pill is not shown while Talk to bon is on (bon's own bubble is the face of a hold);
// the first-use Allow card is. With neither, the helper never runs, so nothing here can become active.
export default defineFeature({
  id: 'ptt',
  islandModes: [
    {
      id: 'ptt-listening',
      priority: 84,
      useActive: () => usePtt((s) => PTT_ENABLED && !s.voiceAsk && s.owned && (s.ptt.phase === 'listening' || s.ptt.phase === 'sending')),
      Content: ListeningPill,
      notch: { useView: () => 'ears+drop', Right: NotchRing }
    },
    { id: 'ptt-card', priority: 82, width: CARD_W, useActive: () => usePtt((s) => (PTT_ENABLED || s.voiceAsk) && !!s.card && !s.owned), Content: AllowCard }
  ]
})

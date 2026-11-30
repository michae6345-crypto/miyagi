/**
 * Feature: whatsnew (agents/whats-new.md). A "What's new" log in Settings, and a small card shown once after an update.
 *
 *   44 wn-card   "What's new in miyagi" and up to three of the release's own lines · See all · Got it. The update
 *                cards (45) win; this one waits until neither wants the island. The same gating as theirs: the sign-in
 *                gate open, no lesson, no build, no pause, and QUIET_MS of all that.
 *
 * Main (src/main/features/whatsnew.ts) keeps the log from every release the update check reads, and says when the card
 * is wanted: a version above the one last seen whose notes are new. Offline-safe: never.
 * The page: Settings > About > What's new (Page.tsx, opened by the About row's View or See all).
 */
import { useEffect, useState } from 'react'
import { useGateOpen } from '../../core/gate'
import { useLesson } from '../../core/lesson'
import { defineFeature } from '../../core/registry'
import { useUpdates, wantsCard as updateOffer, wantsReady } from '../updates/store'
import { CARD_WIDTH, WhatsNewCard } from './Card'
import { cardActive, cardReady } from './log'
import { refresh, useWhatsNew, wantsCard } from './store'

const QUIET_MS = 4000

/** true once `on` has held for `ms` (false again the moment it drops). */
function useHeld(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!on) {
      setHeld(false)
      return
    }
    const t = setTimeout(() => setHeld(true), ms)
    return () => clearTimeout(t)
  }, [on, ms])
  return on && held
}

export default defineFeature({
  id: 'whatsnew',
  islandModes: [
    {
      id: 'wn-card',
      priority: 44,
      width: CARD_WIDTH,
      useActive: () => {
        const gateOpen = useGateOpen()
        const want = useWhatsNew((s) => wantsCard(s))
        const idle = useLesson((s) => !s.lesson && !s.building && !s.paused)
        const updateCard = useUpdates((s) => updateOffer(s) || wantsReady(s))
        const s = { gateOpen, want, idle, updateCard }
        const ready = cardReady(s)
        // Main's view once more during the quiet wait: offline-safe turned on since launch means no card.
        useEffect(() => {
          if (ready) void refresh()
        }, [ready])
        const settled = useHeld(ready, QUIET_MS)
        return cardActive({ ...s, settled })
      },
      Content: WhatsNewCard
    }
  ]
})

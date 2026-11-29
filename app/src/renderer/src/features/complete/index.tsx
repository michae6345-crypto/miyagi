/**
 * Feature: complete (A8 restyle, mockup Prog-Completion). The lesson-complete card, grown out of the notch island,
 * 408 wide, only while no lesson panel is open (the panel then shows it, see Panel.tsx "Where"). Priority 64: above a plain card (50, which carries the same card), the step-passed card (55) and the
 * success card (60), below the before-start sheet (65), an off-track (70) and a diagram (80): a diagram opened on top
 * closes back to this card.
 */
import { defineFeature } from '../../core/registry'
import { useDock } from '../../core/dock'
import { useOverlayWidth } from '../cards/store'
import { finishedSurface } from './fit'
import { CompletePanel, panelWidth } from './Panel'
import { RoomProbe } from './room'
import { useComplete } from './store'

export default defineFeature({
  id: 'complete',
  islandModes: [
    {
      id: 'complete',
      priority: 64,
      // Read at render time: the overlay's width can clamp it on a small display.
      get width() {
        return panelWidth(useOverlayWidth.getState().w)
      },
      useActive: () => {
        useOverlayWidth((s) => s.w)
        const card = useComplete((s) => !!s.card)
        // One finished state: while the lesson panel is open it shows the completion itself (drawer/v2/LessonPanel).
        const panelOpen = useDock((s) => s.open && !s.collapsed)
        return finishedSurface({ card, panelOpen }) === 'island'
      },
      Content: CompletePanel
    }
  ],
  // Reports how tall the card may grow, so Done / Start next lesson always stay on screen.
  overlayLayers: [{ id: 'complete-room', z: 1, Component: RoomProbe }]
})

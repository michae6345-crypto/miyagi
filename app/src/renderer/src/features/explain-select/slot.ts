/**
 * The right-side panel's one slot (Nov 28, BON-COACH-SPEC "one face"): a highlight's explanation (this feature) and a
 * spoken question's answer (features/voice-ask) open in the same place, so only one shows at a time. The newest claim
 * wins; the other closes itself (each store subscribes). Pure zustand, no bridge: safe to import from anywhere.
 */
import { create } from 'zustand'

export type PanelOwner = 'select' | 'voice'

export const usePanelSlot = create<{ owner?: PanelOwner }>(() => ({ owner: undefined }))

export function claimPanel(owner: PanelOwner): void {
  if (usePanelSlot.getState().owner !== owner) usePanelSlot.setState({ owner })
}

export function releasePanel(owner: PanelOwner): void {
  if (usePanelSlot.getState().owner === owner) usePanelSlot.setState({ owner: undefined })
}

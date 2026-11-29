/**
 * quit-confirm: the island asks before the quit key quits (demo test 1, G13). Main (main/features/quitKey.ts) sends
 * 'quit:confirm' {ms} on the first press; the ask shows for that long, and a second press in that time quits.
 * Once the ask is really drawn, the page tells main ('quit:shown'); without that, main quits at once.
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
import { askMs } from './text'

/** open: an ask is wanted. otherOpen: another notch app's panel is open, so the island draws nothing (main's mute). */
export const useQuitConfirm = create<{ open: boolean; otherOpen: boolean }>(() => ({ open: false, otherOpen: false }))

let timer: ReturnType<typeof setTimeout> | undefined
export function showQuitAsk(ms: number): void {
  clearTimeout(timer)
  if (!ms) return useQuitConfirm.setState({ open: false })
  useQuitConfirm.setState({ open: true })
  timer = setTimeout(() => useQuitConfirm.setState({ open: false }), ms)
}

/** The ask is on screen: main may wait for the second press. */
export function ackShown(): void {
  try {
    void bridge.invoke('quit:shown').catch(() => {})
  } catch {
    // no handler (browser stage, older main)
  }
}

bridge.onFeature('quit:confirm', (p) => showQuitAsk(askMs(p)))
bridge.onFeature('overlay:other-open', (open) => useQuitConfirm.setState({ otherOpen: open === true }))

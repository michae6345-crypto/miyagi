/**
 * quit-confirm: the island asks before the quit key quits (demo test 1, G13). Main (main/features/quitKey.ts) sends
 * 'quit:confirm' {ms} on the first press; the ask shows for that long, and a second press in that time quits.
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
import { askMs } from './text'

export const useQuitConfirm = create<{ open: boolean }>(() => ({ open: false }))

let timer: ReturnType<typeof setTimeout> | undefined
export function showQuitAsk(ms: number): void {
  clearTimeout(timer)
  if (!ms) return useQuitConfirm.setState({ open: false })
  useQuitConfirm.setState({ open: true })
  timer = setTimeout(() => useQuitConfirm.setState({ open: false }), ms)
}

bridge.onFeature('quit:confirm', (p) => showQuitAsk(askMs(p)))

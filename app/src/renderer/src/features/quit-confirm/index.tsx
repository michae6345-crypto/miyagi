/**
 * Feature: quit-confirm (demo test 1, G13). The quit key's first press shows "Press ⌃⌥Q again to quit" on the island
 * for about 2 s (store.ts). Pill-sized, priority 95: above every card for those 2 s, so the ask is always seen.
 */
import type { ReactNode } from 'react'
import { bridge } from '../../bridge'
import { defineFeature } from '../../core/registry'
import { color, pill, type2 } from '../../core/theme'
import { useQuitConfirm } from './store'
import { quitAskText } from './text'

function QuitAsk(): ReactNode {
  return (
    <div data-ui data-quit-ask className="flex items-center whitespace-nowrap" style={{ height: pill.height, padding: '0 16px', fontSize: type2.sm, color: color.text }} role="status" aria-live="polite">
      {quitAskText(bridge.platform.os === 'mac')}
    </div>
  )
}

export default defineFeature({
  id: 'quit-confirm',
  islandModes: [{ id: 'quit-confirm', priority: 95, useActive: () => useQuitConfirm((s) => s.open), Content: QuitAsk }]
})

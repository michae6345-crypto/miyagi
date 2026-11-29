/**
 * The global quit key, lesson safe (demo test 1, G13). main/index.ts registers it (common/shortcuts quitAccelerator)
 * and calls pressQuitKey. The first press asks on the island ("Press <quit key> again to quit", renderer
 * features/quit-confirm), and only a second press within CONFIRM_MS quits. The menu bar's Quit miyagi
 * (features/launch.ts) and ⌘Q are unchanged. When nothing could show the ask (the sign-in gate is closed, overlays are
 * hidden), one press quits, as before.
 */
import { defineMainFeature, type MainContext } from '../context'
import { overlaysHidden } from '../overlayHide'
import { quitFor } from './crashLog'
import { asksFirst, createQuitGate } from './quitKey/gate'

let ctx: MainContext | undefined
const gate = createQuitGate()

export function pressQuitKey(accelerator: string): void {
  const c = ctx
  const overlayVisible = !!c && !c.overlay.isDestroyed() && c.overlay.isVisible()
  if (!c || !asksFirst({ overlayVisible, overlaysHidden: overlaysHidden() })) return quitFor(`the quit key ${accelerator}`)
  const now = Date.now()
  if (gate.press(now) === 'quit') return quitFor(`the quit key ${accelerator}, pressed twice`)
  const ms = gate.armedUntil() - now
  console.log(`[tut] quit key ${accelerator}: asked on the island, press again within ${ms} ms to quit`)
  c.broadcast('quit:confirm', { ms })
}

export default defineMainFeature({
  id: 'quit-key',
  setup(c) {
    ctx = c
  }
})

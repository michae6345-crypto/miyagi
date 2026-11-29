/**
 * The global quit key, lesson safe (demo test 1, G13). main/index.ts registers it (common/shortcuts quitAccelerator)
 * and calls pressQuitKey. The first press asks on the island ("Press <quit key> again to quit", renderer
 * features/quit-confirm), and only a second press within CONFIRM_MS quits. The island answers 'quit:shown' once it
 * really drew the ask; with no answer within SHOWN_MS (launcher or Settings has the island, another notch app is open,
 * the page is hung) the key quits at once. The menu bar's Quit miyagi (features/launch.ts) and ⌘Q are unchanged. When
 * nothing could show the ask (the sign-in gate is closed, overlays are hidden), one press quits, as before.
 */
import { defineMainFeature, type MainContext } from '../context'
import { overlaysHidden } from '../overlayHide'
import { quitFor } from './crashLog'
import { asksFirst, createQuitKey } from './quitKey/gate'

let ctx: MainContext | undefined
let accel = 'the quit key'

const WHY = { once: '', twice: ', pressed twice', unseen: ', the island could not show the ask' } as const

const key = createQuitKey({
  now: Date.now,
  canAsk: () => {
    const c = ctx
    return !!c && asksFirst({ overlayVisible: !c.overlay.isDestroyed() && c.overlay.isVisible(), overlaysHidden: overlaysHidden() })
  },
  ask: (ms) => {
    console.log(`[tut] quit key ${accel}: asked on the island, press again within ${ms} ms to quit`)
    ctx?.broadcast('quit:confirm', { ms })
  },
  quit: (why) => quitFor(`the quit key ${accel}${WHY[why]}`),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>)
})

export function pressQuitKey(accelerator: string): void {
  accel = accelerator
  key.press()
}

export default defineMainFeature({
  id: 'quit-key',
  setup(c) {
    ctx = c
    c.handle('quit:shown', () => key.shown())
    // Quitting any other way (menu, ⌘Q, the updater): no late quit from the ask's timer, and no second quit from a
    // press while the engine stops (the key stays registered until will-quit).
    c.app.on('before-quit', () => key.stop())
  }
})

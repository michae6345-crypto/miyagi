/**
 * Hidden offline-safe mode (main/offlineSafe.ts), told to the renderer: bridge.invoke('offline-safe:get') -> boolean.
 * The errors feature reads it once, so the lesson panel's link gate never waits on the Mac's own offline signal while
 * the mode is on (the live demo runs offline on purpose). Read-only, no network.
 */
import { defineMainFeature } from '../context'
import { offlineSafe } from '../offlineSafe'

export default defineMainFeature({
  id: 'offline-safe',
  setup(ctx) {
    ctx.handle('offline-safe:get', () => offlineSafe())
  }
})

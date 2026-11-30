/**
 * The architecture map's Esc (renderer features/arch-map/keys.ts). The overlay window never takes the keyboard
 * (focusable: false), so Esc can't reach the board drawn there. While the board is open the renderer asks
 * bridge.invoke('arch-map:esc', true) and main binds a global Escape; a press is broadcast as 'arch-map:esc' (the
 * renderer ends the map and closes the diagram) and the key is let go at once. It is also let go on
 * invoke('arch-map:esc', false), on lesson.ended, after CAP_MS whatever happens (so a lost "false" never eats Esc for
 * long), and on will-quit. When it lets go on its own (the cap, lesson.ended) it broadcasts 'arch-map:esc-released',
 * so the renderer knows to ask again. If another app holds Escape the bind fails: that is only logged (the board's own
 * close, Done and Smaller view still end it).
 */
import { globalShortcut } from 'electron'
import { defineMainFeature } from '../context'

export const ESC_KEY = 'Escape'
export const CHANNEL = 'arch-map:esc'
/** Broadcast when main lets go of Escape on its own (renderer features/arch-map/keys.ts RELEASED_CHANNEL). */
export const RELEASED = 'arch-map:esc-released'
/** The longest Escape stays bound in one go. */
export const CAP_MS = 10 * 60 * 1000

export default defineMainFeature({
  id: 'arch-map',
  setup(ctx) {
    let bound = false
    let cap: ReturnType<typeof setTimeout> | undefined

    const release = (): void => {
      clearTimeout(cap)
      cap = undefined
      if (!bound) return
      bound = false
      try {
        globalShortcut.unregister(ESC_KEY)
      } catch (err) {
        console.warn('[arch-map] could not let go of Escape', err)
      }
    }

    /** Let go on main's own account (the cap, the lesson ending): the renderer stops counting on it being held. */
    const letGo = (): void => {
      const was = bound || cap !== undefined
      release()
      if (was) ctx.broadcast(RELEASED)
    }

    const bind = (): boolean => {
      if (!bound) {
        try {
          bound = globalShortcut.register(ESC_KEY, () => {
            release()
            ctx.broadcast(CHANNEL)
          })
        } catch (err) {
          console.warn('[arch-map] could not bind Escape', err)
          bound = false
        }
        if (!bound) {
          console.warn('[arch-map] Escape is taken: the board closes with its own buttons')
          return false
        }
      }
      clearTimeout(cap)
      cap = setTimeout(letGo, CAP_MS)
      return true
    }

    ctx.handle(CHANNEL, (on) => {
      if (on === true) return bind()
      release()
      return false
    })
    ctx.engine.onEvent((e) => {
      if (e.type === 'lesson.ended') letGo()
    })
    ctx.app.on('will-quit', release)
  }
})

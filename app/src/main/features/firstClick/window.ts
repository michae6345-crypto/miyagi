/**
 * The click catcher window (G5, see ./catcher.ts for why). Electron only; main/features/overlay-raise.ts drives it.
 *
 * A transparent, non-activating panel that can't take focus (the overlay's own options), one level under the overlay,
 * over the island's box. It never shows a page of its own (about:blank). Every press, release and move it gets goes to
 * the overlay's page at the same screen point, and nothing is handled here. macOS only: the Windows overlay keeps its
 * own path (main/features/windows.ts).
 */
import { BrowserWindow, type BrowserWindowConstructorOptions, type MouseInputEvent } from 'electron'
import type { Rect } from '../../platform'
import { FORWARD, sameBox, toOverlay, type Box } from './catcher'

export type Catcher = {
  /** Cover this box, or hide when undefined. Cheap when nothing changed. */
  sync(box: Box | undefined): void
  destroy(): void
}

type Deps = {
  overlay: BrowserWindow
  options: (bounds: Rect) => BrowserWindowConstructorOptions
  raise: (win: BrowserWindow, relativeLevel?: number) => void
}

export function createCatcher(d: Deps): Catcher {
  let win: BrowserWindow | undefined
  let last: Box | undefined
  let shown = false

  const forward = (m: MouseInputEvent): void => {
    const o = d.overlay
    if (!win || win.isDestroyed() || o.isDestroyed()) return
    const p = toOverlay(win.getContentBounds(), o.getContentBounds(), m)
    const base = { x: p.x, y: p.y, modifiers: m.modifiers }
    // The page learns where the pointer is first, so the press lands on the button under it (and its hover asks main
    // for the mouse, which takes the next press directly).
    if (m.type === 'mouseDown') o.webContents.sendInputEvent({ ...base, type: 'mouseMove' })
    o.webContents.sendInputEvent({ ...base, type: m.type, button: m.button ?? 'left', clickCount: m.clickCount ?? 1 })
  }

  const make = (b: Box): BrowserWindow => {
    const w = new BrowserWindow({
      ...d.options({ x: b.x, y: b.y, width: b.w, height: b.h }),
      focusable: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
    })
    // Said out loud: a transparent window that never set this lets clicks through where it draws nothing.
    w.setIgnoreMouseEvents(false)
    d.raise(w, -1) // under the overlay: once the overlay takes the mouse, it gets the press itself
    w.webContents.on('before-mouse-event', (e, m) => {
      if (!FORWARD.has(m.type)) return
      e.preventDefault()
      forward(m)
    })
    void w.loadURL('about:blank')
    return w
  }

  return {
    sync(box) {
      if (process.platform !== 'darwin' || d.overlay.isDestroyed()) return
      if (!box) {
        if (shown && win && !win.isDestroyed()) win.hide()
        shown = false
        return
      }
      if (!win || win.isDestroyed()) {
        win = make(box)
        last = undefined
      }
      if (!sameBox(box, last)) {
        win.setBounds({ x: box.x, y: box.y, width: box.w, height: box.h })
        last = box
      }
      if (!shown) {
        win.showInactive()
        shown = true
      }
    },
    destroy() {
      if (win && !win.isDestroyed()) win.destroy()
      win = undefined
      shown = false
    }
  }
}

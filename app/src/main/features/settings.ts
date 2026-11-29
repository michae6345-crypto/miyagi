/**
 * Main-process side of Settings (renderer: src/renderer/src/features/settings/).
 *
 *   - Your own key is gone (Michael, Nov 29): every model call goes through miyagi-cloud. No key field, no save, no
 *     test. On every launch the keys file an older build left (userData/keys.bin, OWN_KEY_FILES) is deleted unread,
 *     without a prompt, so an upgrade leaves no key on this Mac.
 *   - config.keys still goes out on every (re)connect with every provider name EMPTY (keys.ts fullPayload): main/engine.ts
 *     adds the install token to it, and the empty names clear any key an older build handed this engine.
 *   - One focusable window, route `settings`, covering the overlay's display like the launcher, so its sheet
 *     can grow out of the island's exact rect and collapse back into it. Hidden until opened; hidden windows
 *     never take focus.
 *   - Never opens by itself: the learner opens it (gear, launcher, ⌘,).
 *
 * Handles (bridge.invoke from any window):
 *   settings:open     ({section}?) grow the sheet out of the island on that section (openSettings(section) in the
 *                     renderer, core/surfaces); already open: switch to the section
 *   settings:about    → {version} for the sidebar's foot
 *   settings:delete   Privacy › Delete my data: the leftover keys file, data.delete {} to the engine, the sign-in files (settings/erase.ts
 *                     SIGN_IN_FILES: auth.bin, login.json, cloud-link.json) → {ok, keys: KeysView, signIn}. signIn
 *                     false: a sign-in file stayed. The renderer then resets the prefs and calls auth:sign-out (auth.ts
 *                     owns the session in memory and revokes it).
 *   settings:get      → KeysView: every key unset, plus whether this Mac has secure storage
 *   settings:island   → the island's current size (the sheet collapses onto it)
 *   settings:hidden   the sheet finished collapsing: hide the window, hand focus back
 * No settings:save / settings:test any more: an older renderer calling them gets a rejected invoke.
 * Broadcasts: settings:open {from, section}, settings:section {section}, settings:close (blur).
 */
import { safeStorage, screen, type BrowserWindow } from 'electron'
import { cmd } from '../../common/wire'
import { defineMainFeature } from '../context'
import { focusPanel, holdKeyboard, returnFocus } from '../platform'
import { previousApp } from './front-app'
import { OWN_KEY_FILES, removeFiles, SIGN_IN_FILES } from './settings/erase'

/** How long the closed sheet's window keeps catching clicks (see hide()). */
const CATCH_MS = 400
import { emptyView, fullPayload, isSection, type AboutView, type DeleteResult, type KeyStatus, type KeysView, type Section } from '../../renderer/src/features/settings/keys'

/** Linux can fall back to a hard-coded password ("basic_text"): that's not secure storage. */
function secureStorage(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false
  return true
}

export default defineMainFeature({
  id: 'settings',
  setup(ctx) {
    const userData = ctx.app.getPath('userData')
    const secure = secureStorage()
    let lastStatus: KeyStatus | undefined

    // An upgrade from a build with Your own key: delete the stored key, unread, no prompt (every launch: cheap, idempotent).
    if (!removeFiles(userData, OWN_KEY_FILES)) console.warn('[settings] an old keys file could not be removed')

    const view = (): KeysView => ({ keys: emptyView(), secure, status: lastStatus })
    /** Every name, always empty. While offline the engine link drops it; onOpen re-sends. */
    const sendKeys = (): void => ctx.engine.send(cmd('config.keys', fullPayload()))

    // ---- the window ---------------------------------------------------------------------------

    const win: BrowserWindow = ctx.createWindow('settings', { ...ctx.overlayOptions(ctx.overlay.getBounds()), focusable: true })
    ctx.raise(win)
    win.setBounds(ctx.overlay.getBounds()) // after raising, so macOS lets it cover the menu bar (as core does)
    // While open it covers the display: the engine's screen reader should ignore it.
    ctx.reportBounds(win)

    let open = false

    let hideTimer: ReturnType<typeof setTimeout> | undefined
    const show = (section?: Section): void => {
      if (win.isDestroyed()) return
      if (open) {
        if (section) ctx.broadcast('settings:section', { section })
        win.focus()
        return
      }
      clearTimeout(hideTimer)
      open = true
      // Key without activating miyagi (platform.ts focusPanel): showInactive, then focus.
      focusPanel(win)
      // Not key a moment later (the app behind kept the keys, as the launcher saw in Michael's test 10): ask again, as a
      // panel only. Settings opens with no field focused, so it never activates miyagi (platform.ts keyStep).
      holdKeyboard(win, { app: ctx.app, isOpen: () => open, fieldFocused: () => false, appWindowOpen: () => false })
      ctx.raise(win)
      // The renderer starts the sheet on this exact shape, then yields the island once it has painted.
      ctx.broadcast('settings:open', { from: ctx.islandSize(), section })
    }

    // The sheet has already collapsed when this runs. The (transparent, full-screen) window stays up CATCH_MS longer, so
    // a click aimed at the sheet's ✕ lands here instead of falling through the overlay to the wallpaper (Michael's
    // test 11: macOS "click wallpaper to reveal desktop" took the whole screen away).
    const hide = (): void => {
      if (!open || win.isDestroyed()) return
      open = false
      ctx.yieldIsland(false) // in case the renderer's island:return didn't make it (reload mid-close)
      clearTimeout(hideTimer)
      hideTimer = setTimeout(() => {
        if (open || win.isDestroyed()) return
        win.hide()
        returnFocus(ctx.app, ctx.overlay, previousApp())
      }, CATCH_MS)
    }

    // Clicking elsewhere: collapse back into the island (the renderer animates, then calls settings:hidden).
    win.on('blur', () => open && ctx.broadcast('settings:close'))
    // A renderer that (re)loads starts closed: don't leave an invisible full-screen window holding the mouse.
    win.webContents.on('did-finish-load', () => hide())

    screen.on('display-metrics-changed', () => {
      // After core has moved the overlay (its listener was registered first).
      setTimeout(() => !win.isDestroyed() && win.setBounds(ctx.overlay.getBounds()))
    })

    // ---- the engine ---------------------------------------------------------------------------

    ctx.engine.onOpen(sendKeys)

    ctx.engine.onEvent((e) => {
      if (e.type !== 'config.status') return
      lastStatus = e.payload
      // Never opens by itself (Adrian, Sat 5 PM): the learner opens Settings (gear, launcher, ⌘,).
    })

    // ---- IPC ----------------------------------------------------------------------------------

    ctx.handle('settings:open', (p) => show(isSection((p as { section?: unknown } | undefined)?.section) ? (p as { section: Section }).section : undefined))
    ctx.handle('settings:about', (): AboutView => ({ version: ctx.app.getVersion() }))
    ctx.handle('settings:delete', (): DeleteResult => {
      // An old keys file (normally gone since launch) goes too; then the sign-in (ROADMAP 5.4).
      // ok false still means "nothing was removed": the keys file is tried first.
      if (!removeFiles(userData, OWN_KEY_FILES)) return { ok: false, keys: view() }
      // The engine's part (lesson notes, proofs, the skill record, activity): data.delete with no `what` is Delete my data.
      // engine.ts drops it for an engine that doesn't list data.delete in its hello.
      ctx.engine.send(cmd('data.delete', {}))
      const signIn = removeFiles(userData, SIGN_IN_FILES)
      if (!signIn) console.warn('[settings] a sign-in file could not be removed')
      return { ok: true, keys: view(), signIn }
    })
    ctx.handle('settings:get', () => view())
    ctx.handle('settings:island', () => ctx.islandSize())
    ctx.handle('settings:hidden', () => hide())
  }
})

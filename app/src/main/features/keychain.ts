/**
 * Main: the refused-Keychain notice (Linear MIC-186). When the learner clicks Deny on the macOS Keychain prompt at
 * sign-in, auth.bin is not written (main/secureStore.ts): miyagi stays signed in for this run only, and every later
 * launch asks to sign in again with no reason given. This makes that visible, and lets the learner fix it now.
 *
 *   keychain:get    → KeychainView: { refused } (the last save of auth.bin this run was refused)
 *   keychain:retry  → KeychainView after asking the Keychain again and writing the session (Try again)
 *   broadcast 'keychain' KeychainView on every save of auth.bin (renderer: bridge.onFeature('keychain'))
 *
 * auth.ts is not touched: it already saves through writeSecure, and secureStore reports each save's outcome. A
 * sign-out removes auth.bin, which clears the notice. The session keeps working this run whatever the answer.
 */
import { join } from 'node:path'
import { defineMainFeature } from '../context'
import { onSecureSave, retrySecure, saveRefused } from '../secureStore'

export type KeychainView = { refused: boolean }

/** The file auth.ts keeps the session in (features/auth.ts). */
export const SESSION_FILE = 'auth.bin'

export default defineMainFeature({
  id: 'keychain',
  setup(ctx) {
    const file = join(ctx.app.getPath('userData'), SESSION_FILE)
    const view = (): KeychainView => ({ refused: saveRefused(file) })
    const off = onSecureSave((f) => {
      if (f === file) ctx.broadcast('keychain', view())
    })
    ctx.app.on('before-quit', off)
    ctx.handle('keychain:get', view)
    ctx.handle('keychain:retry', async (): Promise<KeychainView> => {
      await retrySecure(file)
      return view()
    })
  }
})

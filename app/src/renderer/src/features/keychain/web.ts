/**
 * Feature: keychain. Browser-stage stand-ins for src/main/features/keychain.ts (nothing here runs in Electron).
 *
 *   &keychain=refused   the sign-in was not saved: the notice shows in the home sidebar; Try again saves it
 *   &keychain=stuck     Try again is refused too ("Still not saved.")
 */
import { isElectron, registerWebHandler } from '../../bridge'

if (!isElectron) {
  const mode = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('keychain') : null
  let refused = mode === 'refused' || mode === 'stuck'
  registerWebHandler('keychain:get', () => ({ refused }))
  registerWebHandler('keychain:retry', async () => {
    await new Promise((r) => setTimeout(r, 600))
    if (mode !== 'stuck') refused = false
    return { refused }
  })
}

/**
 * Feature: settings. The computer in Settings copy: "this Mac" on macOS, "this computer" on Windows (the same words as
 * onboarding/device.ts). privacy/facts.ts keeps the Mac wording because web/privacy.md quotes it and facts.test.ts
 * checks it; the rows pass their text through here() so Windows reads its own words.
 */
import { bridge } from '../../bridge'

export const isMac = (): boolean => bridge.platform.os === 'mac'

/** Mac wording in, this computer's wording out. A Mac gets the text unchanged. */
export function here(text: string): string {
  if (isMac()) return text
  return text
    .replace(/Locked by your Keychain/g, 'Encrypted by Windows')
    .replace(/your Mac’s Keychain/g, 'Windows’ protected storage')
    .replace(/\bthis Mac\b/g, 'this computer')
    .replace(/\bThis Mac\b/g, 'This computer')
}

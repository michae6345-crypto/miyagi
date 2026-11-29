/**
 * Main: is Electron's safeStorage usable this launch? Asked ONCE per launch and shared by auth.bin (features/auth.ts),
 * install.bin (features/cloud.ts). (settings.ts no longer stores a key, so it never asks.) Never throws.
 *
 * Why once (Nov 29, Eyuel: the Keychain asked for the login password about three times on every launch): on macOS
 * safeStorage.isEncryptionAvailable() reads the "miyagi Safe Storage" Keychain item, and when the learner presses Deny
 * or Cancel (or the item belongs to an earlier build's signature) nothing is cached, so every later call asks again.
 * Each feature checked it on its own, and each decryptString/encryptString checks it again inside Electron. Now the
 * first answer stands for the whole launch: allowed, the key is cached by Chromium and nothing asks again; refused,
 * miyagi starts without the stored login and tokens (kept in memory for this run) and asks again only on the next launch.
 *
 * Not covered: Chromium's cookie store (fuse enableCookieEncryption, electron-builder.yml) reads the same key on its
 * own, so a refused or mismatched item may still ask once more from there. The real cure is one stable signature.
 *
 * Linux can fall back to a hard-coded password ("basic_text"): that's not secure storage.
 */
import { safeStorage } from 'electron'

let available: boolean | undefined

export function secureStorageAvailable(read: Pick<typeof safeStorage, 'isEncryptionAvailable' | 'getSelectedStorageBackend'> = safeStorage): boolean {
  if (available !== undefined) return available
  try {
    available = read.isEncryptionAvailable() && !(process.platform === 'linux' && read.getSelectedStorageBackend() === 'basic_text')
  } catch {
    available = false
  }
  return available
}

/** Tests: forget this launch's answer. */
export function resetSecureStorageForTests(): void {
  available = undefined
}

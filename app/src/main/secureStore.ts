/**
 * Main: miyagi's encrypted files (auth.bin in features/auth.ts, install.bin in features/cloud.ts) through Electron's
 * ASYNC safeStorage. Never throws, never blocks the main process.
 *
 * Why (Nov 29, Eyuel: "it would open the starting window, immediately close, and ask for the miyagi Safe Storage login,
 * again and again", three times, then it opened): the sync safeStorage calls read the "miyagi Safe Storage" Keychain item
 * ON THE MAIN THREAD. When macOS asks for the login password (an item an earlier build's signature made, or Deny), main
 * froze under the dialog: no splash, no window, it looked like miyagi quit. And nothing is cached after a Deny, so each
 * store and each call asked again.
 *   secureReady()            isAsyncEncryptionAvailable(), asked ONCE per launch (after app ready) for every store
 *   readSecure(file)         the file's text, or undefined (none, refused, or not ours to read): start without it
 *   writeSecure(file, text)  encrypt + write-then-rename (0600), one at a time per file, the last call wins;
 *                            text undefined removes the file. false = not saved (kept for this run only)
 * Data the old sync encryptString wrote reads fine with decryptStringAsync (Electron 45 docs).
 *
 * Not covered: Chromium's cookie store (fuse enableCookieEncryption, electron-builder.yml) reads the same key on its
 * own, so a refused or mismatched item may still ask once more from there. The real cure is one stable signature.
 * Linux can fall back to a hard-coded password ("basic_text"): that's not secure storage.
 */
import { safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

type Api = Pick<typeof safeStorage, 'isAsyncEncryptionAvailable' | 'decryptStringAsync' | 'encryptStringAsync' | 'getSelectedStorageBackend'>

let ready: Promise<boolean> | undefined

export function secureReady(api: Api = safeStorage): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (process.platform === 'linux' && api.getSelectedStorageBackend() === 'basic_text') return false
      return (await api.isAsyncEncryptionAvailable()) === true
    } catch {
      return false
    }
  })()
  return ready
}

export async function readSecure(file: string, api: Api = safeStorage): Promise<string | undefined> {
  try {
    if (!existsSync(file)) return undefined
    if (!(await secureReady(api))) return undefined
    const before = chains.get(file)
    const out = await api.decryptStringAsync(readFileSync(file))
    // The key was rotated: write it again under the current one (best effort), only if nothing wrote or removed the
    // file while it was read (a newer write must never be overwritten with the old text).
    if (out.shouldReEncrypt && chains.get(file) === before) void writeSecure(file, out.result, api)
    return out.result
  } catch {
    return undefined // never the error: it can quote the input
  }
}

const chains = new Map<string, Promise<boolean>>()

export function writeSecure(file: string, text: string | undefined, api: Api = safeStorage): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const tmp = `${file}.tmp`
    try {
      if (text === undefined) {
        for (const f of [file, tmp]) rmSync(f, { force: true })
        return true
      }
      if (!(await secureReady(api))) return false
      const buf = await api.encryptStringAsync(text)
      writeFileSync(tmp, buf, { mode: 0o600 })
      renameSync(tmp, file)
      return true
    } catch {
      return false
    }
  }
  const next = (chains.get(file) ?? Promise.resolve(true)).then(run, run)
  chains.set(file, next)
  return next
}

/** Tests: forget this launch's answer. */
export function resetSecureStorageForTests(): void {
  ready = undefined
  chains.clear()
}

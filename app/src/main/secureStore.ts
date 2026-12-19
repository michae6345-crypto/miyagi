/**
 * Main: miyagi's encrypted files (auth.bin in features/auth.ts, install.bin in features/cloud.ts) through Electron's
 * ASYNC safeStorage. settings.ts stores no key since Nov 29 (#312) and never touches the Keychain. Never throws, never blocks the main process.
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
 *   saveRefused(file)        the last save of this file was refused (MIC-186: the learner clicked Deny)
 *   onSecureSave(fn)         hears every save's outcome: fn(file, refused)
 *   retrySecure(file)        "Try again": asks the Keychain again and writes the refused text. true = saved now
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
/** What `ready` answered, once it has: false lets retrySecure ask again. */
let readyAnswer: boolean | undefined

export function secureReady(api: Api = safeStorage): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (process.platform === 'linux' && api.getSelectedStorageBackend() === 'basic_text') return false
      return (await api.isAsyncEncryptionAvailable()) === true
    } catch {
      return false
    }
  })().then((ok) => ((readyAnswer = ok), ok))
  return ready
}

export async function readSecure(file: string, api: Api = safeStorage): Promise<string | undefined> {
  try {
    if (!existsSync(file)) return undefined
    if (!(await secureReady(api))) return undefined
    // shouldReEncrypt (a rotated key) is not acted on here: a read never writes, so it can never put old text back over
    // a newer write. The next save writes under the current key anyway.
    return (await api.decryptStringAsync(readFileSync(file))).result
  } catch {
    return undefined // never the error: it can quote the input
  }
}

const chains = new Map<string, Promise<boolean>>()
/**
 * MIC-186: the text of each file whose last save was refused, in memory for this run only. The caller holds the same
 * text in memory anyway (auth.ts keeps the session for this run), so this adds nothing new to steal. Cleared by the
 * next save that works, and by a removal (sign-out).
 */
const refused = new Map<string, string>()
const listeners = new Set<(file: string, refused: boolean) => void>()

/** The last save of `file` this run was refused (Deny on the Keychain prompt, or no secure storage at all). */
export const saveRefused = (file: string): boolean => refused.has(file)

/** Hear every save's outcome. Returns the unsubscribe. */
export function onSecureSave(fn: (file: string, refused: boolean) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** One write, queued behind the others to the same file. `text` is read when the write runs (retry: the latest). */
function queue(file: string, text: () => string | undefined, api: Api, again = false): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    // A retry whose refusal is gone by now (a later save worked, or a sign-out removed the file): nothing to do.
    if (again && !refused.has(file)) return true
    const t = text()
    const tmp = `${file}.tmp`
    let ok = false
    try {
      if (t === undefined) {
        for (const f of [file, tmp]) rmSync(f, { force: true })
        ok = true
      } else {
        // "Try again" after a refusal: forget this launch's no, so the Keychain is asked once more.
        if (again && readyAnswer === false) {
          ready = undefined
          readyAnswer = undefined
        }
        if (await secureReady(api)) {
          const buf = await api.encryptStringAsync(t)
          writeFileSync(tmp, buf, { mode: 0o600 })
          renameSync(tmp, file)
          ok = true
        }
      }
    } catch {
      ok = false
    }
    if (ok || t === undefined) refused.delete(file)
    else refused.set(file, t)
    for (const fn of listeners) {
      try {
        fn(file, refused.has(file))
      } catch {
        // a listener never breaks a save
      }
    }
    return ok
  }
  const next = (chains.get(file) ?? Promise.resolve(true)).then(run, run)
  chains.set(file, next)
  return next
}

export function writeSecure(file: string, text: string | undefined, api: Api = safeStorage): Promise<boolean> {
  return queue(file, () => text, api)
}

/**
 * "Try again" (MIC-186): write the text whose save was refused, asking the Keychain again. true = saved now, or
 * nothing waits (a later save already worked, or the learner signed out).
 */
export function retrySecure(file: string, api: Api = safeStorage): Promise<boolean> {
  if (!refused.has(file)) return Promise.resolve(true)
  // A refusal still waiting at run time is retried; if a later save or a removal ran first, there is nothing to do.
  return queue(file, () => refused.get(file), api, true)
}

/** Tests: forget this launch's answer. */
export function resetSecureStorageForTests(): void {
  ready = undefined
  readyAnswer = undefined
  chains.clear()
  refused.clear()
}

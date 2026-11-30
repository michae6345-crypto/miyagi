/**
 * Auto-install helper: the facts about this copy that decide whether it may update itself (install.ts
 * selfUpdateAbility reads them), and the staging folder's housekeeping.
 *
 *   locate(execPath, ...)    the running bundle (after realpath) and the allowed places (their folders after
 *                            realpath); writable or not
 *   tidy(dir, keep)          remove every version folder in <userData>/updates but `keep` (a .part, an old stage)
 */
import { accessSync, constants, readdirSync, realpathSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { allowedBundles, bundleOf } from '../../../renderer/src/features/updates/install'

export const realpathOrUndefined = (p: string): string | undefined => {
  try {
    return realpathSync(p)
  } catch {
    return undefined
  }
}

export const isWritable = (p: string): boolean => {
  try {
    accessSync(p, constants.W_OK)
    return true
  } catch {
    return false
  }
}

export type Located = { bundle?: string; allowed: string[]; writable: boolean }

export function locate(
  execPath: string,
  allowed: readonly string[],
  realpath: (p: string) => string | undefined = realpathOrUndefined,
  writable: (p: string) => boolean = isWritable
): Located {
  const raw = bundleOf(execPath)
  const bundle = raw ? realpath(raw) : undefined
  // Only the folder is resolved (a symlinked home), never the bundle itself: a miyagi.app that is a link to a copy
  // elsewhere resolves to that copy, which is then not an allowed place.
  const places = allowed.map((p) => {
    const parent = realpath(dirname(p))
    return parent ? join(parent, basename(p)) : p
  })
  return { bundle, allowed: places, writable: !!bundle && writable(bundle) && writable(dirname(bundle)) }
}

export const defaultAllowed = (home: string): string[] => allowedBundles(home)

/** A version folder name (what main creates under updates/). Anything else there (swap.sh, swap.log) stays. */
const VERSION_DIR = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,200})?$/

export function tidy(dir: string, keep?: string): void {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (name === keep || !VERSION_DIR.test(name)) continue
    try {
      rmSync(join(dir, name), { recursive: true, force: true })
    } catch {
      /* next launch tries again */
    }
  }
}

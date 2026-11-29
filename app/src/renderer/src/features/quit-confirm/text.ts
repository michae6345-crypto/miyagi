/** quit-confirm's pure parts (test/quitKey.test.ts runs them with node --test). */
import { acceleratorLabel, quitAccelerator } from '../../../../common/shortcuts'

/** The words on the island, with the quit key's label from common/shortcuts (never typed by hand). */
export function quitAskText(mac: boolean): string {
  return `Press ${acceleratorLabel(quitAccelerator(mac), mac)} again to quit`
}

/** How long to show the ask: main's window, kept sane (a bad payload shows nothing). */
export function askMs(payload: unknown): number {
  const ms = Number((payload as { ms?: unknown } | null)?.ms)
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : 0
}

/**
 * Feature: keychain (Linear MIC-186). Whether this run's sign-in could not be saved (the learner clicked Deny on the
 * Keychain prompt), from src/main/features/keychain.ts:
 *
 *   refused   keychain:get at load, every feat:keychain broadcast, and Try again's answer
 *   busy      Try again is running (the Keychain may be asking right now)
 *   still     Try again ran and the save was refused again
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
// Stage stand-ins first: the keychain:get below runs at load.
import './web'

export type KeychainView = { refused: boolean }
type State = { refused: boolean; busy: boolean; still: boolean }

export const useKeychain = create<State>(() => ({ refused: false, busy: false, still: false }))
const set = useKeychain.setState
const get = useKeychain.getState

const isView = (v: unknown): v is KeychainView => !!v && typeof v === 'object' && typeof (v as KeychainView).refused === 'boolean'

/** Take main's view. A save that worked clears the notice and its "still" line. */
export function take(v: unknown): void {
  if (!isView(v)) return
  set(v.refused ? { refused: true } : { refused: false, still: false })
}

bridge
  .invoke<KeychainView>('keychain:get')
  .then(take)
  .catch(() => undefined)
bridge.onFeature('keychain', take)

/** Try again: ask the Keychain once more and save the session. */
export async function retrySave(): Promise<void> {
  if (get().busy) return
  set({ busy: true })
  const v = await bridge.invoke<KeychainView>('keychain:retry').catch(() => undefined)
  take(v)
  set({ busy: false, still: get().refused })
}

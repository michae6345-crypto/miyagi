/**
 * Feature: account. The account window's state: the account (or null: signed out / no backend) and a short line for actions that are not live yet. Memory only: nothing here goes to localStorage or a log.
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
import { cleanAccount, type Account, type AccountLink } from './model'

type State = {
  account: Account | null
  loaded: boolean
  /** One calm line under the surface ("Sign in is not live yet. Nothing was sent."). */
  note?: string
}

export const useAccount = create<State>(() => ({ account: null, loaded: false }))

let noteTimer: ReturnType<typeof setTimeout> | undefined
export function say(note: string): void {
  clearTimeout(noteTimer)
  useAccount.setState({ note })
  noteTimer = setTimeout(() => useAccount.setState({ note: undefined }), 5000)
}

export async function loadAccount(): Promise<void> {
  const account = await bridge.invoke<unknown>('account:get').then(cleanAccount, () => null)
  useAccount.setState({ account, loaded: true })
}

/** Open one of main's fixed account links in the browser. Never a URL from here. */
export function openLink(link: AccountLink): void {
  bridge.invoke<boolean>('account:open', link).then(
    (ok) => {
      if (!ok) say('That page is not available yet.')
    },
    () => say('That page is not available yet.')
  )
}

/** Sign out: nothing is stored on this Mac in this push, so it only forgets the account in this window. */
export function signOut(): void {
  bridge.invoke('account:sign-out').catch(() => undefined)
  useAccount.setState({ account: null })
}

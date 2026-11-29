/**
 * Feature: settings. What the sheet still needs from main's key store: whether secure storage is there (Privacy's
 * line) and the view after Privacy › Delete. Your own key is gone (Michael, Nov 29): every model call goes through
 * miyagi-cloud, so there is nothing to type, save or test here any more. `settings:get` answers an empty view.
 */
import { useCallback, useEffect, useState } from 'react'
import { bridge } from '../../bridge'
import type { KeysView } from './keys'

export type KeyFlow = {
  view?: KeysView
  /** After Privacy › Delete: main's new view. */
  replaceView: (v: KeysView) => void
}

/** `_live` is kept so callers mount it the same way as before. */
export function useKeyFlow(_live: boolean): KeyFlow {
  const [view, setView] = useState<KeysView>()
  useEffect(() => {
    let on = true
    bridge
      .invoke<KeysView>('settings:get')
      .then((v) => on && setView(v))
      .catch(() => {})
    return () => {
      on = false
    }
  }, [])
  const replaceView = useCallback((v: KeysView): void => setView(v), [])
  return { view, replaceView }
}

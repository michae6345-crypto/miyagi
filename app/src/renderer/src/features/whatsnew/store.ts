/**
 * Feature: whatsnew. The view main keeps (src/main/features/whatsnew.ts) plus what the card shows right now.
 *
 *   view      WnView from whatsnew:get at load and every feat:whatsnew broadcast (or an invoke's answer)
 *   visible   the card is on the island (Esc closes it: seen)
 *   busy      Got it / See all is on its way to main
 *
 * See all opens the Settings sheet on About > What's new: main broadcasts whatsnew:page to every window, and only the
 * window that draws the sheet (route "settings"; the one stage page) opens the page (pageOpen.ts).
 */
import { create } from 'zustand'
import { bridge, isElectron } from '../../bridge'
import { onUi } from '../../core/bus'
import { openSettings } from '../../core/surfaces'
import type { WnView } from './log'
import { jumpToWhatsNew } from './pageOpen'
// Stage stand-ins first: the whatsnew:get below runs at load.
import './web'

type State = { view?: WnView; visible: boolean; busy?: 'seen' | 'all' }

export const useWhatsNew = create<State>(() => ({ view: undefined, visible: false, busy: undefined }))
const set = useWhatsNew.setState
const get = useWhatsNew.getState

function isView(v: unknown): v is WnView {
  return !!v && typeof v === 'object' && typeof (v as WnView).current === 'string' && Array.isArray((v as WnView).entries)
}
const take = (v: unknown): void => {
  if (isView(v)) set({ view: v })
}

/** Ask main again (at load, and just before the card would show: offline-safe may have been turned on since). */
export function refresh(): Promise<void> {
  return bridge
    .invoke<WnView>('whatsnew:get')
    .then(take)
    .catch(() => undefined)
}
void refresh()
bridge.onFeature('whatsnew', take)

/** Only the window that draws the Settings sheet follows See all (in the stage there is one page for everything). */
const sheetHere = (): boolean => !isElectron || location.hash.replace(/^#\/?/, '') === 'settings'
bridge.onFeature('whatsnew:page', () => {
  if (sheetHere()) jumpToWhatsNew()
})

export const wantsCard = (s: State): boolean => !!s.view?.card?.notes.length

/** Got it (and Esc): the card goes for good, until a version with new notes. */
export async function gotIt(): Promise<void> {
  if (get().busy) return
  set({ busy: 'seen' })
  take(await bridge.invoke<WnView>('whatsnew:seen').catch(() => undefined))
  set({ busy: undefined })
}

/** See all: seen too, then Settings on About > What's new (the page first, so the sheet opens on it). */
export async function seeAll(): Promise<void> {
  if (get().busy) return
  set({ busy: 'all' })
  take(await bridge.invoke<WnView>('whatsnew:seen').catch(() => undefined))
  await bridge.invoke('whatsnew:page').catch(() => undefined)
  await openSettings()
  set({ busy: undefined })
}

export const setVisible = (on: boolean): void => set({ visible: on })

onUi('dismiss', () => {
  if (!get().visible) return
  void gotIt()
  return true
})

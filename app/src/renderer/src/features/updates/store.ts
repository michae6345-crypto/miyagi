/**
 * Feature: updates. The view main keeps (src/main/features/updates.ts) plus what this card shows right now.
 *
 *   view           UpdateView from updates:get at load and every feat:updates broadcast (or an invoke's answer)
 *   steps          Download was pressed in this run: the card shows the install steps instead of the offer
 *   notesOpen      "What's new" is expanded
 *   visible        a card is on the island (Esc closes it: Later)
 *   restartFailed  Restart was pressed and main said no (a lesson started, the helper did not start)
 *
 * Every action is an invoke whose answer is the new view, so the browser stage (web.ts) needs no broadcast.
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
import { onUi } from '../../core/bus'
import type { UpdateView } from './manifest'
// Stage stand-ins first: the updates:get below runs at load.
import './web'

type State = {
  view?: UpdateView
  steps: boolean
  notesOpen: boolean
  visible: boolean
  /** Download pressed but the browser did not open. */
  openFailed: boolean
  restartFailed: boolean
  busy?: 'download' | 'later' | 'quit' | 'check' | 'restart' | 'auto'
}

export const useUpdates = create<State>(() => ({ view: undefined, steps: false, notesOpen: false, visible: false, openFailed: false, restartFailed: false, busy: undefined }))
const set = useUpdates.setState
const get = useUpdates.getState

function isView(v: unknown): v is UpdateView {
  return !!v && typeof v === 'object' && typeof (v as UpdateView).phase === 'string' && typeof (v as UpdateView).current === 'string'
}
const take = (v: unknown): void => {
  if (isView(v)) set({ view: v })
}

bridge
  .invoke<UpdateView>('updates:get')
  .then(take)
  .catch(() => undefined)
bridge.onFeature('updates', take)

const snoozed = (v: UpdateView, now: number): boolean => !!(v.snoozedUntil && v.snoozedUntil > now)

/**
 * The check-only card wants the island: an offer not snoozed, or the steps the learner asked for. Never while an
 * update downloads or waits to go in (auto-install): that is the ready card's, or nothing.
 */
export function wantsCard(s: State, now = Date.now()): boolean {
  if (!s.view?.latest) return false
  if (s.steps) return true
  if (s.view.phase === 'downloading' || s.view.phase === 'ready') return false
  return !snoozed(s.view, now)
}

/** The ready card wants the island: an update is staged and the learner did not say Later in the last 24 h. */
export function wantsReady(s: State, now = Date.now()): boolean {
  if (!s.view || s.view.phase !== 'ready' || !s.view.ready || s.steps) return false
  return !snoozed(s.view, now)
}

export async function download(): Promise<void> {
  if (get().busy) return
  set({ busy: 'download', openFailed: false })
  const v = await bridge.invoke<UpdateView>('updates:download').catch(() => undefined)
  take(v)
  const ok = isView(v) && !!v.opened
  set({ busy: undefined, steps: ok, openFailed: !ok })
}

/** Later (and Esc): the card goes for 24 h. The Settings row still offers the update; a staged one still goes in on quit. */
export async function later(): Promise<void> {
  if (get().busy === 'later') return
  set({ busy: 'later', steps: false, notesOpen: false, openFailed: false, restartFailed: false })
  take(await bridge.invoke<UpdateView>('updates:later').catch(() => undefined))
  set({ busy: undefined })
}

export async function quitToInstall(): Promise<void> {
  set({ busy: 'quit' })
  await bridge.invoke('updates:quit').catch(() => undefined)
}

/** Restart to update (the ready card, the home notice, Settings). Main refuses mid-lesson: the card says so. */
export async function restart(): Promise<boolean> {
  if (get().busy) return false
  set({ busy: 'restart', restartFailed: false })
  const ok = (await bridge.invoke<boolean>('updates:restart').catch(() => false)) === true
  // On yes miyagi quits in a moment: the button keeps its spinner until then.
  set(ok ? { busy: 'restart' } : { busy: undefined, restartFailed: true })
  return ok
}

/** Settings "Install updates automatically". */
export async function setAuto(on: boolean): Promise<void> {
  if (get().busy === 'auto') return
  set({ busy: 'auto' })
  take(await bridge.invoke<UpdateView>('updates:auto', on).catch(() => undefined))
  set({ busy: undefined })
}

/** For the Settings row (Core request): check now; resolves with the new view. */
export async function checkNow(): Promise<UpdateView | undefined> {
  set({ busy: 'check' })
  const v = await bridge.invoke<UpdateView>('updates:check').catch(() => undefined)
  take(v)
  set({ busy: undefined })
  return isView(v) ? v : undefined
}

export const toggleNotes = (): void => set({ notesOpen: !get().notesOpen })
export const setVisible = (on: boolean): void => set({ visible: on })

onUi('dismiss', () => {
  if (!get().visible) return
  void later()
  return true
})

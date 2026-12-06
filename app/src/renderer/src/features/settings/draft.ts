/**
 * Feature: settings. Changes wait for Apply (the founder, Dec 6: "if someone updates their settings they need to
 * apply it"). A control in Settings changes a draft, not the setting: the page shows the draft (so the control moves),
 * and nothing is saved or put to work until Apply. Discard drops the draft.
 *
 *   prefs   the app's preferences (core/prefs: main saves them and tells every window) staged by `stagePrefs`
 *   local   this Mac's display options (local.ts: text size, density, motion, code samples, start page) by `stageLocal`
 *
 * A change set back to what is saved drops out of the draft, so Apply only shows while something really differs.
 * Actions are not settings and stay immediate: Restore defaults, the privacy reset, a recorded shortcut, API keys.
 * So does turning "Share crash reports and usage" OFF (stageShareTelemetry): a learner who stops sharing never waits
 * for Apply. Turning it on waits like any other setting.
 */
import { create } from 'zustand'
import type { Prefs } from '../../../../common/prefs'
import { setPrefs, usePrefs } from '../../core/prefs'
import { setLocal, useLocal, type Local } from './local'

/** A setting another feature owns (tips, sound, video, updates): its staged value and how to save it. */
type Other = { value: unknown; commit: (v: unknown) => void }
type Draft = { prefs: Partial<Prefs>; local: Partial<Local>; other: Record<string, Other>; /** Bumped by Apply, so the bar can say "Applied". */ applied: number }

export const useDraft = create<Draft>(() => ({ prefs: {}, local: {}, other: {}, applied: 0 }))

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Merge `patch` into `draft`, dropping each key that now equals the saved value. */
function stage<T extends object>(draft: Partial<T>, patch: Partial<T>, saved: T): Partial<T> {
  const next: Partial<T> = { ...draft }
  for (const k of Object.keys(patch) as Array<keyof T>) {
    if (same(patch[k], saved[k])) delete next[k]
    else next[k] = patch[k]
  }
  return next
}

export function stagePrefs(patch: Partial<Prefs>): void {
  useDraft.setState((d) => ({ prefs: stage(d.prefs, patch, usePrefs.getState()) }))
}
/**
 * The "Share crash reports and usage" switch (prefs.shareTelemetry). Off is saved at once, and any staged "on" goes
 * with it: main's senders (features/telemetry.ts, funnel.ts) read prefs.json on every tick, so sending stops right
 * away and the unsent queue is dropped. On is staged and waits for Apply.
 */
export function stageShareTelemetry(on: boolean): void {
  if (on) return stagePrefs({ shareTelemetry: true })
  useDraft.setState((d) => {
    const { shareTelemetry: _staged, ...prefs } = d.prefs
    return { prefs }
  })
  setPrefs({ shareTelemetry: false })
}
export function stageLocal(patch: Partial<Local>): void {
  useDraft.setState((d) => ({ local: stage(d.local, patch, useLocal.getState()) }))
}

/** How many settings differ from what is saved. */
export const useChanges = (): number => useDraft((d) => Object.keys(d.prefs).length + Object.keys(d.local).length + Object.keys(d.other).length)

/** Save and put every staged change to work, then clear the draft. */
export function applyDraft(): void {
  const { prefs, local, other } = useDraft.getState()
  if (Object.keys(prefs).length) setPrefs(prefs)
  if (Object.keys(local).length) setLocal(local)
  for (const o of Object.values(other)) o.commit(o.value)
  useDraft.setState((d) => ({ prefs: {}, local: {}, other: {}, applied: d.applied + 1 }))
}

/** Drop every staged change: the controls go back to what is saved. */
export function discardDraft(): void {
  useDraft.setState({ prefs: {}, local: {}, other: {} })
}

/** A preference as the page shows it: the staged value over the saved one. */
export function useStagedPrefs<T>(pick: (p: Prefs) => T): T {
  const saved = usePrefs(pick)
  const staged = useDraft((d) => d.prefs)
  return Object.keys(staged).length ? pick({ ...usePrefs.getState(), ...staged }) : saved
}
/** A display option as the page shows it: the staged value over the saved one. */
export function useStagedLocal<T>(pick: (l: Local) => T): T {
  const saved = useLocal(pick)
  const staged = useDraft((d) => d.local)
  return Object.keys(staged).length ? pick({ ...useLocal.getState(), ...staged }) : saved
}

/**
 * A setting another feature saves (a row's [value, set] pair, e.g. the tips toggle): the row shows the staged value and
 * its own setter runs only on Apply. `id` names the setting (the row's id).
 */
export function useStagedOther<T>(id: string, [saved, set]: readonly [T, (v: T) => void]): [T, (v: T) => void] {
  const staged = useDraft((d) => d.other[id])
  const stageIt = (v: T): void =>
    useDraft.setState((d) => {
      const other = { ...d.other }
      if (same(v, saved)) delete other[id]
      else other[id] = { value: v, commit: set as (v: unknown) => void }
      return { other }
    })
  return [staged ? (staged.value as T) : saved, stageIt]
}

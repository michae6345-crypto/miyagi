/**
 * Feature: shell. The sidebar's Recent until the ui-v4 feed fills it (pure, no imports but types): the library's last
 * three lessons the learner touched. A lesson in progress (its `progress` place) shows the ring; a finished one (engine
 * progress.completed) shows the green tick. Nov 28 (demo test 1, G4): a finished lesson has no `progress` place, so it
 * used to drop out of Recent the moment it was done.
 */
import type { LibraryItem } from '../../../../../../shared/contracts/events'

/** finishedAt in ms (dashboard/types.ts readDashboard: toMs), as DashDone has it. */
export type RecentDone = { libraryId?: string; finishedAt?: number; manual?: true }
export type RecentRow = { id: string; title: string; passed: boolean }

/** Milliseconds since 1970 of an ISO time, or 0. */
const ms = (iso?: string): number => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

export function libraryRecent(items: LibraryItem[], done: RecentDone[] = [], max = 3): RecentRow[] {
  const fin = new Map<string, number>()
  for (const d of done) if (d.libraryId && !d.manual) fin.set(d.libraryId, Math.max(fin.get(d.libraryId) ?? 0, d.finishedAt ?? 0))
  return items
    .filter((i) => i.progress || fin.has(i.id))
    .map((i) => ({ i, at: Math.max(ms(i.updatedAt), fin.get(i.id) ?? 0) }))
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map(({ i }) => ({ id: i.id, title: i.title, passed: fin.has(i.id) && !(i.progress && i.progress.stepIndex < i.progress.total) }))
}

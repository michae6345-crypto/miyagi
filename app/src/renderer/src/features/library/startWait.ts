/**
 * Feature: library. The wait after library:start, shared by the Library window (store.ts start) and the dashboard
 * (dashboard/store.ts startSaved).
 *
 *   readStartReply   main's library:start answer: { ok } or { ok: false, reason } (an older main answers a boolean)
 *   startFailText    the fixed copy for a start that didn't go out
 *   waitForStart     lesson.ready -> 'ready'. A slow start that is working (lesson.building, then status thinking /
 *                    busy) keeps the wait going: only START_IDLE_MS with no sign of life, or START_CAP_MS in all, is
 *                    'timeout'. A status before this start's lesson.building is someone else's and never counts. 'error' only for an
 *                    error tied to the start: one before the engine began loading it (the lesson isn't on this Mac),
 *                    or the load's own lesson.building {failed}. An error from something else after that is ignored.
 */
import { onMessage } from '../../core/bus'

export type StartReason = 'offline' | 'unsupported'
/** What main's library:start answers (a boolean from an older main). */
export type StartReplyWire = boolean | { ok: boolean; reason?: StartReason }
export type StartReply = { ok: true } | { ok: false; reason: StartReason }
export type StartOutcome = 'ready' | 'error' | 'timeout'

/** No sign of life from the engine for this long: say so. A cached lesson starts in a second or two. */
export const START_IDLE_MS = 15_000
/** However busy it looks, a start that isn't ready by now says so (the button never spins forever). */
export const START_CAP_MS = 5 * 60_000

export function readStartReply(r: unknown): StartReply {
  if (r === true) return { ok: true }
  if (r && typeof r === 'object' && (r as { ok?: unknown }).ok === true) return { ok: true }
  const reason = r && typeof r === 'object' ? (r as { reason?: unknown }).reason : undefined
  return { ok: false, reason: reason === 'offline' ? 'offline' : 'unsupported' }
}

export function startFailText(reason: StartReason): string {
  return reason === 'offline' ? 'miyagi is still starting. Try again in a moment.' : 'This engine can’t start saved lessons yet.'
}

export function outcomeText(outcome: Exclude<StartOutcome, 'ready'>): string {
  return outcome === 'error' ? 'That lesson didn’t start. Try again.' : 'No answer from miyagi yet. Try again.'
}

export function waitForStart(idleMs = START_IDLE_MS, capMs = START_CAP_MS): Promise<StartOutcome> {
  return new Promise<StartOutcome>((resolve) => {
    const offs: Array<() => void> = []
    let loading = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cap = setTimeout(() => done('timeout'), capMs)
    const done = (r: StartOutcome): void => {
      clearTimeout(timer)
      clearTimeout(cap)
      offs.forEach((f) => f())
      resolve(r)
    }
    const alive = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => done('timeout'), idleMs)
    }
    alive()
    offs.push(onMessage('lesson.ready', () => done('ready')))
    offs.push(onMessage('lesson.building', (p) => {
      if (p?.failed) return done('error')
      loading = true
      alive()
    }))
    offs.push(onMessage('status', (p) => {
      if (loading && (p?.state === 'thinking' || p?.state === 'busy')) alive()
    }))
    offs.push(onMessage('error', () => {
      if (!loading) done('error')
    }))
  })
}

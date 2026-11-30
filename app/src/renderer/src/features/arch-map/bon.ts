/**
 * Feature: arch-map. bon flies to the part the board shows, with the existing pointing (the ambient/point.ts pattern):
 * one mark through both buddy/pointing show() (the character, when it draws) and annotate/store show() (the stroke
 * layer, when it draws). Read-only use of their exported show / fade: no edits there.
 *
 * Mark ids are "arch:<step>:<part>:<n>" (MARK_PREFIX), n = the store's stop counter, so every new stop (Next, Back, a
 * click) is a new mark and bon flies again, while re-measuring the same stop (the board settling) keeps the same mark.
 * The askId is per stop too: a new stop forgets what bon already reached; a re-measure doesn't bring it back.
 * No label, no text: bon points, the board's strip says the words. pointAway() fades only our marks.
 */
import type { Rect } from '../../core/geometry'
import { fade as fadeAnnotate, show as showAnnotate, useAnnotate } from '../annotate/store'
import { keyOf } from '../buddy/marks'
import { fade as fadeBuddy, show as showBuddy, usePointing } from '../buddy/pointing'
import { MARK_PREFIX } from './types'

/** How long bon stays on a part (the pointing maximum, buddy/marks HOLD.max). */
export const POINT_HOLD_MS = 30_000

/** The stop counter (store `n`), kept here by the store so this file needs no import of it. */
let stop = 0
export function noteStop(n: number): void {
  stop = n
}

/** The last mark sent, so a re-measure a pixel off sends nothing. */
let last: { id: string; rect: Rect } | undefined
const SAME_PX = 2

const finite = (r: Rect): boolean => [r.x, r.y, r.w, r.h].every((v) => typeof v === 'number' && Number.isFinite(v)) && r.w > 0 && r.h > 0

/** The mark id of a part at a stop. */
export function markId(stepId: string, partId: string, n: number = stop): string {
  return `${MARK_PREFIX}${stepId}:${partId}:${n}`
}

/**
 * bon to the part's element on the board. `screenRect`: screen points (the spotlight's space: the element's box plus
 * layout.origin). Returns the mark's key in both pointing stores ("id:<mark id>"), which buddy's trip.at names once bon
 * has perched there (Branch draws stroke 1 from it). `n`: the stop (default: the store's current one).
 */
export function pointPart(partId: string, screenRect: Rect, stepId: string, n: number = stop): string {
  const id = markId(stepId, partId, n)
  const key = keyOf({ id, x: screenRect.x, y: screenRect.y, w: screenRect.w, h: screenRect.h, why: 'point' })
  if (!finite(screenRect)) return key
  const same =
    last?.id === id &&
    Math.abs(last.rect.x - screenRect.x) <= SAME_PX &&
    Math.abs(last.rect.y - screenRect.y) <= SAME_PX &&
    Math.abs(last.rect.w - screenRect.w) <= SAME_PX &&
    Math.abs(last.rect.h - screenRect.h) <= SAME_PX
  if (same) return key
  last = { id, rect: { ...screenRect } }
  const mark = { id, x: screenRect.x, y: screenRect.y, w: screenRect.w, h: screenRect.h, why: 'point' as const, askId: `${MARK_PREFIX}ask:${stepId}:${n}` }
  try {
    showAnnotate([mark], POINT_HOLD_MS)
  } catch {
    // the annotate layer is not in this build
  }
  try {
    showBuddy([mark], POINT_HOLD_MS)
  } catch {
    // the buddy is not in this build
  }
  return key
}

/**
 * Take away our marks (the stop ended, the board closed): only arch: marks are faded. bon has one target at a time:
 * pointPart's show() already drew our mark in place of whatever was up (a coach or spotlight mark from before the
 * stop is gone, not waiting underneath), so nothing else comes back when ours fade.
 */
export function pointAway(): void {
  last = undefined
  const ours = (marks: readonly { key: string; id?: string }[]): string[] => marks.filter((m) => m.id?.startsWith(MARK_PREFIX)).map((m) => m.key)
  try {
    const a = ours(useAnnotate.getState().marks)
    if (a.length) fadeAnnotate(a)
  } catch {
    // the annotate layer is not in this build
  }
  try {
    const b = ours(usePointing.getState().marks)
    if (b.length) fadeBuddy(b)
  } catch {
    // the buddy is not in this build
  }
}

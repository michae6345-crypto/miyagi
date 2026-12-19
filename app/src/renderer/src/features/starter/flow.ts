/**
 * Feature: starter (MIC-196). The ready-made first lesson right after setup, as pure logic (no React, no bridge), so
 * test/starter.test.ts runs it in Node.
 *
 * Two real steps and a done page, all inside miyagi's own window: no build, no engine round trip, no other app, so
 * it works the same when the engine or the cloud is slow or down.
 *   click  bon points at one button in the practice app; the learner clicks it. Any other button is "Not yet".
 *   hold   the learner holds the push-to-talk keys for HOLD_MS. The hold itself is the pass: a Mac with no microphone
 *          allowed, no speech, or no helper running must never block the first win. If main's helper does hear the
 *          hold (ptt:state listening / sending), that passes it too.
 *   done   "Go to Home".
 * After a pass the step cheers ("Good. Now the next one.") for CHEER_MS, then `next` moves on.
 *
 * Shown once: createSeen() keeps the outcome (passed or skipped) with the time it started and the time of the first
 * pass, so "a real step within a minute of setup" can be read back (Core requests: a funnel milestone).
 */

export type StarterStep = 'click' | 'hold' | 'done'
export const STEPS: readonly StarterStep[] = ['click', 'hold', 'done']
/** The steps that are passed (the done page is not one). */
export const REAL_STEPS: readonly StarterStep[] = ['click', 'hold']

/** How long the keys must stay down. Long enough to be a hold, not a stray ⌃⌥E. */
export const HOLD_MS = 600
/** How long a passed step shows its "Good" line before the next one. */
export const CHEER_MS = 1100

export type StarterState = {
  step: StarterStep
  passed: StarterStep[]
  /** A passed step is showing its line; `next` moves on. */
  cheer: boolean
  /** Clicks on the wrong button in the click step (the Not yet line). */
  miss: number
  /** When the keys went down (the hold step), until they come up. */
  holdAt?: number
  /** When the first step passed (ms, the clock the caller passes). */
  firstPassAt?: number
}

export type StarterEvent =
  | { type: 'target'; at: number }
  | { type: 'other' }
  | { type: 'keys'; down: boolean; at: number }
  | { type: 'tick'; at: number }
  | { type: 'ptt'; phase: string; at: number }
  | { type: 'next' }

export const initialStarter = (step: StarterStep = 'click'): StarterState => ({
  step,
  passed: REAL_STEPS.slice(0, Math.max(0, STEPS.indexOf(step))),
  cheer: false,
  miss: 0
})

const pass = (s: StarterState, at: number): StarterState => ({
  ...s,
  passed: s.passed.includes(s.step) ? s.passed : [...s.passed, s.step],
  cheer: true,
  holdAt: undefined,
  firstPassAt: s.firstPassAt ?? at
})

export function reduceStarter(s: StarterState, e: StarterEvent): StarterState {
  const open = !s.cheer && !s.passed.includes(s.step)
  switch (e.type) {
    case 'target':
      return s.step === 'click' && open ? pass(s, e.at) : s
    case 'other':
      return s.step === 'click' && open ? { ...s, miss: s.miss + 1 } : s
    case 'keys':
      if (s.step !== 'hold' || !open) return s
      if (!e.down) return s.holdAt === undefined ? s : { ...s, holdAt: undefined }
      return s.holdAt === undefined ? { ...s, holdAt: e.at } : s
    case 'tick':
      return s.step === 'hold' && open && s.holdAt !== undefined && e.at - s.holdAt >= HOLD_MS ? pass(s, e.at) : s
    case 'ptt':
      return s.step === 'hold' && open && (e.phase === 'listening' || e.phase === 'sending') ? pass(s, e.at) : s
    case 'next': {
      if (!s.cheer) return s
      const i = STEPS.indexOf(s.step)
      return { ...s, step: STEPS[Math.min(STEPS.length - 1, i + 1)], cheer: false, miss: 0, holdAt: undefined }
    }
  }
}

/** How far the hold is, 0..1 (the meter under the keys). */
export function holdProgress(s: StarterState, now: number): number {
  if (s.step !== 'hold') return 0
  if (s.passed.includes('hold')) return 1
  if (s.holdAt === undefined) return 0
  return Math.max(0, Math.min(1, (now - s.holdAt) / HOLD_MS))
}

/**
 * Are the push-to-talk keys down, from a keyboard event's modifiers? Control+Option on a Mac (⌃⌥); on Windows the
 * chord is Ctrl+Win, or Ctrl+Alt (bridge.platform.keys ptt / ptt_alt). Either pair counts on both: it is a practice
 * hold, and the forgiving reading never blocks a learner whose keyboard maps the keys differently. A third modifier
 * (Shift) is still a hold.
 */
export function chordDown(m: { ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return m.ctrlKey && (m.altKey || m.metaKey)
}

// ---- shown once ----

export const SEEN_KEY = 'miyagi.starter'
export type StarterOutcome = 'passed' | 'skipped'
export type SeenRecord = { outcome: StarterOutcome; startedAt?: number; firstPassAt?: number; endedAt: number }

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

const readRecord = (raw: string | null): SeenRecord | undefined => {
  if (!raw) return undefined
  try {
    const r = JSON.parse(raw) as Partial<SeenRecord>
    return r && (r.outcome === 'passed' || r.outcome === 'skipped') ? (r as SeenRecord) : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether the starter is still owed, and remembering that it was done or skipped. `storage` is localStorage in the
 * app (every miyagi window shares the origin, and it survives a restart); none (the browser stage, a private window)
 * keeps it in memory for this run, so it is still shown only once per run.
 */
export function createSeen(storage?: Storage): { due: () => boolean; record: () => SeenRecord | undefined; mark: (r: SeenRecord) => void } {
  let mem: SeenRecord | undefined
  const record = (): SeenRecord | undefined => {
    if (mem) return mem
    try {
      return storage ? readRecord(storage.getItem(SEEN_KEY)) : undefined
    } catch {
      return undefined
    }
  }
  return {
    due: () => !record(),
    record,
    mark: (r) => {
      if (record()) return // the first outcome stays: a later Skip never hides a pass
      mem = r
      try {
        storage?.setItem(SEEN_KEY, JSON.stringify(r))
      } catch {
        /* full or private: this run only */
      }
    }
  }
}

/**
 * Wire helpers around shared/contracts/events.ts (Michael's contract is the source of truth).
 * Every message is `{ type, payload }`, both directions.
 */
import type { AppCommands, AppMessage, EngineEvents, EngineMessage, KeyStatusEvent } from '../../../shared/contracts/events'

export type { AppMessage, EngineEvents, EngineMessage }

/** config.status lives in its own interface in the contract; fold it into what the app can receive. */
export type ConfigStatus = { type: 'config.status'; payload: KeyStatusEvent['config.status'] }
export type Incoming = EngineMessage | ConfigStatus

/** Dev-only: the mock replay restarts its scenario. The real engine ignores it. */
export type DevReset = { type: 'dev.reset'; payload: Record<string, never> }

export type Outgoing = AppMessage | DevReset

/** Typed command builder: cmd('learn', { query }) */
export function cmd<K extends keyof AppCommands>(type: K, payload: AppCommands[K]): AppMessage {
  return { type, payload } as AppMessage
}

export const devReset: DevReset = { type: 'dev.reset', payload: {} }

const KNOWN = new Set<string>([
  'search.result',
  'search.done',
  'lesson.building',
  'lesson.ready',
  'lesson.updated',
  'lesson.ended',
  'step.started',
  'check.updated',
  'step.passed',
  'offtrack',
  'spotlight',
  'video.seek',
  'video.pause',
  'video.play',
  'card',
  'diagram',
  'speak',
  'metric',
  'status',
  'error',
  'screen.seen',
  'setup.progress',
  // the setup gate (Nov 25, features/setup-gate): the lesson waits while its environment installs
  'setup.gate',
  'config.status',
  // Michael's VS Code quick-pick rects (desktop test 9, A3 / A4; core/islandPlace.ts)
  'screen.avoid',
  // Buddy draws (Nov 22, contract annotate): features/annotate draws a stroke from the island to each mark
  'annotate',
  // Circle to ask, streamed (contract answer.delta): features/circle shows the answer as it is written
  'answer.delta',
  // the stream's end (contract answer.done): its cleaned text replaces the deltas; a refusal's "" clears them (features/circle)
  'answer.done',
  // v2 (BUILD-PLAN W0-1): all optional; a feature that doesn't subscribe never sees them
  'engine.hello',
  'health',
  'lesson.paused',
  'lesson.resumed',
  'blocker',
  // Nov 28 (snap beside): where the lesson's VS Code window is; the panel offers "Fit VS Code beside" while it overlaps
  'layout.editor',
  'library',
  'library.item',
  'progress',
  // ui-v4 (Nov 24, shared/contracts/UI-V4.md): listed here once so the app lanes only add their onMessage handlers
  'activity',
  'bon',
  'plans',
  'playlist',
  'plan.proposal',
  'link.preview',
  'proof',
  'data',
  // shared lesson cache (Nov 24, contract cloud.notice): features/signincard shows the sign-in card (401) or cap line (429)
  'cloud.notice',
  // ambient help (Nov 24, shared/contracts/AMBIENT-HELP.md): listed here once so the app lanes only add their onMessage handlers
  'error.seen',
  'error.explanation',
  'setup.report',
  'help.steps',
  // explain what I highlight (Nov 28, opt-in): features/explain-select
  'selection.seen',
  'selection.explanation',
  // talk to bon (Nov 28, opt-in): features/voice-ask
  'bon.answer',
  // bon explains code line by line (Dec 6): features/bon-walk
  'bon.walk'
] satisfies (keyof EngineEvents | 'config.status')[])

/**
 * v2 commands the app may send only when the engine listed them in engine.hello.capabilities (core/lesson.ts
 * `canSend`). An older engine would answer them with an error, so they are never sent blind.
 */
export const V2_COMMANDS = ['health.get', 'permission.open', 'library.list', 'library.get', 'library.start', 'progress.get', 'panel.state',
  // the engine's review.start / data.delete (listed in its hello since Nov 22), now in the contract
  'review.start', 'data.delete',
  // the lesson menu (Nov 28, contract library.reset / library.remove), gated like the rest
  'library.reset', 'library.remove',
  // lesson menu v2 (Nov 28, contract library.restore / library.open_folder / library.mark), gated like the rest
  'library.restore', 'library.open_folder', 'library.mark',
  // ui-v4 (Nov 24, shared/contracts/UI-V4.md), gated like the rest: sent only when engine.hello lists them
  'activity.get', 'bon.get', 'bon.import', 'plans.list', 'plan.start', 'plan.remove', 'playlist.get', 'plan.propose', 'link.get', 'proof.get', 'data.get',
  // ambient help (Nov 24, shared/contracts/AMBIENT-HELP.md), gated like the rest
  'ambient.set', 'error.explain', 'error.dismiss', 'setup.scan', 'setup.fix', 'help.ask', 'help.nav',
  // Nov 28 (snap beside): the lesson panel's "Fit VS Code beside", gated like the rest
  'layout.fit',
  // explain what I highlight (Nov 28), gated like the rest
  'selection.watch', 'selection.explain',
  // talk to bon (Nov 28), gated like the rest
  'bon.ask'] as const satisfies readonly (keyof AppCommands)[]
export type V2Command = (typeof V2_COMMANDS)[number]

/** Parse one WebSocket frame. Accepts `{type, payload}` (contract) and, leniently, flat `{type, ...fields}`. */
export function parseEngineMessage(raw: unknown): Incoming | null {
  let m: unknown = raw
  if (typeof raw === 'string') {
    try {
      m = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!m || typeof m !== 'object') return null
  const { type, payload, ...rest } = m as { type?: unknown; payload?: unknown }
  if (typeof type !== 'string' || !KNOWN.has(type)) return null
  return { type, payload: payload && typeof payload === 'object' ? payload : rest } as Incoming
}

/** Payload type for one event, e.g. Payload<'offtrack'>. */
export type Payload<K extends keyof EngineEvents> = EngineEvents[K]

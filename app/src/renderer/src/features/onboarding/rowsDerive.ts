/**
 * Feature: onboarding (A3). The setup rows, derived from what the app and the engine know. Pure: no reads, no sends,
 * no store imports (unit tested in node: test/permissionCheckoff.test.ts). rows.ts adds the live hook (useRows).
 *
 *   Screen Recording   main/permissions.ts (screen)
 *   Accessibility      main/permissions.ts (accessibility)
 *   VS Code companion  the engine's health (companion, vscode). Hidden when the engine reports no companion probe.
 *   miyagi engine      the link (connected), main/localEngine.ts, and the cloud install token (DISTRIBUTION-PLAN 4):
 *                      cloud:get's phase and config.status.cloud. Paused, used up and access off are gray and never
 *                      block setup (MIC-108: nothing in setup can change them); offline waits for a connection.
 *
 * States map onto the shared status glyphs (core/ui/status.tsx): passed is the only green; notyet is the white ring;
 * watching is the gray dashed ring (miyagi waits for the learner's switch); unknown is gray too and never blocks the
 * start (an engine started in Terminal: macOS grants belong to that Terminal, so the app can't tell).
 * Copy: short, calm, no em dashes. Editor labels go through copy.editorName (never an unsupported editor's name).
 * Mac and Windows (device.ts): the computer is "this Mac" or "this computer"; Screen Recording and Accessibility are macOS
 * grants, so on Windows those rows don't exist. Windows ships no engine yet: when none answers there, the engine row
 * says so plainly in gray (unknown, so it never traps setup) and keeps Retry for an engine started by hand.
 */
import type { HealthItem } from '../../../../../../shared/contracts/events'
import { copy } from '../../core/theme'
import type { StatusState } from '../../core/ui/status'
import { REGION_LINE } from '../signincard/notice'
import { needsGrants, shellName, thisDevice, type Os } from './device'
import type { Asked, CloudView, Permissions, RowAction } from './store'

export type RowId = 'screen' | 'accessibility' | 'companion' | 'engine'
export type RowState = Extract<StatusState, 'passed' | 'notyet' | 'watching' | 'checking' | 'unknown'>

export type Row = {
  id: RowId
  label: string
  /** Why miyagi needs it (Onb-Setup-Full's second line). */
  why: string
  state: RowState
  /** The word on the right: On, Running, Connected, Watching, Not yet... */
  word: string
  /** The checklist's second line (Onb-Checklist-Mixed): the state in a sentence. */
  detail: string
  action?: { id: RowAction; label: string; item?: HealthItem }
  /** A second, quieter button beside the action (the engine's "Copy details"). */
  alt?: { id: RowAction; label: string }
  /** Switched on in System Settings; miyagi sees it only after a restart (main/permissions.ts `relaunch`). */
  restart?: boolean
  /** Nothing to click, and it ends by itself: what the guided step waits on (setupRail.ts waitLabel). */
  wait?: 'engine' | 'connection'
  /**
   * MIC-108: the cloud won't build lessons right now (paused, today's free use used up, this install's access off).
   * Nothing in setup can change that, so the row is gray (unknown) and never blocks the start. The reason, in one
   * sentence: the Review lede says it after "Setup is done.", You're ready before the row's `detail` (what it means for
   * lessons), so no page says the same sentence twice.
   */
  limited?: string
}

/** main/localEngine.ts ENGINE_FAILED_LINE: the one line for an engine that didn't come up. */
export const ENGINE_FAILED = "miyagi couldn't start its engine."

export type RowInput = {
  perms?: Permissions
  health?: { items: HealthItem[] }
  asked: Asked
  installing: boolean
  connected: boolean
  localEngine?: { state: string }
  cloud?: CloudView
  cloudStatus?: string
  /** 'mac' when left out (main/platform.ts PlatformInfo.os). */
  os?: Os
}

/** The restart offer for a grant macOS applies only to a new miyagi (main/permissions.ts `relaunch`, Nov 25). */
const RESTART = { state: 'watching', word: 'Restart needed', detail: 'Quit and reopen miyagi to finish.', action: { id: 'relaunch', label: 'Restart miyagi' }, restart: true } as const
const needsRestart = (i: RowInput, k: 'screen' | 'accessibility'): boolean => !!i.perms?.relaunch?.includes(k)

/**
 * What a grant row says instead of "switch it on" (main/permissions.ts, #286): managed by the organization, running
 * from the disk image or a translocated copy, or a row macOS keeps for an earlier build. undefined = the usual row.
 */
function hintedRow(i: RowInput, k: 'screen' | 'accessibility'): Omit<Row, 'id' | 'label' | 'why'> | undefined {
  const p = i.perms
  if (!p || p[k] === 'granted' || p[k] === 'unknown') return undefined
  if (p[k] === 'restricted' || p.hint?.[k] === 'managed') return { state: 'unknown', word: 'Managed', detail: 'Your organization manages this setting.' }
  if (p.hint?.[k] === 'move') return { state: 'notyet', word: 'Move to Applications', detail: 'Move miyagi to Applications, then open it from there.' }
  if (p.hint?.[k] === 'reset')
    return {
      state: 'notyet',
      word: 'Not yet',
      detail: 'Switch miyagi off and on in the list, or remove and re-add it.',
      action: { id: k === 'screen' ? 'open-screen-pane' : 'open-accessibility-pane', label: 'Open System Settings' },
      alt: { id: k === 'screen' ? 'reset-screen' : 'reset-accessibility', label: 'Reset miyagi in the list' }
    }
  return undefined
}

const UNKNOWN_DETAIL = (external: boolean, os: Os = 'mac'): string => (external ? `Can't check this while the engine runs in ${shellName(os)}.` : "miyagi can't check this from here.")

function screenRow(i: RowInput): Row {
  const base = { id: 'screen' as const, label: 'Screen Recording', why: 'So miyagi can see where you are.' }
  const s = i.perms?.screen
  if (s === 'granted') return { ...base, state: 'passed', word: 'On', detail: base.why }
  if (!i.perms || s === 'unknown') return { ...base, state: 'unknown', word: 'Not sure yet', detail: UNKNOWN_DETAIL(!!i.perms?.external, i.os) }
  const hinted = hintedRow(i, 'screen')
  if (hinted) return { ...base, ...hinted }
  if (needsRestart(i, 'screen')) return { ...base, ...RESTART, action: { ...RESTART.action } }
  // Nov 28 checkoff: main reads the switch through a fresh process, so the row turns green on its own. A restart is
  // offered only when main says it is needed (`relaunch` above), never as the default.
  if (i.asked.screen) return { ...base, state: 'watching', word: 'Watching', detail: 'Watching. Switch miyagi on, then come back.', action: { id: 'open-screen-pane', label: 'Open System Settings' } }
  return { ...base, state: 'notyet', word: 'Not yet', detail: 'Not yet. Allow it, then switch miyagi on.', action: { id: 'allow-screen', label: 'Allow' } }
}

function accessibilityRow(i: RowInput): Row {
  const base = { id: 'accessibility' as const, label: 'Accessibility', why: 'So miyagi can point at real buttons.' }
  const s = i.perms?.accessibility
  if (s === 'granted') return { ...base, state: 'passed', word: 'On', detail: base.why }
  if (!i.perms || s === 'unknown') return { ...base, state: 'unknown', word: 'Not sure yet', detail: UNKNOWN_DETAIL(!!i.perms?.external, i.os) }
  const hinted = hintedRow(i, 'accessibility')
  if (hinted) return { ...base, ...hinted }
  if (needsRestart(i, 'accessibility')) return { ...base, ...RESTART, action: { ...RESTART.action } }
  const action = { id: 'open-accessibility' as const, label: 'Open System Settings' }
  if (i.asked.accessibility) return { ...base, state: 'watching', word: 'Watching', detail: 'Watching. Switch miyagi on, then come back.', action }
  return { ...base, state: 'notyet', word: 'Not yet', detail: 'Not yet. Switch miyagi on in System Settings.', action }
}

/** undefined = the engine has no companion probe: the row is hidden (BUILD-PLAN A3). */
function companionRow(i: RowInput): Row | undefined {
  const comp = i.health?.items.find((x) => x.id === 'companion')
  if (!comp) return undefined
  // VS Code is the one editor miyagi supports (copy.editorName with no label is "VS Code").
  const base = { id: 'companion' as const, label: `${copy.editorName()} companion`, why: 'Lets miyagi run and check your code.' }
  const vscode = i.health?.items.find((x) => x.id === 'vscode')
  if (comp.state === 'ok') return { ...base, state: 'passed', word: 'Connected', detail: 'Connected to VS Code.' }
  if (i.installing) return { ...base, state: 'checking', word: 'Installing', detail: 'Installing in VS Code.' }
  if (comp.state === 'checking') return { ...base, state: 'checking', word: 'Checking', detail: 'Checking VS Code.' }
  if (comp.state === 'unknown') return { ...base, state: 'unknown', word: 'Not sure yet', detail: "miyagi can't check this yet." }
  if (vscode && (vscode.state === 'missing' || vscode.state === 'off'))
    return { ...base, state: i.asked.companion ? 'watching' : 'notyet', word: i.asked.companion ? 'Watching' : 'Not yet', detail: `VS Code isn't on ${thisDevice(i.os)} yet.`, action: { id: 'get-vscode', label: 'Get VS Code' } }
  const action = { id: 'install-companion' as const, label: 'Install in VS Code', item: comp }
  if (i.asked.companion) return { ...base, state: 'watching', word: 'Watching', detail: 'Watching for VS Code to connect.', action }
  return { ...base, state: 'notyet', word: 'Not yet', detail: 'Not yet. One click adds it to VS Code.', action }
}

/** The engine, with the cloud install token folded in (the first-run token step lives in this row). */
function engineRow(i: RowInput): Row {
  const base = { id: 'engine' as const, label: 'miyagi engine', why: 'Builds and checks your lessons.' }
  const local = i.localEngine?.state
  const here = thisDevice(i.os)
  if (!i.connected) {
    if (local === 'checking' || local === 'installing' || local === 'starting') return { ...base, state: 'watching', word: 'Starting', detail: `Starting on ${here}.` }
    // Windows ships no engine yet (main/localEngine.ts whyUnmanaged: not macOS): say it plainly, in gray, so setup can
    // still finish. Retry tries the link again for an engine started by hand.
    if (i.os === 'win' && (local === 'failed' || local === 'missing'))
      return { ...base, state: 'unknown', word: 'Not running', detail: `The engine isn't running on ${here}.`, action: { id: 'retry-engine', label: 'Retry' }, alt: { id: 'copy-engine-details', label: 'Copy details' } }
    // Never "Connecting" forever: main says failed (with its reason in engine.log) once the engine can't come up.
    if (local === 'failed' || local === 'missing')
      return { ...base, state: 'notyet', word: "Couldn't start", detail: ENGINE_FAILED, action: { id: 'retry-engine', label: 'Retry' }, alt: { id: 'copy-engine-details', label: 'Copy details' } }
    if (local === 'external') return { ...base, state: 'notyet', word: 'Not yet', detail: `Start the engine in ${shellName(i.os)}.`, wait: 'engine' }
    return { ...base, state: 'watching', word: 'Connecting', detail: 'Looking for the engine.' }
  }
  const cloud = i.cloud?.state
  if (cloud === 'minting') return { ...base, state: 'checking', word: 'Setting up', detail: `Setting up access for ${here}.` }
  // 451 region_unavailable (cloud.ts): the cloud's own words, no Try again (it would be refused the same way)
  if (cloud === 'failed' && i.cloud?.region) return { ...base, state: 'notyet', word: 'Not available', detail: REGION_LINE }
  if (cloud === 'failed') return { ...base, state: 'notyet', word: 'Not yet', detail: "Couldn't set up access. Check your connection.", action: { id: 'retry-cloud', label: 'Try again' } }
  if (cloud === 'ok' || i.cloudStatus) {
    // MIC-108: paused, used up and access off are gray (unknown) and never block setup; lessons say why they wait.
    switch (i.cloudStatus) {
      case 'paused':
        return { ...base, state: 'unknown', word: 'Paused', detail: 'Lessons wait until miyagi is back.', limited: 'miyagi is paused for now.' }
      case 'quota':
        return { ...base, state: 'unknown', word: 'Used up', detail: 'Lessons are back tomorrow.', limited: "Today's free use is used up." }
      case 'unauthorized':
        return { ...base, state: 'unknown', word: 'Access off', detail: "Lessons can't start for now.", limited: `Access for ${here} was turned off.` }
      case 'offline':
        return { ...base, state: 'notyet', word: 'Offline', detail: "Can't reach miyagi. Check your connection.", wait: 'connection' }
    }
  }
  return { ...base, state: 'passed', word: 'Running', detail: local === 'external' ? `Running in ${shellName(i.os)}.` : `Running on ${here}.` }
}

export function deriveRows(i: RowInput): Row[] {
  const comp = companionRow(i)
  // Screen Recording and Accessibility are macOS grants: on Windows there is nothing to ask for (device.ts).
  const grants = needsGrants(i.os ?? 'mac') ? [screenRow(i), accessibilityRow(i)] : []
  return [...grants, ...(comp ? [comp] : []), engineRow(i)]
}

export type Summary = {
  ready: number
  total: number
  /** Every row is green: the Ready view. */
  allOk: boolean
  /** Nothing left the learner can do (unknown rows don't block): Start learning is on. */
  canStart: boolean
  /** The footer line under the rows. */
  hint: string
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five']

/**
 * What is left, as the learner would do it (MIC-108: "Turn on VS Code" and "Turn on the engine" read oddly; only the
 * macOS grants are turned on). The engine starts by itself, so it is named only when nothing else is left.
 */
function leftLine(left: Row[]): string {
  const grants = left.filter((r) => r.id === 'screen' || r.id === 'accessibility').map((r) => r.label)
  const parts = [...(grants.length ? [`turn on ${grants.join(' and ')}`] : []), ...(left.some((r) => r.id === 'companion') ? ['connect VS Code'] : [])]
  if (parts.length) {
    const s = `${parts.join(' and ')} to start.`
    return s[0].toUpperCase() + s.slice(1)
  }
  const engine = left.find((r) => r.id === 'engine')
  return engine && (engine.state === 'watching' || engine.state === 'checking') ? 'Waiting for the engine.' : "The engine isn't ready yet."
}

export function summarize(rows: Row[]): Summary {
  const ready = rows.filter((r) => r.state === 'passed').length
  const left = rows.filter((r) => r.state !== 'passed' && r.state !== 'unknown')
  const unknown = rows.some((r) => r.state === 'unknown')
  const limited = rows.find((r) => r.limited)
  const hint =
    left.length > 0 && left.every((r) => r.restart)
      ? 'Restart miyagi to finish.'
      : left.length === 0
      ? limited
        ? `Setup is done. ${limited.limited}`
        : unknown
          ? "miyagi can't check everything from here. You can start."
          : 'All set.'
      : left.length <= 2
        ? leftLine(left)
        : `${WORDS[left.length] ?? left.length} more, then you can start.`
  return { ready, total: rows.length, allOk: rows.length > 0 && ready === rows.length, canStart: left.length === 0, hint }
}

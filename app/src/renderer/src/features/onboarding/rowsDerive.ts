/**
 * Feature: onboarding (A3). The setup rows, derived from what the app and the engine know. Pure: no reads, no sends,
 * no store imports (unit tested in node: test/permissionCheckoff.test.ts). rows.ts adds the live hook (useRows).
 *
 *   Screen Recording   main/permissions.ts (screen)
 *   Accessibility      main/permissions.ts (accessibility)
 *   VS Code companion  the engine's health (companion, vscode). Hidden when the engine reports no companion probe.
 *   miyagi engine      the link (connected), main/localEngine.ts, and the cloud install token (DISTRIBUTION-PLAN 4):
 *                      cloud:get's phase and config.status.cloud. Paused, over quota and offline are plain text.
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
  /** The guided walk may offer "Skip for now" (the companion after a failed install, or one VS Code never picked up). */
  skippable?: boolean
  /** A second, quieter button beside the action (the engine's "Copy details"). */
  alt?: { id: RowAction; label: string }
  /** Switched on in System Settings; miyagi sees it only after a restart (main/permissions.ts `relaunch`). */
  restart?: boolean
  /** Nothing to click, and it ends by itself: what the guided step waits on (setupRail.ts waitLabel). */
  wait?: 'engine' | 'connection'
}

/** main/localEngine.ts ENGINE_FAILED_LINE: the one line for an engine that didn't come up. */
export const ENGINE_FAILED = "miyagi couldn't start its engine."

export type RowInput = {
  perms?: Permissions
  health?: { items: HealthItem[] }
  asked: Asked
  installing: boolean
  /** The companion was installed but VS Code still hasn't connected (store.ts COMPANION_STALE_MS). */
  companionStale?: boolean
  /** The last companion install failed (store.ts companionFailed, MIC-172). */
  companionFailed?: boolean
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

/** The Screen Recording row once on: macOS re-asks about monthly, and a learner who knows that clicks Allow (MIC-200). */
export const SCREEN_ON = "On. macOS asks again about once a month. That's normal."
/** The Screen Recording row once asked. */
export const SCREEN_WATCHING = 'Watching. Switch miyagi on. If macOS asks to quit, choose Later.'

const UNKNOWN_DETAIL = (external: boolean, os: Os = 'mac'): string => (external ? `Can't check this while the engine runs in ${shellName(os)}.` : "miyagi can't check this from here.")

function screenRow(i: RowInput): Row {
  const base = { id: 'screen' as const, label: 'Screen Recording', why: 'So miyagi can see where you are.' }
  const s = i.perms?.screen
  if (s === 'granted') return { ...base, state: 'passed', word: 'On', detail: SCREEN_ON }
  if (!i.perms || s === 'unknown') return { ...base, state: 'unknown', word: 'Not sure yet', detail: UNKNOWN_DETAIL(!!i.perms?.external, i.os) }
  const hinted = hintedRow(i, 'screen')
  if (hinted) return { ...base, ...hinted }
  if (needsRestart(i, 'screen')) return { ...base, ...RESTART, action: { ...RESTART.action } }
  // Nov 28 checkoff: main reads the switch through a fresh process, so the row turns green on its own. A restart is
  // offered only when main says it is needed (`relaunch` above), never as the default.
  // macOS then offers "Quit & Reopen" or "Later": Later is fine, a fresh process sees the switch (no restart, MIC-171).
  if (i.asked.screen) return { ...base, state: 'watching', word: 'Watching', detail: SCREEN_WATCHING, action: { id: 'open-screen-pane', label: 'Open System Settings' } }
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
  // Installed is not connected: health says ok as soon as the extension is on disk, `running` once a window answers.
  const connected = comp.state === 'ok' && comp.running !== false
  if (connected) return { ...base, state: 'passed', word: 'Connected', detail: 'Connected to VS Code.' }
  if (i.installing) return { ...base, state: 'checking', word: 'Installing', detail: 'Installing in VS Code.' }
  if (comp.state === 'checking') return { ...base, state: 'checking', word: 'Checking', detail: 'Checking VS Code.' }
  if (comp.state === 'unknown') return { ...base, state: 'unknown', word: 'Not sure yet', detail: "miyagi can't check this yet." }
  if (vscode && (vscode.state === 'missing' || vscode.state === 'off'))
    return { ...base, state: i.asked.companion ? 'watching' : 'notyet', word: i.asked.companion ? 'Watching' : 'Not yet', detail: `VS Code isn't on ${thisDevice(i.os)} yet.`, action: { id: 'get-vscode', label: 'Get VS Code' } }
  const action = { id: 'install-companion' as const, label: 'Install in VS Code', item: comp }
  // The install failed (MIC-172, Luke Dec 16): say so, offer it again, and let setup go on without it.
  if (i.companionFailed)
    return { ...base, state: 'notyet', word: 'Not yet', detail: "Couldn't install. Open VS Code, then try again.", action: { ...action, label: 'Try again' }, skippable: true }
  if (comp.state === 'ok' && !i.asked.companion) return { ...base, state: 'notyet', word: 'Not yet', detail: 'Open VS Code to connect.', action }
  // Installed, VS Code still not connected: a window that was open may need a reload, a closed VS Code needs opening.
  if (i.asked.companion && i.companionStale) return { ...base, state: 'notyet', word: 'Not yet', detail: 'Open VS Code, or reload its window, to connect.', action, skippable: true }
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
    switch (i.cloudStatus) {
      case 'paused':
        return { ...base, state: 'notyet', word: 'Paused', detail: 'miyagi is paused. Try again in a few minutes.' }
      case 'quota':
        return { ...base, state: 'notyet', word: 'Not yet', detail: "Today's free use is used up. It resets tomorrow." }
      case 'unauthorized':
        return { ...base, state: 'notyet', word: 'Not yet', detail: `Access for ${here} was turned off.` }
      case 'offline':
        // "Can't reach miyagi" is the pill's line for the engine being down: the cloud out of reach is offline
        return { ...base, state: 'notyet', word: 'Offline', detail: 'miyagi is offline. Check your connection.', wait: 'connection' }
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

/** The rows for a learner whose quick-question answers need no VS Code: without the companion row unless it's on. */
export function forAnswers(rows: Row[], vscode: boolean): Row[] {
  return vscode ? rows : rows.filter((r) => r.id !== 'companion' || r.state === 'passed')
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
const SHORT: Record<RowId, string> = { screen: 'Screen Recording', accessibility: 'Accessibility', companion: 'VS Code', engine: 'the engine' }

/**
 * `skipped`: steps the learner put off in the guided walk ("Skip for now": Accessibility, the VS Code companion). They
 * don't block Start learning, the same rule as a gray row; the checklist still shows them as not on.
 */
export function summarize(rows: Row[], skipped: readonly RowId[] = []): Summary {
  const ready = rows.filter((r) => r.state === 'passed').length
  // Accessibility is asked for at a lesson's first point (steps.ts AT_FIRST_USE): it never keeps Start learning off.
  const left = rows.filter((r) => r.state !== 'passed' && r.state !== 'unknown' && !skipped.includes(r.id) && r.id !== 'accessibility')
  const unknown = rows.some((r) => r.state === 'unknown')
  const hint =
    left.length > 0 && left.every((r) => r.restart)
      ? 'Restart miyagi to finish.'
      : left.length === 0
      ? unknown
        ? "miyagi can't check everything from here. You can start."
        : 'All set.'
      : left.length <= 2
        ? `Turn on ${left.map((r) => SHORT[r.id]).join(' and ')} to start.`
        : `${WORDS[left.length] ?? left.length} more, then you can start.`
  return { ready, total: rows.length, allOk: rows.length > 0 && ready === rows.length, canStart: left.length === 0, hint }
}

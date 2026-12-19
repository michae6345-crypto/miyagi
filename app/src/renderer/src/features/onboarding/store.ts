/**
 * Feature: onboarding (A3). State for the setup window and the mid-lesson recovery card.
 *
 * Inputs, never prompting (BUILD-PLAN Section 6: polling never prompts):
 *   - permissions   main/permissions.ts: permissions:get once, then feat:permissions while this window watches
 *                   (permissions:watch while the setup screen is on show, also while the learner is over in System
 *                   Settings, or while a recovery card is open)
 *   - health        the engine's health (health.get, only when engine.hello lists it): VS Code and the companion
 *   - engine        core/lesson: connected, localEngine (main/localEngine.ts), keyStatus.cloud (config.status)
 *   - cloud         main/features/cloud.ts: cloud:get / feat:cloud (the install token's phase, never the token)
 * Prompts happen only in a click handler (onboarding:prompt in main/features/onboarding.ts). System Settings opens only
 * through core's permissions:open(kind), never a URL from here.
 *
 * The launch gate (common/gate.ts): onboarding:get's `gate` and feat:onboarding:gate are kept here (`gate`), and
 * `neededFirst()` names the part a closed gate starts on (login before setup), on every launch, not only a first run.
 * Prefs.onboarded is set only once the setup walk really showed (setupShown), never from a login screen.
 *
 * Consent (R05, R06): `consent` mirrors main's prefs.consent for this build's version (onboarding:get, the gate's
 * consent part). agree() is the consent screen's Continue (Consent.tsx); before it, runAction asks macOS for nothing.
 *
 * The recovery card (Onb-Permission-Recovery) opens on lesson.paused {reason: "permission"}, or when a permission this
 * window already watches goes from granted to denied during a lesson. It closes on lesson.resumed, when the grant is
 * back, on "Keep going without pointing" (Accessibility only), and when the lesson ends.
 */
import { create } from 'zustand'
import type { HealthItem, LibraryItem, PermissionKind } from '../../../../../../shared/contracts/events'
import { cleanGate, firstNeeded, type GatePart, type GateView } from '../../../../common/gate'
import { cmd, type Payload } from '../../../../common/wire'
import { bridge, isElectron } from '../../bridge'
import { emitUi, onMessage, onUi } from '../../core/bus'
import { canSend, notify, useLesson } from '../../core/lesson'
import { closeWindow, openLibrary } from '../../core/surfaces'
import { setPrefs } from '../../core/prefs'
import { sendAction } from '../../core/shortcuts'
import { lessonWatching } from './lessonWatch'

export type PermissionState = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
/**
 * main/permissions.ts. `relaunch`: switched on in System Settings, seen only after miyagi restarts. `place`: where miyagi
 * runs from ('dmg' | 'translocated': grants don't stick). `hint`: 'move' (to Applications), 'reset' (switch it off and on,
 * or remove and re-add: an earlier build's row), 'managed' (a device profile decides).
 */
export type Permissions = Record<PermissionKind, PermissionState> & {
  external: boolean
  at: number
  relaunch?: Array<'screen' | 'accessibility'>
  place?: 'applications' | 'translocated' | 'dmg' | 'other'
  hint?: Partial<Record<'screen' | 'accessibility', 'move' | 'reset' | 'managed'>>
}
/** main/features/cloud.ts CloudView: what a renderer may see (never the token). */
export type CloudView = { state: 'off' | 'minting' | 'ok' | 'failed'; configured: boolean; secure: boolean; hasToken: boolean; region?: boolean }
/**
 * What the window was opened for (window args `view`):
 *   intro      the first launch: the branded intro, then guided setup (main/features/onboarding.ts)
 *   setup      guided setup without the intro (a relaunch mid-setup, a reopen before setup is done)
 *   welcome    the old first-run name: same as intro (or setup once the intro has been seen)
 *   checklist  Review setup: the compact checklist (Settings, home, a later run)
 */
export type OnbView = 'intro' | 'setup' | 'welcome' | 'checklist'
/** The guided steps (steps.ts STEP_ORDER). */
export type GuidedStepId = 'screen' | 'accessibility' | 'companion' | 'engine'
/** What a row's button does. The component maps each to a handler below. */
export type RowAction = 'allow-screen' | 'open-accessibility' | 'open-screen-pane' | 'open-accessibility-pane' | 'reset-screen' | 'reset-accessibility' | 'relaunch' | 'install-companion' | 'get-vscode' | 'retry-engine' | 'copy-engine-details' | 'retry-cloud'
export type Asked = Partial<Record<'screen' | 'accessibility' | 'companion', number>>
export type RecoveryKind = Extract<PermissionKind, 'screen' | 'accessibility'>
/**
 * why: 'first' = Accessibility asked for the first time, as a lesson starts (it is not a setup step, steps.ts AT_FIRST_USE).
 * 'update' = on under an earlier build, off now (main's hint 'reset'): an update dropped it, seen as a lesson starts (MIC-200).
 */
export type Recovery = { kind: RecoveryKind; why: 'paused' | 'dropped' | 'first' | 'update'; title?: string; body?: string; at: number }

type State = {
  perms?: Permissions
  health?: Payload<'health'>
  cloud?: CloudView
  /** When the learner clicked a row's button: that row shows Watching while miyagi waits for it. */
  asked: Asked
  /** The companion install is running (main's execFile, or the engine's install action). */
  installing: boolean
  /** The install finished but VS Code hasn't connected after COMPANION_STALE_MS: the row says what to do, never Watching forever. */
  companionStale: boolean
  /** The last companion install failed (MIC-172): the row says so, offers Try again, and the walk can skip it. */
  companionFailed: boolean
  /** onboarding.json done flag (main/features/onboarding.ts). */
  done: boolean
  /** onboarding.json introSeen: the branded intro plays once per Mac, not again after a relaunch mid-setup. */
  introSeen: boolean
  /** onboarding:get answered (until then the window doesn't know which view to open with). */
  loaded: boolean
  /** The guided step on screen (the stage's fixtures read it; nothing else does). */
  step?: GuidedStepId
  /** Guided steps the learner skipped for now (the companion, when VS Code isn't on this Mac). */
  skippedSteps: GuidedStepId[]
  /** A cached lesson the engine offers for the first run (library answer). Only then does Ready show a lesson card. */
  suggestion?: LibraryItem
  recovery?: Recovery
  /** Permissions the learner chose to go on without, for this lesson ("Keep going without pointing"). */
  skipped: RecoveryKind[]
  /** The launch gate (main/gate.ts) as main last said. Closed until main answers. */
  gate: GateView
  /**
   * The learner agreed to this build's terms and privacy policy version (main's prefs.consent, R05 and R06). Until then
   * the consent screen shows instead of setup, and no row button asks macOS for anything (runAction).
   */
  consent: boolean
}

export const useOnboarding = create<State>(() => ({ asked: {}, installing: false, companionStale: false, companionFailed: false, done: false, introSeen: false, loaded: false, skipped: [], skippedSteps: [], gate: cleanGate(undefined), consent: false }))
const set = useOnboarding.setState
const get = useOnboarding.getState

/** Which window this module runs in (Electron loads index.html#/<route>; the stage is one page). */
function route(): string {
  if (!isElectron) return 'stage'
  return location.hash.replace(/^#\/?/, '') || 'overlay'
}
/** The recovery card lives in the overlay (the island); in the stage everything is one page. */
const hostsRecovery = (): boolean => route() === 'overlay' || route() === 'stage'

// ---- reads ---------------------------------------------------------------------------------------------------------

function applyPerms(p: unknown): void {
  if (!p || typeof p !== 'object') return
  const next = p as Permissions
  const prev = get().perms
  set({ perms: next })
  // A grant came back: the row stops watching, and an open recovery card for it closes.
  const rec = get().recovery
  if (rec && next[rec.kind] === 'granted') closeRecovery(true)
  // A grant went away during a lesson (only seen while someone watches: main polls only then).
  if (!hostsRecovery() || !prev) return
  const s = useLesson.getState()
  if (!s.lesson || !s.stepId) return
  for (const k of ['screen', 'accessibility'] as const) {
    if (prev[k] === 'granted' && next[k] === 'denied' && !get().skipped.includes(k)) openRecovery({ kind: k, why: 'dropped', at: Date.now() })
  }
}

export function refreshPerms(): Promise<void> {
  return bridge
    .invoke<Permissions | undefined>('permissions:get')
    .then(applyPerms)
    .catch(() => undefined)
}

/** health.get, when this engine understands it. Never prompts (engine side). */
export function requestHealth(): void {
  if (canSend('health.get')) bridge.send(cmd('health.get', {}))
}

export function refreshCloud(): void {
  bridge
    .invoke<CloudView>('cloud:get')
    .then((c) => c && set({ cloud: c }))
    .catch(() => undefined)
}

// Watching: main polls permissions only while at least one window asked for it. The stage has no poller of its own,
// so it reads permissions:get itself while watching.
const watchers = new Set<string>()
let stagePoll: ReturnType<typeof setInterval> | undefined
export function watchPerms(who: string, on: boolean): void {
  const before = watchers.size > 0
  if (on) watchers.add(who)
  else watchers.delete(who)
  const now = watchers.size > 0
  if (before === now) return
  bridge.invoke('permissions:watch', now).catch(() => undefined)
  if (!isElectron) {
    clearInterval(stagePoll)
    stagePoll = now ? setInterval(() => void refreshPerms(), 1000) : undefined
  }
  if (now) void refreshPerms()
}

bridge.onFeature('permissions', applyPerms)

/**
 * Nov 28 checkoff: during a lesson the overlay watches permissions, so main keeps its slow fresh read going
 * (permissions.ts GUARD_MS) and a grant switched off mid-lesson opens the recovery card. Without a watcher main never
 * reads again (its own Screen Recording answer stays "granted" until it restarts).
 */
if (hostsRecovery()) {
  let on = false
  const sync = (s: { lesson?: unknown; stepId?: unknown }): void => {
    const next = lessonWatching(s)
    if (next === on) return
    on = next
    watchPerms('lesson', on)
  }
  sync(useLesson.getState())
  useLesson.subscribe(sync)
}
bridge.onFeature('cloud', (c) => c && typeof c === 'object' && set({ cloud: c as CloudView }))
/** An installed companion that VS Code hasn't started yet (a window already open may need a reload; a closed VS Code needs opening). */
export const COMPANION_STALE_MS = 20_000
let staleTimer: ReturnType<typeof setTimeout> | undefined
function watchCompanion(on: boolean): void {
  if (staleTimer) clearTimeout(staleTimer)
  staleTimer = undefined
  set({ companionStale: false })
  if (!on) return
  staleTimer = setTimeout(() => {
    staleTimer = undefined
    const c = get().health?.items.find((i) => i.id === 'companion')
    if (!(c?.state === 'ok' && c.running !== false)) set({ companionStale: true })
  }, COMPANION_STALE_MS)
}
bridge.onFeature('onboarding:companion', (p) => {
  const st = (p as { state?: string } | undefined)?.state
  if (st === 'installing') {
    set({ installing: true, companionFailed: false })
    watchCompanion(false)
  } else if (st === 'done' || st === 'failed') {
    set({ installing: false, companionFailed: st === 'failed' })
    watchCompanion(st === 'done')
    requestHealth()
  }
})
onMessage('health', (p) => {
  set({ health: { items: Array.isArray(p.items) ? p.items : [], ready: p.ready, total: p.total } })
  const companion = p.items?.find((i) => i.id === 'companion')
  if (companion && companion.state !== 'checking') set({ installing: false })
  if (companion?.state === 'ok' && get().companionStale) watchCompanion(false)
  if (companion?.state === 'ok' && companion.running !== false && get().companionFailed) set({ companionFailed: false })
})
// A new engine: ask again (its health answer is what the rows show). The stage's window asks from its own effect.
onMessage('engine.hello', () => {
  if (route() === 'onboarding' || get().recovery) requestHealth()
})
onMessage('library', (p) => {
  if (!wantSuggestion) return
  const items = Array.isArray(p.items) ? p.items : []
  // The engine's pick: an item it flags as suggested, else the first cached lesson ready to start and not begun.
  const flagged = items.find((i) => (i as LibraryItem & { suggested?: boolean }).suggested === true && i.ready)
  const pick = flagged ?? items.find((i) => i.ready && !i.progress)
  set({ suggestion: pick })
})

let wantSuggestion = false
/** Ready asks the engine once for a first lesson (library.list). Without the capability there is no lesson card. */
export function requestSuggestion(): void {
  if (wantSuggestion || !canSend('library.list')) return
  wantSuggestion = true
  bridge.send(cmd('library.list', {}))
}

/** onboarding:get's consent (main: prefs.consent is this build's version), or the gate's consent part. */
export function consentFrom(r: { consent?: unknown; gate?: unknown } | undefined): boolean {
  return r?.consent === true || (r?.gate !== undefined && cleanGate(r.gate).consent)
}

bridge
  .invoke<{ done?: boolean; introSeen?: boolean; consent?: boolean; gate?: unknown }>('onboarding:get')
  .then((r) => set({ done: r?.done === true, introSeen: r?.introSeen === true, consent: consentFrom(r), loaded: true, ...(r?.gate === undefined ? {} : { gate: cleanGate(r.gate) }) }))
  .catch(() => set({ loaded: true }))
bridge.onFeature('onboarding:gate', (g) => {
  const gate = cleanGate(g)
  set({ gate, consent: gate.consent })
})

/**
 * The consent screen's Continue: main stamps prefs.consent {version, at} itself (onboarding:agree) and opens the
 * gate's consent part. → true once main said so; false leaves the screen up (nothing is asked or captured meanwhile).
 */
export async function agree(): Promise<boolean> {
  const ok = await bridge.invoke<boolean>('onboarding:agree').then(
    (v) => v === true,
    () => false
  )
  if (ok) set({ consent: true })
  return ok
}

/** The part a closed launch gate starts on (login before setup), or undefined when it is open. */
export function neededFirst(): GatePart | undefined {
  const g = get().gate
  return g.open ? undefined : firstNeeded(g)
}
refreshCloud()

// ---- the row buttons (every prompt or System Settings pane opens only here, on a click) ----------------------------

const noteAsked = (k: keyof Asked): void => set((s) => ({ asked: { ...s.asked, [k]: Date.now() } }))

/** Stage fixtures use this to start a row as already asked (the mockup's Watching row). */
export function markAsked(k: keyof Asked): void {
  noteAsked(k)
}

async function openPane(kind: PermissionKind): Promise<void> {
  // Tell the engine the learner is on it (it holds checks); the app opens the pane itself.
  if (canSend('permission.open')) bridge.send(cmd('permission.open', { kind }))
  await bridge.invoke<boolean>('permissions:open', kind).catch(() => false)
}

/** How long after the prompt miyagi looks for macOS's dialog taking focus before it opens the pane itself. */
export const DIALOG_GRACE_MS = 900

/** Did this window lose focus within `ms` (macOS's permission dialog came up in front)? Resolves early on a loss. */
export function lostFocus(ms: number, hasFocus: () => boolean = () => document.hasFocus(), step = 75): Promise<boolean> {
  return new Promise((resolve) => {
    const start = Date.now()
    const tick = (): void => {
      if (!hasFocus()) return resolve(true)
      if (Date.now() - start >= ms) return resolve(false)
      setTimeout(tick, step)
    }
    tick()
  })
}

/**
 * One click, one macOS window (Luke, Dec 16: "the number of approvals is a lot"). The first ask of a launch makes macOS
 * show its own dialog, whose "Open System Settings" goes to the right switch: opening the pane on the same click put a
 * second window on top of it, and the dialog stayed up behind the pane after the grant. So the pane opens only when no
 * dialog came up: a later ask (macOS asks once per launch, main/promptGate.ts), or this window kept its focus. When
 * miyagi can't tell (an older main, a window without focus such as the overlay's recovery card) it opens the pane,
 * as before. beforePrompt and paneUnlessDialog sit around the prompt call in runAction.
 */
type BeforePrompt = { first: boolean; focused: boolean }

/** Read just before the click's prompt: is this the launch's first ask for the kind, and does this window have focus. */
async function beforePrompt(kind: 'screen' | 'accessibility'): Promise<BeforePrompt> {
  const first = (await bridge.invoke<boolean>('onboarding:asked', kind).catch(() => true)) === false
  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' && document.hasFocus()
  return { first, focused }
}

/** After the prompt: the pane, unless macOS's own dialog came up (the first ask, and it took this window's focus). */
async function paneUnlessDialog(kind: 'screen' | 'accessibility', pre: BeforePrompt): Promise<void> {
  if (pre.first && pre.focused && (await lostFocus(DIALOG_GRACE_MS))) {
    // macOS's dialog is up; its button opens the pane. The engine still hears that the learner is on it.
    if (canSend('permission.open')) bridge.send(cmd('permission.open', { kind }))
    return
  }
  await openPane(kind)
}

/** The companion: main installs the bundled extension with VS Code's own CLI; without one, the engine's own fix. */
async function installCompanion(item?: HealthItem): Promise<void> {
  noteAsked('companion')
  set({ installing: true, companionFailed: false })
  watchCompanion(false)
  const r = await bridge.invoke<{ ok: boolean; reason?: string }>('onboarding:install-companion').catch(() => ({ ok: false, reason: 'unavailable' }))
  if (r?.ok) {
    set({ installing: false })
    watchCompanion(true)
    requestHealth()
    return
  }
  // Nothing bundled here (dev, the stage): the engine's health row says how to fix it (fix: an action kind).
  if (item?.fix === 'install') {
    sendAction('install', item.id)
    return
  }
  // Never Watching after a failure (MIC-172, Luke): the row says it didn't work, offers Try again and Skip for now.
  set({ installing: false, companionFailed: r?.reason === 'failed' || r?.reason === 'unavailable' })
  notify("Couldn't add the companion to VS Code. Try again.", 'info', { id: 'onb-companion' })
}

export async function runAction(a: RowAction, item?: HealthItem): Promise<void> {
  // No macOS prompt and no System Settings pane before the learner agreed (R05). Main refuses the prompt too; the
  // consent screen covers these buttons until then, so this only stops a stray call.
  if ((a === 'allow-screen' || a === 'open-accessibility' || a === 'open-screen-pane' || a === 'open-accessibility-pane' || a === 'reset-screen' || a === 'reset-accessibility') && !get().consent) return
  // Never ask macOS again for a grant that is already on (here, or in System Settings waiting for a restart): only the
  // pane opens then. A capture to make macOS ask, for a grant it already gave, is the nag the learner saw.
  const on = (k: 'screen' | 'accessibility'): boolean => get().perms?.[k] === 'granted' || !!get().perms?.relaunch?.includes(k)
  if (a === 'allow-screen' && on('screen')) a = 'open-screen-pane'
  if (a === 'open-accessibility' && on('accessibility')) a = 'open-accessibility-pane'
  switch (a) {
    case 'allow-screen':
      noteAsked('screen')
      {
        // A capture makes macOS ask (main, on this click only); then the pane, unless macOS's own dialog is up.
        const pre = await beforePrompt('screen')
        await bridge.invoke('onboarding:prompt', 'screen').catch(() => false)
        await paneUnlessDialog('screen', pre)
      }
      return
    case 'open-accessibility': {
      noteAsked('accessibility')
      const pre = await beforePrompt('accessibility')
      await bridge.invoke('onboarding:prompt', 'accessibility').catch(() => false)
      await paneUnlessDialog('accessibility', pre)
      return
    }
    case 'open-screen-pane':
      await openPane('screen')
      return
    case 'open-accessibility-pane':
      await openPane('accessibility')
      return
    case 'reset-screen':
    case 'reset-accessibility': {
      // Only on this click: tccutil reset for miyagi's row (main), then the pane, where they switch it on again.
      const kind = a === 'reset-screen' ? 'screen' : 'accessibility'
      await bridge.invoke('permissions:reset', kind).catch(() => false)
      await openPane(kind)
      return
    }
    case 'relaunch':
      // main notes which grants this restart is for (the restart-loop guard), then quits and reopens miyagi.
      await bridge.invoke('permissions:relaunch').catch(() => false)
      return
    case 'install-companion':
      return installCompanion(item)
    case 'get-vscode':
      noteAsked('companion')
      await bridge.invoke('open:external', 'https://code.visualstudio.com/download').catch(() => false)
      return
    case 'retry-engine':
      await bridge.invoke('engine-local:restart').catch(() => undefined)
      return
    case 'copy-engine-details': {
      // main/localEngine.ts: the state, why, and the end of engine.log (keys and tokens hidden) on the clipboard.
      const ok = await bridge.invoke<boolean>('engine-local:details').catch(() => false)
      notify(ok ? 'Details copied.' : "Couldn't copy the details.", 'info', { id: 'onb-engine-details' })
      return
    }
    case 'retry-cloud':
      await bridge
        .invoke<CloudView>('cloud:retry')
        .then((c) => c && set({ cloud: c }))
        .catch(() => undefined)
      return
  }
}

// ---- the guided walk ----------------------------------------------------------------------------------------------

/** The intro played (or was skipped): it won't play again on this Mac. */
export function markIntroSeen(): void {
  if (get().introSeen) return
  set({ introSeen: true })
  bridge.invoke('onboarding:intro-seen').catch(() => undefined)
}

export function setGuidedStep(step: GuidedStepId | undefined): void {
  if (step) setupShown = true
  if (get().step !== step) set({ step })
}

/**
 * The setup walk really showed in this window (the setup window, or the flow's setup / ready screens). Only then does
 * markDone set Prefs.onboarded: a login screen alone never does.
 */
let setupShown = route() === 'onboarding'
export function noteSetupShown(): void {
  setupShown = true
}

/** "Skip for now" (the companion without VS Code, or after its install failed): the walk moves on; the checklist still shows it as Not yet. */
export function skipStep(step: GuidedStepId): void {
  set((s) => ({ skippedSteps: [...s.skippedSteps.filter((k) => k !== step), step] }))
}

// ---- finishing -----------------------------------------------------------------------------------------------------

/** Setup is done once on this Mac: onboarding.json in userData (main), and the shared pref once setup really ran. */
export function markDone(): void {
  if (get().done) return
  set({ done: true })
  bridge.invoke('onboarding:done').catch(() => undefined)
  if (setupShown) setPrefs({ onboarded: true })
}

/**
 * Start learning: the lesson the Ready card shows (the engine's suggestion, zero model calls), else home: the Library
 * (Continue, Ready to run, New lesson), the same window a click on the miyagi app opens from now on (launch-ease
 * lane). Then the setup window closes.
 */
export function startLearning(): void {
  markDone()
  const pick = get().suggestion
  if (pick && canSend('library.start')) bridge.send(cmd('library.start', { id: pick.id }))
  else void openLibrary()
  void closeWindow('onboarding')
}

// ---- the recovery card ---------------------------------------------------------------------------------------------

function openRecovery(r: Recovery): void {
  if (!hostsRecovery()) return
  const had = !!get().recovery
  set({ recovery: r })
  if (had) return
  watchPerms('recovery', true)
  requestHealth()
  emitUi('surface', { id: 'recovery', open: true })
}

export function closeRecovery(back = false): void {
  const r = get().recovery
  if (!r) return
  set({ recovery: undefined })
  watchPerms('recovery', false)
  emitUi('surface', { id: 'recovery', open: false })
  if (back) notify(r.kind === 'screen' ? 'Screen Recording is back on.' : r.why === 'first' ? 'Accessibility is on.' : 'Accessibility is back on.', 'info', { id: 'onb-recovery' })
}

/** "Keep going without pointing": the lesson goes on; miyagi won't point at buttons until it is back. */
export function keepGoing(): void {
  const r = get().recovery
  if (!r || r.kind !== 'accessibility') return
  set((s) => ({ skipped: [...s.skipped.filter((k) => k !== r.kind), r.kind] }))
  closeRecovery()
}

/** Which grant a pause is about: the one that's off now (Screen Recording first: without it nothing works). */
function pausedKind(p?: Permissions): RecoveryKind {
  if (p?.screen === 'denied') return 'screen'
  return 'accessibility'
}

/**
 * Accessibility at first use (Michael, Dec 19, MIC-171): setup no longer asks for it. The first time a lesson has a
 * step while Accessibility reads off, the card asks once per launch, with "Keep going without pointing" (Esc too).
 * Never over another card, never when the learner already chose to go on without it, never when miyagi can't tell.
 */
let firstPointOffered = false
/** Kinds already offered an 'update' card this launch. */
const updateOffered = new Set<RecoveryKind>()
export function firstPointCheck(): void {
  if (!hostsRecovery() || get().recovery) return
  const s = useLesson.getState()
  if (!lessonWatching(s)) return
  // An update dropped a grant the learner gave before (MIC-200): say so plainly, Screen Recording first.
  // A launch reads that state from the start, so the in-lesson granted -> denied check (applyPerms) never sees it.
  const p = get().perms
  for (const k of ['screen', 'accessibility'] as const) {
    if (p?.hint?.[k] !== 'reset' || p[k] === 'granted' || updateOffered.has(k) || get().skipped.includes(k)) continue
    updateOffered.add(k)
    if (k === 'accessibility') firstPointOffered = true
    openRecovery({ kind: k, why: 'update', at: Date.now() })
    return
  }
  if (firstPointOffered) return
  const ax = p?.accessibility
  if (ax !== 'denied' && ax !== 'not-determined') return
  if (get().skipped.includes('accessibility')) return
  firstPointOffered = true
  openRecovery({ kind: 'accessibility', why: 'first', at: Date.now() })
}
/** Tests: forget that the card was offered this launch. */
export function resetFirstPoint(): void {
  firstPointOffered = false
  updateOffered.clear()
}
if (hostsRecovery()) {
  useLesson.subscribe(() => firstPointCheck())
  useOnboarding.subscribe((s, prev) => {
    if (s.perms !== prev.perms) firstPointCheck()
  })
}

onMessage('lesson.paused', (p) => {
  if (p.reason !== 'permission' || !hostsRecovery()) return
  void refreshPerms().then(() => {
    const kind = pausedKind(get().perms)
    if (get().perms?.[kind] === 'granted') return
    openRecovery({ kind, why: 'paused', title: p.title, body: p.body, at: Date.now() })
  })
})
onMessage('lesson.resumed', () => {
  const r = get().recovery
  if (r) closeRecovery(r.why === 'paused')
})
onMessage('lesson.ended', () => {
  closeRecovery()
  set({ skipped: [] })
})
onUi('reset', () => {
  closeRecovery()
  set({ skipped: [] })
})
// Esc on the recovery card: the same as "Keep going without pointing" (Accessibility only; Screen Recording stays).
onUi('dismiss', () => {
  if (get().recovery?.kind === 'accessibility') keepGoing()
})

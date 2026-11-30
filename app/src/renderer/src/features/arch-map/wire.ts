/**
 * Feature: arch-map. The wiring: when to ask the engine where the parts are, and when everything ends.
 *
 *   probe     The Diagram flyout opens on the live network (diagrams/store: open, and the shown diagram passes
 *             isLiveNetwork): one code.locate for every part with code, no reveal. Again while it stays open and the
 *             step isn't connected (model.probeDelay): every PROBE_MS for PROBE_TRIES asks, then every PROBE_SLOW_MS.
 *             A check.updated for the step on screen probes too (PROBE_CHECK_MS after the last), so code pasted with
 *             the flyout open shows the controls.
 *   answers   code.located goes to store.accept (only reqIds sent from here; "mock" = the oldest waiting).
 *   focus     The step's first open (design UX 7): once the probe connects the step, if a focus part is on screen and
 *             the step's focus view hasn't opened yet, the board opens on the focus parts in focus order, those not
 *             written yet included (model.focusStops, store.showFocus). Otherwise the flyout stays small (focus dimming).
 *   stops     Each new stop (store `n`) needs a fresh read of its part (store.unsettle: a prefetch from before a scroll
 *             can't land the branch), and asks for it, with reveal when the last read can't show its lines
 *             (model.needsReveal), plus the next tour stop (prefetch, no reveal). Then only the shown part, never with
 *             reveal (the learner's own scrolling is never undone), skipped while its ask is waiting, on the
 *             model.pollDelay schedule: every POLL_MS at first, then slower, then not at all until the next stop.
 *   end       The flyout closes or shows another kind, step.started (not a replay of this step), step.passed,
 *             lesson.ended, reset, dismiss: store.end(). A new step also forgets what was located.
 *
 * Load order: this imports diagrams/store, so it must load after the drawer store (arch-map sorts after annotate,
 * which loads it first). No store module imports arch-map.
 */
import { onMessage, onUi } from '../../core/bus'
import { canSend } from '../../core/lesson'
import { isLiveNetwork, useDiagram } from '../diagrams/store'
import { focusStops, needsReveal, pollDelay, probeDelay } from './model'
import { accept, currentFocus, currentParts, currentStepId, end, locate, markAutoShown, newStep, pendingAsks, probe, resetArch, showFocus, unsettle, useArchMap } from './store'
import { POLL_MS, PROBE_CHECK_MS } from './types'

type DiagramState = ReturnType<typeof useDiagram.getState>
/** The flyout is out and shows the live network. */
const liveShown = (d: DiagramState): boolean => d.open && !!d.diagram && isLiveNetwork(d.diagram)

// ---- probe --------------------------------------------------------------------------------------------------------

let probeTimer: ReturnType<typeof setTimeout> | undefined
let tries = 0
/** The step whose focus view may open on this flyout open, once the probe connects it. */
let autoFor: string | undefined

function stopProbe(): void {
  clearTimeout(probeTimer)
  probeTimer = undefined
}

function retry(): void {
  probeTimer = undefined
  if (!liveShown(useDiagram.getState()) || useArchMap.getState().connected || !currentParts().length) return
  tries++
  probe()
  probeTimer = setTimeout(retry, probeDelay(tries))
}

/** The flyout opened on the live network: probe now (a fresh first read), then retry while not connected. */
function opened(): void {
  stopProbe()
  tries = 0
  autoFor = undefined
  if (!currentParts().length || !canSend('code.locate')) return
  const step = currentStepId()
  if (step && currentFocus()?.length && !useArchMap.getState().autoShown.includes(step)) autoFor = step
  tries = 1
  probe()
  probeTimer = setTimeout(retry, probeDelay(tries))
}

function closed(): void {
  stopProbe()
  stopCheckProbe()
  autoFor = undefined
  end()
}

/** After an answer: the step's first open shows its focus parts on the board, if one of them is on screen. */
function maybeFocus(): void {
  const step = autoFor
  const s = useArchMap.getState()
  if (!step || !s.connected) return
  // Decided once, on the first answer that connects the step.
  autoFor = undefined
  if (step !== currentStepId() || !liveShown(useDiagram.getState())) return
  if (s.view !== 'small' || s.mode !== 'off' || s.autoShown.includes(step)) return
  const stops = focusStops(currentParts(), currentFocus(), s.located)
  if (!stops.length) return
  markAutoShown(step)
  showFocus(stops)
}

/** A check.updated for the step on screen: probe again once they stop coming, if the step still isn't connected. */
let checkTimer: ReturnType<typeof setTimeout> | undefined
function stopCheckProbe(): void {
  clearTimeout(checkTimer)
  checkTimer = undefined
}
function checkProbe(): void {
  stopCheckProbe()
  checkTimer = setTimeout(() => {
    checkTimer = undefined
    if (!liveShown(useDiagram.getState()) || useArchMap.getState().connected || !currentParts().length) return
    probe()
  }, PROBE_CHECK_MS)
}

// ---- stops --------------------------------------------------------------------------------------------------------

let pollTimer: ReturnType<typeof setTimeout> | undefined
let lastN: number | undefined
/** When the stop up now started (its poll schedule counts from here). */
let stopAt = 0

function stopPoll(): void {
  clearTimeout(pollTimer)
  pollTimer = undefined
}

/** The shown part's next ask, on the pollDelay schedule (none: the polling for this stop is over). */
function schedulePoll(): void {
  const id = shownId()
  const delay = id ? pollDelay(Date.now() - stopAt, useArchMap.getState().located[id]?.reason) : undefined
  pollTimer = delay === undefined ? undefined : setTimeout(poll, delay)
}

const shownId = (s = useArchMap.getState()): string | undefined => (s.mode === 'off' ? undefined : s.stops[s.i])
const hasCode = (id: string): boolean => !!currentParts().find((p) => p.id === id)?.code

/** A new stop: its part needs a fresh read; ask for it (reveal when needed) and the next stop's, then poll it. */
function startStop(id: string): void {
  stopPoll()
  const s = useArchMap.getState()
  const after = s.mode === 'tour' || s.mode === 'focus' ? s.stops[s.i + 1] : undefined
  if (!hasCode(id)) {
    if (after) locate([after])
    return
  }
  unsettle(id)
  stopAt = Date.now()
  locate(after ? [id, after] : [id], needsReveal(s.located[id]) ? id : undefined)
  schedulePoll()
}

function poll(): void {
  pollTimer = undefined
  const id = shownId()
  if (!id) return
  const now = Date.now()
  // Its last ask is still waiting (a slow engine): don't pile more on.
  if (!pendingAsks().some((p) => p.ids.includes(id) && now - p.at < 2 * POLL_MS)) locate([id])
  schedulePoll()
}

useArchMap.subscribe((s) => {
  const id = shownId(s)
  if (!id) {
    lastN = undefined
    if (pollTimer) stopPoll()
    return
  }
  if (s.n === lastN) return
  lastN = s.n
  startStop(id)
})

// ---- the bus ------------------------------------------------------------------------------------------------------

useDiagram.subscribe((d, prev) => {
  const on = liveShown(d)
  const was = liveShown(prev)
  if (on && !was) opened()
  else if (!on && was) closed()
})

onMessage('code.located', (p) => {
  if (accept(p)) maybeFocus()
})

onMessage('check.updated', (p) => {
  const step = currentStepId()
  if (step && p?.stepId === step && !useArchMap.getState().connected) checkProbe()
})

/** The step the located parts belong to (a replay of it keeps them). */
let lastStep: string | undefined
onMessage('step.started', (p) => {
  if (p.replay && p.stepId === lastStep) return
  lastStep = p.stepId
  stopProbe()
  stopCheckProbe()
  autoFor = undefined
  newStep()
})
onMessage('step.passed', () => end())
onMessage('lesson.ended', () => {
  stopProbe()
  stopCheckProbe()
  autoFor = undefined
  end()
})
onUi('reset', () => {
  stopProbe()
  stopCheckProbe()
  autoFor = undefined
  lastStep = undefined
  resetArch()
})
onUi('dismiss', () => {
  end()
})

/** For tests: is a probe retry, a check.updated probe or a stop poll scheduled. */
export function timers(): { probe: boolean; poll: boolean; check: boolean } {
  return { probe: !!probeTimer, poll: !!pollTimer, check: !!checkTimer }
}

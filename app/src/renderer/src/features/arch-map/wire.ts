/**
 * Feature: arch-map. The wiring: when to ask the engine where the parts are, and when everything ends.
 *
 *   probe     The Diagram flyout opens on the live network (diagrams/store: open, and the shown diagram passes
 *             isLiveNetwork): one code.locate for every part with code, no reveal. Again every PROBE_MS while it stays
 *             open and the step isn't connected, PROBE_TRIES asks in all.
 *   answers   code.located goes to store.accept (only reqIds sent from here; "mock" = the oldest waiting).
 *   focus     The step's first open (design UX 7): once the probe connects the step, if a focus part is on screen and
 *             the step's focus view hasn't opened yet, the board opens on the focus parts found (store.showFocus).
 *             Otherwise the flyout stays small (focus dimming only).
 *   stops     Each new stop (store `n`) asks for its part, with reveal when the last read can't show its lines
 *             (model.needsReveal), plus the next tour stop (prefetch, no reveal). Then every POLL_MS only the shown
 *             part, never with reveal (the learner's own scrolling is never undone), skipped while its ask is waiting.
 *   end       The flyout closes or shows another kind, step.started (not a replay of this step), step.passed,
 *             lesson.ended, reset, dismiss: store.end(). A new step also forgets what was located.
 *
 * Load order: this imports diagrams/store, so it must load after the drawer store (arch-map sorts after annotate,
 * which loads it first). No store module imports arch-map.
 */
import { onMessage, onUi } from '../../core/bus'
import { canSend } from '../../core/lesson'
import { isLiveNetwork, useDiagram } from '../diagrams/store'
import { focusIds, needsReveal, partConnected } from './model'
import { accept, currentFocus, currentParts, currentStepId, end, locate, markAutoShown, newStep, pendingAsks, probe, resetArch, showFocus, useArchMap } from './store'
import { POLL_MS, PROBE_MS, PROBE_TRIES } from './types'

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
  if (!liveShown(useDiagram.getState()) || useArchMap.getState().connected || tries >= PROBE_TRIES) return
  tries++
  probe()
  probeTimer = setTimeout(retry, PROBE_MS)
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
  probeTimer = setTimeout(retry, PROBE_MS)
}

function closed(): void {
  stopProbe()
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
  const found = focusIds(currentParts(), currentFocus()).filter((id) => partConnected(s.located[id]))
  if (!found.some((id) => !!s.located[id]?.rect)) return
  markAutoShown(step)
  showFocus(found)
}

// ---- stops --------------------------------------------------------------------------------------------------------

let pollTimer: ReturnType<typeof setInterval> | undefined
let lastN: number | undefined

function stopPoll(): void {
  clearInterval(pollTimer)
  pollTimer = undefined
}

const shownId = (s = useArchMap.getState()): string | undefined => (s.mode === 'off' ? undefined : s.stops[s.i])
const hasCode = (id: string): boolean => !!currentParts().find((p) => p.id === id)?.code

/** A new stop: ask for its part (reveal when needed) and the next stop's, then poll the shown part. */
function startStop(id: string): void {
  stopPoll()
  const s = useArchMap.getState()
  const after = s.mode === 'tour' || s.mode === 'focus' ? s.stops[s.i + 1] : undefined
  if (!hasCode(id)) {
    if (after) locate([after])
    return
  }
  locate(after ? [id, after] : [id], needsReveal(s.located[id]) ? id : undefined)
  pollTimer = setInterval(poll, POLL_MS)
}

function poll(): void {
  const id = shownId()
  if (!id) return stopPoll()
  const now = Date.now()
  // Its last ask is still waiting (a slow engine): don't pile more on.
  if (pendingAsks().some((p) => p.ids.includes(id) && now - p.at < 2 * POLL_MS)) return
  locate([id])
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

/** The step the located parts belong to (a replay of it keeps them). */
let lastStep: string | undefined
onMessage('step.started', (p) => {
  if (p.replay && p.stepId === lastStep) return
  lastStep = p.stepId
  stopProbe()
  autoFor = undefined
  newStep()
})
onMessage('step.passed', () => end())
onMessage('lesson.ended', () => {
  stopProbe()
  autoFor = undefined
  end()
})
onUi('reset', () => {
  stopProbe()
  autoFor = undefined
  lastStep = undefined
  resetArch()
})
onUi('dismiss', () => {
  end()
})

/** For tests: is a probe retry or a stop poll scheduled. */
export function timers(): { probe: boolean; poll: boolean } {
  return { probe: !!probeTimer, poll: !!pollTimer }
}

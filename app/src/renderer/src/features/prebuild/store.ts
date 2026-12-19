/**
 * Feature: prebuild (MIC-197), the side effects of model.ts. Every window follows the record (localStorage
 * `miyagi.prebuild` + the engine's `library.prepared`), so Home shows Ready in whichever window it is in; only the
 * overlay window (always open, through setup too) sends the one learn {prepare: true}.
 *
 *   usePrebuilt()       the record for Home (homeState)
 *   attachPrebuild()    the overlay's sender: when the answers, the engine or the network change, wait a moment
 *                       (answers changed from Settings settle), then send if shouldPrepare says so
 */
import { create } from 'zustand'
import { bridge, isElectron } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend, useLesson } from '../../core/lesson'
import { cmd } from '../../../../common/wire'
import { PLANS } from '../plans/catalog'
import { useQuiz } from '../onboarding-quiz/store'
import { applyPrepared, CAPABILITY, cleanPrebuilt, prepareGoal, sent, shouldPrepare, type Prebuilt } from './model'

const KEY = 'miyagi.prebuild'
const SETTLE_MS = 1500

function read(): Prebuilt | undefined {
  try {
    return cleanPrebuilt(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return undefined
  }
}
function write(p: Prebuilt | undefined): void {
  usePrebuilt.setState({ saved: p })
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* no storage: this run still knows */
  }
}

export const usePrebuilt = create<{ saved?: Prebuilt }>(() => ({ saved: typeof localStorage === 'undefined' ? undefined : read() }))

onMessage('library', (p) => {
  const prev = usePrebuilt.getState().saved
  const next = applyPrepared(prev, p.prepared, Date.now())
  if (next !== prev) write(next)
})

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) usePrebuilt.setState({ saved: read() })
  })

const sentThisRun = new Set<string>()

/** Send learn {prepare: true} for Start here's goal if it is time (model.shouldPrepare). */
export function maybePrepare(): boolean {
  const q = useQuiz.getState()
  const goal = prepareGoal(q.answers, q.seen, PLANS)
  const saved = usePrebuilt.getState().saved
  const online = typeof navigator === 'undefined' || navigator.onLine !== false // offline: skip quietly
  if (!shouldPrepare({ goal, saved, sentThisRun, connected: useLesson.getState().connected, canPrepare: canSend(CAPABILITY), online })) return false
  sentThisRun.add(goal!)
  write(sent(saved, goal!, Date.now()))
  bridge.send(cmd('learn', { query: goal!, mode: 'lesson', prepare: true }))
  return true
}

const isOverlayWindow = !isElectron || typeof location === 'undefined' || /^#?\/?(overlay)?$/.test(location.hash)

/** The overlay's sender. Returns its cleanup. */
export function attachPrebuild(): () => void {
  if (!isOverlayWindow) return () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (): void => {
    clearTimeout(timer)
    timer = setTimeout(maybePrepare, SETTLE_MS)
  }
  const offs = [useQuiz.subscribe(soon), useLesson.subscribe((s, prev) => (s.connected !== prev.connected || s.hello !== prev.hello) && soon())]
  if (typeof window !== 'undefined') window.addEventListener('online', soon)
  soon()
  return () => {
    clearTimeout(timer)
    offs.forEach((f) => f())
    if (typeof window !== 'undefined') window.removeEventListener('online', soon)
  }
}

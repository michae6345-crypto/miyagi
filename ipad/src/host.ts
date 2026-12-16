/**
 * The iPad shell's bridge: what Electron's preload + main are on the Mac, in one web view (docs/IPAD.md, section 4).
 *
 * It sets `window.tut` BEFORE the renderer's module script runs, so app/src/renderer/src/bridge.ts takes the same path
 * it takes in Electron and no core file changes. There is one window, so the overlay route is the whole app: the
 * island, the cards and the docked lesson panel, with features/workspace drawing the editor to its left.
 *
 *   engine     ipad/src/engine.ts (in this web view), speaking shared/contracts/events.ts
 *   signals    what main relays between windows is simply fired back here (one window)
 *   features   workspace:* channels answered by the engine; anything else resolves to undefined
 *   keys       a hardware keyboard's ⌃⌥E / ⌃⌥H / ⌃⌥S / ⌃⌥D / ⌃⌥← reach the overlay as main's 'shortcut' signal does
 */
import type { Incoming, Outgoing } from '../../app/src/common/wire'
import { describePlatform } from '../../app/src/main/platform'
import type { Layout, TutBridge, UiSignal, Unsub } from '../../app/src/preload/api'
import { Engine, type Lesson } from './engine'
import { Python } from './python'
import lesson from './lessons/tip-calculator.json'

type Cb = (payload?: unknown) => void

const subs = new Map<string, Set<Cb>>()
const sub = (name: string, cb: Cb): Unsub => {
  if (!subs.has(name)) subs.set(name, new Set())
  subs.get(name)!.add(cb)
  return () => void subs.get(name)!.delete(cb)
}
const fire = (name: string, payload?: unknown): void => subs.get(name)?.forEach((cb) => cb(payload))

/** Events so far, replayed to a late subscriber (Electron's ready() asks main for the same). */
const log: Incoming[] = []
const emitEvent = (m: Incoming): void => {
  log.push(m)
  if (log.length > 400) log.splice(0, log.length - 400)
  fire('engine:event', m)
}

const base = new URL('./', location.href).href
const python = new Python(base)
const engine = new Engine(lesson as Lesson, python, emitEvent, (ch, p) => fire(`feature:${ch}`, p))

/** The whole iPad screen is the "display": no notch, the island sits under the status bar, centered. */
function layout(): Layout {
  const w = innerWidth
  const h = innerHeight
  return {
    origin: { x: 0, y: 0 },
    width: w,
    height: h,
    workArea: { x: 0, y: 0, width: w, height: h },
    pillTop: 12,
    notch: { hasNotch: false, x: (w - 185) / 2, width: 185, height: 32, place: 'below' }
  } as Layout
}

const handlers: Record<string, (...args: unknown[]) => unknown> = {
  // Main's sign-in gate (core/gate.ts): open. Accounts and sign-in on iPad come with synced progress (ipad/README.md).
  'onboarding:get': () => ({ gate: { login: true, setup: true, open: true } }),
  'workspace:open': () => engine.open(),
  'workspace:code': (p) => engine.setCode((p as { code: string }).code),
  'workspace:run': () => engine.run()
}

let started = false
const platform = { ...describePlatform('darwin'), pillTop: 12 }

const tut: TutBridge & { device: 'ipad' } = {
  device: 'ipad',
  platform,
  onEvent(cb) {
    return sub('engine:event', cb as Cb)
  },
  onStatus(cb) {
    return sub('engine:status', cb as Cb)
  },
  send(m: Outgoing) {
    engine.receive(m)
  },
  ready() {
    fire('ui:layout', layout())
    fire('engine:status', true)
    if (!started) {
      started = true
      engine.start()
    } else for (const m of log) fire('engine:event', m)
  },
  on(signal: UiSignal, cb) {
    return sub(`ui:${signal}`, cb)
  },
  emit(signal: UiSignal, payload) {
    // One window: what main would relay to another window comes straight back. Mouse click-through and the
    // launcher's window dance have no meaning here.
    if (signal === 'overlay:interactive' || signal === 'launcher:toggle' || signal === 'island:size') return
    fire(`ui:${signal}`, payload)
  },
  invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    const h = handlers[channel]
    try {
      return Promise.resolve((h ? h(...args) : undefined) as T)
    } catch (e) {
      return Promise.reject(e)
    }
  },
  onFeature(channel, cb) {
    return sub(`feature:${channel}`, cb)
  }
}

window.tut = tut
if (!location.hash) history.replaceState(null, '', '#/overlay')

addEventListener('resize', () => fire('ui:layout', layout()))

// A hardware keyboard: the Mac's lesson keys work while miyagi is in front (no global shortcuts on iPadOS).
const KEYS: Record<string, string> = { KeyE: 'explain', KeyH: 'hint', KeyS: 'show_me', KeyD: 'diagram', ArrowLeft: 'back' }
addEventListener(
  'keydown',
  (e: KeyboardEvent) => {
    const kind = e.ctrlKey && e.altKey ? KEYS[e.code] : undefined
    if (!kind) return
    e.preventDefault()
    fire('ui:shortcut', kind)
  },
  true
)

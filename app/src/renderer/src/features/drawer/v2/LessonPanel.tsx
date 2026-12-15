/**
 * Feature: drawer (v2, BUILD-PLAN A1). The lesson panel docked at the right edge (Les-Working, Les-Checking,
 * Les-NotYet, Les-Hint, Les-Passed): 360 wide, 16 in from the edge, top 52 at 1440x900 (core/dock panelRect).
 *
 * Top to bottom: Header (tree, miyagi, collapse; lesson title, step dots, "Step N of M"), a hairline, the state's body,
 * the ONE primary (Check my work / Checking / Check again / Next step, or "Continue to step N" on a done step the
 * learner went back to) over a fixed status slot, a hairline and "Need help" (not on Les-Passed), then the keys line
 * (Esc hide, ask miyagi). Back and Next sit in the header's step row (beta feedback Dec 6, MIC-157 / MIC-158). The view comes from view.ts (passed >
 * checking > notyet > hint > working). The panel hugs its content; past the dock's height the middle scrolls.
 *
 * Motion (UI-POLISH-SPEC 5, persona QA "states snap"):
 *   in / out     a lesson's first step slides the panel in from the right edge; collapsing morphs it into the Mini pill
 *                and reopening grows it back out of the pill (useDrawer.via). Opacity only with reduced motion.
 *   height       the body's height springs to its content, so the card grows and shrinks instead of jumping.
 *   state        Not yet, Hint and Passed rise in (6 px, house spring, 180 ms fade; exit 120 ms). Working and
 *                Checking are one screen, so pressing Check moves nothing but the button and its caption.
 *   next step    "Next step" slides the passed screen out to the left and the new step in from the right (Back: the
 *                other way).
 *
 * The hint sits ABOVE the code, never instead of it (persona QA: the learner lost the lines they were typing at the
 * moment they were stuck). Enter presses the primary when focus isn't in a text field or on a button. While a
 * blocking island card is up (engine offline, the recovery card) the panel's primary steps down to the quiet style, so
 * the card's action is the only white button on screen.
 *
 * While shown it tells core/dock (setDock) where it is, so the island's cards step around it and the engine keeps VS
 * Code beside it (panel.state, when the engine lists it).
 *
 * Movable (user report on main 1d453ca0: "the step panel on the right can't be moved"): drag it by its header (not its
 * buttons) anywhere in the work area; it stays where it is let go (saved, ./drag.ts), and a double-click on the header
 * sends it back to the dock. The dock rect it reports is where it really is, so cards and the engine follow it.
 */
import { AnimatePresence, motion, useIsPresent, useReducedMotion, type TargetAndTransition, type Variants } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Layout } from '../../../../../preload/api'
import { panelRect, setDock } from '../../../core/dock'
import { islandBoxNow, useIslandBox } from '../../../core/Island'
import { useLesson } from '../../../core/lesson'
import { sendAction, triggerShortcut } from '../../../core/shortcuts'
import { color, type2 } from '../../../core/theme'
import { beat, fade, rise, sizeMove, spring, springOut } from '../../../core/ui/motion'
import { GlassCard } from '../../../core/ui/GlassCard'
import { PrimaryButton, QuietButton } from '../../../core/ui/buttons'
import { queueCheck, useLinkGate, useQueuedCheck, type Gate } from '../../errors/gate'
import { useSearch } from '../../launcher/store'
import { collapsePanel, useDrawer } from '../store'
import { closeHint, releasePass } from './panelStore'
import { Header } from './Header'
import { Help, useWaitingOn } from './Help'
import { KeysRow } from './KeysRow'
import { CodeBlock, MissingBlock, StepIntro } from './StepBody'
import { CheckingCaption, HintBox, NotYetBox, PassedBody } from './states'
import { Divider } from './ui'
import { PageSource } from './Source'
import { useCheckStuck, usePanelModel, type PanelModel } from './view'
import { goToStep } from './nav'
import { clampOffset, dragClickGuard, isDrag, HOME, movedRect, ownsPress, setPanelOffset, usePanelOffset, type Offset } from './drag'
import { handBackAfterCheck } from '../checkFocus'
import { openPermission } from '../../settings/permissions'
import { runAction } from '../../onboarding/store'
import { CompleteBody } from '../../complete/Panel'
import { useComplete } from '../../complete/store'

export type PanelVia = 'edge' | 'pill'

/** Island modes that block the lesson until the learner acts on them: their button is the screen's one primary. */
const BLOCKING = (mode?: string): boolean => !!mode && (mode.startsWith('err-') || mode === 'onboarding-recovery')

export function LessonPanel({ layout }: { layout: Layout }): ReactNode {
  const m = usePanelModel()
  const home = panelRect(layout)
  const drag = usePanelDrag(home, layout)
  const rect = movedRect(home, drag.off)
  // What core/dock (and the engine's panel.state) hear: where the panel rests, never each frame of a drag.
  const rest = movedRect(home, drag.settled)
  const box = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  // Only the winning mode, and only while a card is open: the panel never re-renders because the island moved.
  const blockingMode = useIslandBox((b) => (b.visible && !b.pill ? b.mode : undefined))
  // Where this panel came from, fixed at mount (the exit reads AnimatePresence's `custom`, see index.tsx).
  const [via] = useState<PanelVia>(() => useDrawer.getState().via ?? 'edge')
  // Paused (a blocking card owns Esc and the primary): the keys line dims and goes inert with the body, so the card's
  // own Esc keycap is the only live Esc hint on screen.
  const paused = useLinkGate().kind === 'paused'

  // Tell core/dock where the panel is (screen points, its real height), and that it's gone when it unmounts.
  // Motion (docs/MOTION.md): the height reported is the one the body is springing TO, not the one it is passing
  // through, so a hint or a check tells the dock once instead of on every frame (each report re-rendered the whole
  // panel and moved the island).
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const body = el.querySelector<HTMLElement>('[data-part="panel-body"]')
    const inner = body?.firstElementChild as HTMLElement | null | undefined
    const report = (): void => {
      // Collapsing: the panel is still on screen while it shrinks into the pill, but the dock is already free.
      if (!useDrawer.getState().open) return
      const settled = body && inner ? el.offsetHeight - body.offsetHeight + inner.offsetHeight : el.offsetHeight
      const h = Math.round(Math.min(rest.h, settled))
      setDock({ open: true, collapsed: false, rect: { x: rest.x + layout.origin.x, y: rest.y + layout.origin.y, w: rest.w, h } })
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    if (inner) ro.observe(inner)
    return () => ro.disconnect()
  }, [rest.x, rest.y, rest.w, rest.h, layout.origin.x, layout.origin.y])
  useEffect(() => () => setDock({ open: false, rect: undefined }), [])

  // The pill's box, relative to the panel: where the panel grows from and shrinks back into. Read when the motion
  // starts (variant functions run then), so a collapse that begins while the island is still springing aims at
  // where the pill is now, and the panel doesn't re-render on every island move.
  const pill = (): { x: number; y: number; scale: number } => {
    const b = islandBoxNow()
    return {
      x: b.w ? b.x + b.w / 2 - (rect.x + rect.w / 2) : 0,
      y: b.w ? b.y - rect.y : -24,
      scale: b.w ? Math.max(0.2, Math.min(1, b.w / rect.w)) : 0.9
    }
  }
  // Off the right edge: the panel's width plus its inset, so it starts fully off screen.
  const edgeX = rect.w + Math.max(16, layout.width - (rect.x + rect.w))
  const away = (to: PanelVia): TargetAndTransition => (reduced ? { opacity: 0 } : to === 'pill' ? { opacity: 0, ...pill() } : { opacity: 0, x: edgeX, y: 0, scale: 1 })
  const variants: Variants = {
    hidden: (to: PanelVia = via) => away(to),
    // Out of the pill it grows with the quick fade (it starts small); off the edge, the big surface's slower one.
    shown: { opacity: 1, x: 0, y: 0, scale: 1, transition: { ...spring, opacity: via === 'pill' ? fade.in : fade.slow } },
    gone: (to: PanelVia = 'edge') => ({
      ...away(to),
      transition: { ...springOut, opacity: to === 'pill' ? fade.out : { ...fade.out, delay: beat } }
    })
  }

  return (
    <motion.div
      className="absolute"
      style={{ left: rect.x, top: rect.y, width: rect.w, transformOrigin: 'top center' }}
      custom={via}
      variants={variants}
      initial="hidden"
      animate="shown"
      exit="gone"
    >
      <GlassCard ref={box} hit surface="panel" width={rect.w} className="flex flex-col" style={{ maxHeight: rect.h }}>
        <aside aria-label="miyagi lesson" data-part="lesson-panel" data-view={m.view} data-via={via} className="flex min-h-0 flex-col">
          <div
            data-part="panel-drag"
            title="Drag to move. Double-click to put it back."
            style={{ cursor: drag.dragging ? 'grabbing' : 'grab', touchAction: 'none' }}
            onPointerDown={drag.onPointerDown}
            onClickCapture={drag.onClickCapture}
            onDoubleClick={drag.onDoubleClick}
          >
            <Header
              lessonTitle={m.lessonTitle}
              total={m.step.total}
              index={m.step.index}
              passed={m.passed}
              skipped={m.skipped}
              onCollapse={collapsePanel}
              nav={paused ? { canBack: false, canForward: false } : m.nav}
              onBack={() => triggerShortcut('back')}
              onNext={() => goToStep(m.nav.nextId)}
            />
          </div>
          <Divider />
          <div className="min-h-0 flex-initial overflow-y-auto overflow-x-hidden" style={{ scrollbarWidth: 'thin' }}>
            <AutoHeight>
              <Screens m={m} blocked={BLOCKING(blockingMode)} />
            </AutoHeight>
          </div>
          <motion.div
            className="shrink-0"
            inert={paused || undefined}
            aria-disabled={paused || undefined}
            initial={false}
            animate={{ opacity: paused ? 0.5 : 1 }}
            transition={fade.in}
          >
            <KeysRow onHide={collapsePanel} />
          </motion.div>
        </aside>
      </GlassCard>
      {drag.catcher}
    </motion.div>
  )
}

/**
 * The header drag. While a drag runs, a transparent full-window catcher (data-grab, core/Overlay.tsx) sits on top: the
 * pointer can outrun the panel, and over plain overlay the window would go click-through (main's grab poll and the
 * renderer's hover both follow data-hit / data-grab), dropping the moves and the release. Window coordinates: the
 * browser stage scales the overlay with CSS, so pointer deltas are divided by that scale.
 */
function usePanelDrag(
  home: { x: number; y: number; w: number; h: number },
  layout: Layout
): {
  off: Offset
  /** Where it rests (the saved spot, fitted to this display): `off` without a drag in progress. */
  settled: Offset
  dragging: boolean
  catcher: ReactNode
  onPointerDown: (e: ReactPointerEvent) => void
  onClickCapture: (e: ReactMouseEvent) => void
  onDoubleClick: (e: ReactMouseEvent) => void
} {
  const saved = usePanelOffset((s) => s.off)
  const [live, setLive] = useState<Offset | undefined>(undefined)
  const [dragging, setDragging] = useState(false)
  const guard = useRef(dragClickGuard()).current
  const area = layout.workArea
  const fit = (o: Offset): Offset => clampOffset(home, o, { x: area.x, y: area.y, w: area.width, h: area.height })
  // A saved spot from a bigger display (or an older layout) still lands on this one.
  const settled = fit(saved)
  const off = live ?? settled
  return {
    off,
    settled,
    dragging,
    catcher: dragging && typeof document !== 'undefined' ? createPortal(<div data-grab className="fixed inset-0" style={{ zIndex: 2147483647, cursor: 'grabbing' }} />, document.body) : null,
    onPointerDown: (e) => {
      // Every press starts clean, a button press too: a drag whose release never reached the header must not eat the
      // next click (the collapse chevron).
      guard.press()
      if (e.button !== 0 || ownsPress(e.target)) return
      const el = e.currentTarget as HTMLElement
      const box = el.getBoundingClientRect()
      const k = box.width && el.offsetWidth ? el.offsetWidth / box.width : 1
      const x0 = e.clientX
      const y0 = e.clientY
      const start = off
      const move = (m: PointerEvent): void => {
        const dx = (m.clientX - x0) * k
        const dy = (m.clientY - y0) * k
        if (!guard.moved && !isDrag(dx, dy)) return
        if (!guard.moved) {
          guard.move()
          setDragging(true)
        }
        setLive(fit({ dx: start.dx + dx, dy: start.dy + dy }))
      }
      const up = (u: PointerEvent): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        if (guard.moved) setPanelOffset(fit({ dx: start.dx + (u.clientX - x0) * k, dy: start.dy + (u.clientY - y0) * k }))
        setLive(undefined)
        setDragging(false)
        guard.release()
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
    },
    onClickCapture: (e) => {
      if (!guard.swallowClick()) return
      e.stopPropagation()
      e.preventDefault()
    },
    onDoubleClick: (e) => {
      if (ownsPress(e.target)) return
      setPanelOffset(HOME)
    }
  }
}

/** Its height springs to its content's (one spring for the whole body; with reduced motion it just follows). */
function AutoHeight({ children }: { children: ReactNode }): ReactNode {
  const inner = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number | 'auto'>('auto')
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const measure = (): void => setH(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <motion.div data-part="panel-body" className="relative overflow-hidden" initial={false} animate={{ height: h }} transition={sizeMove(reduced)}>
      <div ref={inner}>{children}</div>
    </motion.div>
  )
}

type Swap = { kind: 'rise' } | { kind: 'slide'; dir: 1 | -1 }

/**
 * The body's screens: one per step, and on a step, "work" (Working / Checking / Not yet / Hint) or "passed". A new
 * step slides; work <-> passed rises. The old screen is popped out of the flow while it leaves, so the two overlap
 * in place and AutoHeight springs between their heights.
 */
function Screens({ m, blocked }: { m: PanelModel; blocked: boolean }): ReactNode {
  const reduced = useReducedMotion()
  // The lesson-complete card (features/complete) shows HERE while the panel is open, in place of "Step done.", so the
  // learner sees one finished state beside their code (Michael, Nov 28; the island card is only the no-panel fallback).
  const complete = useComplete((c) => !!c.card)
  const screen = complete ? 'complete' : `${m.step.id ?? 'none'}:${m.view === 'passed' ? 'passed' : 'work'}`
  const last = useRef({ screen, step: m.step.id, index: m.step.index, swap: { kind: 'rise' } as Swap })
  if (last.current.screen !== screen) {
    const stepChanged = last.current.step !== m.step.id
    const dir: 1 | -1 = m.step.index >= last.current.index ? 1 : -1
    last.current = { screen, step: m.step.id, index: m.step.index, swap: stepChanged ? { kind: 'slide', dir } : { kind: 'rise' } }
  }
  const swap = last.current.swap
  const variants: Variants = {
    enter: (s: Swap) => (reduced ? { opacity: 0 } : s.kind === 'slide' ? { opacity: 0, x: 28 * s.dir, y: 0 } : { opacity: 0, x: 0, y: 6 }),
    // A slide's new screen fades in a beat late, so the old one has mostly gone first.
    center: { opacity: 1, x: 0, y: 0, transition: { ...spring, opacity: swap.kind === 'slide' ? { ...fade.in, delay: beat } : fade.in } },
    leave: (s: Swap) =>
      reduced || s.kind === 'rise'
        ? { opacity: 0, transition: fade.out }
        : { opacity: 0, x: -28 * s.dir, transition: { ...springOut, opacity: fade.out } }
  }
  return (
    <AnimatePresence initial={false} mode="popLayout" custom={swap}>
      <motion.div key={screen} data-screen={screen} custom={swap} variants={variants} initial="enter" animate="center" exit="leave" style={{ width: '100%' }}>
        {complete ? <CompleteBody where="panel" /> : m.view === 'passed' ? <Passed m={m} /> : <Work m={m} blocked={blocked} />}
      </motion.div>
    </AnimatePresence>
  )
}

/** Check my work / Check again: ask the engine, then hand the keyboard back to the lesson's app once (never a miyagi
 * window: the answer shows here). */
const check = (): void => {
  sendAction('check_step')
  handBackAfterCheck()
}

/** Explain / Hint / Do it for me from the Not yet box (Nov 25: the learner found no way to ask for help there). */
const NOT_YET_HELP = {
  onOption: (a: 'explain' | 'hint') => triggerShortcut(a),
  onAction: (a: 'apply_fix' | 'run_command') => sendAction(a),
  onFix: (kind: string) => {
    if (kind === 'screen_off') openPermission('screen')
    // The setup row's own install (onboarding/store.ts): VS Code's CLI adds the bundled companion, no new surface.
    if (kind === 'vscode_ext') void runAction('install-companion')
  }
}

/** Les-Passed: the green check draws in, core copy.passed (today "Step done.", see Core request 9), Up next, and Next step. */
function Passed({ m }: { m: PanelModel }): ReactNode {
  useEnter(!m.last && m.canNext ? releasePass : undefined)
  return (
    <>
      <PassedBody summary={m.summary} upNext={m.upNext} total={m.step.total} />
      <div style={{ padding: 20 }}>
        {!m.last && <PrimaryButton size="lg" block label="Next step" disabled={!m.canNext} onClick={releasePass} />}
      </div>
    </>
  )
}

/**
 * Working, Checking, Not yet and Hint: one screen; only the boxes that differ come and go.
 *
 * The link gate (features/errors/gate.ts): while miyagi can't answer, the panel says so instead of looking live.
 * paused = a blocking card owns the screen: the body dims and goes inert, so the card's action is the one primary.
 */
function Work({ m, blocked }: { m: PanelModel; blocked: boolean }): ReactNode {
  const s = m.step
  const reduced = useReducedMotion()
  const r = rise(reduced)
  const waiting = useWaitingOn()
  const gate = useLinkGate()
  const paused = gate.kind === 'paused'
  const notYet = m.view === 'notyet' ? m.notYet : undefined
  const hint = m.view === 'hint' ? m.hint : undefined
  const checking = m.view === 'checking'
  const stepId = useLesson((x) => x.stepId)
  const queued = useQueuedCheck((q) => !!q.stepId && q.stepId === stepId)
  // On an earlier step than the latest one reached (beta feedback Dec 6, MIC-158): "Continue to step N" goes back there.
  // On a done step it is the one primary; on a step left unfinished (skipped) Check stays primary and Continue is quiet.
  // goto_step is the engine's own (no cloud): only a blocking card pauses it, never a busy or offline cloud.
  const jump = m.nav.behind && !paused && !checking && !queued
  const toLatest = (): void => goToStep(m.nav.latestId)
  const continueLabel = `Continue to step ${m.nav.latestIndex + 1}`
  // Enter presses what the primary would: Continue on a done earlier step, Check when the link is up, queue it while the
  // gate waits, nothing when paused.
  useEnter(blocked || paused ? undefined : jump && m.done ? toLatest : checking || queued ? undefined : gate.kind === 'wait' ? queueCheck : check)
  const stuck = useCheckStuck()
  const caption = checking
    ? undefined
    : gate.kind !== 'ok'
      ? queued && gate.kind === 'wait'
        ? gate.queued ?? gate.caption
        : gate.caption
      : stuck
        ? 'No answer from miyagi yet. Press Check again.'
        : undefined
  return (
    <motion.div
      data-gate={gate.kind}
      inert={paused || undefined}
      aria-disabled={paused || undefined}
      initial={false}
      animate={{ opacity: paused ? 0.5 : 1 }}
      transition={fade.in}
    >
      <StepIntro title={s.title} instructions={s.instructions} done={m.done} />
      <AnimatePresence initial={false}>
        {notYet && (
          <motion.div key="notyet" initial={r.initial} animate={r.animate} exit={r.exit} transition={r.transition}>
            <motion.div key={notYet.key ?? 'notyet'} initial={notYet.again ? { opacity: 0.4 } : false} animate={{ opacity: 1 }} transition={fade.in}>
              <NotYetBox
                lines={notYet.lines}
                issue={notYet.issue}
                again={notYet.again}
                actions={notYet.actions}
                help={{ ...NOT_YET_HELP, busy: waiting, disabled: gate.kind !== 'ok' }}
              />
            </motion.div>
          </motion.div>
        )}
        {hint && (
          <motion.div key="hint" initial={r.initial} animate={r.animate} exit={r.exit} transition={r.transition}>
            <HintBox lines={hint.lines} n={hint.n} of={hint.of} onClose={closeHint} onMore={() => triggerShortcut('hint')} moreBusy={waiting === 'hint'} />
          </motion.div>
        )}
      </AnimatePresence>
      {notYet?.missing ? (
        <MissingBlock key={`missing:${s.id}`} lines={notYet.missing} caption={notYet.fixCaption} />
      ) : (
        <CodeBlock key={`code:${s.id}`} code={s.code} where={s.where} kind={s.kind} then={s.then} lineNotes={s.lineNotes} waiting />
      )}
      <div className="flex flex-col gap-[8px]" style={{ padding: '20px 20px 16px' }}>
        {jump && m.done ? (
          <ContinueButton label={continueLabel} quiet={blocked} onClick={toLatest} />
        ) : (
          <GatedCheck gate={gate} checking={checking} queued={queued} quiet={blocked} label={m.view === 'notyet' ? 'Check again' : 'Check my work'} />
        )}
        {jump && !m.done && <ContinueButton label={continueLabel} quiet onClick={toLatest} />}
        {/* A fixed slot under the primary: the Checking caption, or the gate's reason while miyagi can't answer, fades
            in here, so nothing below it moves. */}
        <div className="relative h-[16px]">
          <AnimatePresence initial={false}>
            {checking ? (
              <motion.div key="checking" className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: fade.out }} transition={fade.in}>
                <CheckingCaption text={m.checkingCaption} />
              </motion.div>
            ) : (
              caption && (
                <motion.span
                  key={caption}
                  role="status"
                  data-gate-caption
                  className="absolute inset-0 block truncate text-center"
                  style={{ fontSize: type2.xs, lineHeight: '16px', color: color.label }}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: fade.out }}
                  transition={fade.in}
                >
                  {caption}
                </motion.span>
              )
            )}
          </AnimatePresence>
        </div>
      </div>
      <Divider />
      <Help pressed={m.view === 'hint' ? 'hint' : undefined} watchStart={s.video?.start} waiting={waiting} gate={gate} />
      {/* Any link: a page lesson's source (the page, or this step's part of it) where a video lesson has Watch. */}
      <PageSource />
    </motion.div>
  )
}

/**
 * The step's one primary, driven by the link gate: live when ok (busy while checking); "Check when miyagi is back"
 * while waiting (pressed, it queues and turns into a quiet "Queued" with the spinner); disabled while a blocking card
 * is up. Every branch is the same button in the same slot, so a check (or the gate changing) keeps its DOM node and
 * keyboard focus. `quiet`: a blocking island card is up, so the panel's primary steps down to the quiet style.
 */
function GatedCheck({ gate, label, checking, queued, quiet }: { gate: Gate; label: string; checking: boolean; queued: boolean; quiet: boolean }): ReactNode {
  const Button = quiet ? QuietButton : PrimaryButton
  if (checking || gate.kind === 'ok') return <Button size="lg" block busy={checking} label={checking ? 'Checking' : label} onClick={checking ? () => undefined : check} />
  if (gate.kind === 'wait') return <Button size="lg" block busy={queued} disabled={queued} label={queued ? 'Queued' : gate.label ?? label} onClick={queueCheck} />
  return <Button size="lg" block disabled label={label} onClick={() => undefined} />
}

/** "Continue to step N": back to the latest step reached. White when it is the surface's one primary, else quiet. */
function ContinueButton({ label, quiet, onClick }: { label: string; quiet?: boolean; onClick: () => void }): ReactNode {
  const Button = quiet ? QuietButton : PrimaryButton
  return (
    <div data-part="panel-continue" className="contents">
      <Button size="lg" block label={label} onClick={onClick} />
    </div>
  )
}

/** After a screen swap, Enter waits this long: a quick double Enter on Next step must not also press Check. */
const ENTER_SETTLE_MS = 300

/**
 * Enter presses the panel's primary (power users; persona QA). Not while typing in a field, not on a focused button
 * or link (Enter already presses that), not with a modifier, not while the launcher is open. Not on a screen that is
 * leaving (popLayout keeps the old one mounted while it fades), and not in the first moments of a new one.
 */
function useEnter(run: (() => void) | undefined): void {
  const present = useIsPresent()
  const ref = useRef(run)
  ref.current = present ? run : undefined
  useEffect(() => {
    const ready = Date.now() + ENTER_SETTLE_MS
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, select, button, a, [contenteditable=""], [contenteditable="true"]') || t.isContentEditable)) return
      if (useSearch.getState().open || !ref.current) return
      if (Date.now() < ready) return e.preventDefault()
      e.preventDefault()
      ref.current()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

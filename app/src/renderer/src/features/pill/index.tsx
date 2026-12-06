/**
 * Feature: pill. The island's pill-sized states (34px tall, width hugs content), to mockup 01 + the
 * Miyagi brand (app/brand/BRAND.md): always black, the bonsai in color on the left (green pads, as everywhere in
 * the app), the status on the right.
 *   idle      no lesson yet: "[bonsai] ask miyagi ⌥Space ●" (lowercase, Michael) (click opens the launcher);
 *             with no engine, once a connect attempt has failed: "[bonsai] Can't reach miyagi · [Retry]" (click tries now,
 *             review A16), or what the app's own engine is doing (setting up, starting, missing, failed);
 *             while the engine offers a saved lesson back: "[bonsai] Continue · <lesson>  2/7 ●" (click resumes it, review A7)
 *   building  between Build lesson and the first step: "Planning your lesson…" + spinner from the moment the build is
 *             sent until the engine's first lesson.building (review A20: it was blank), then its message + spinner + progress line
 *             (the stage's words always in full, at most STAGE_MAX characters, never cut mid-word: desktop test 3, item 9);
 *             once the lesson is set (lesson.ready, before the first step.started) it's static: "Lesson ready ●", no spinner, no line
 *   compact   during a lesson (v2 Les-Working): "[bonsai] Normalize the pixels  2 of 6 ●" (count = this step of the
 *             lesson's steps, dot = status; the step's title from lesson.steps, the same title the drawer has: review A20);
 *             v2 phase lines (A2): "[spinner] Checking your work 2 of 6", "[ring] Not yet 2 of 6", "[✓] Step 2 passed 2 of 6";
 *             "Next part is still building" after a pass while a long video's next part builds
 *   mini      v2 Les-Mini (priority 9): the lesson panel collapsed to the pill, 380 wide, with step bars; click opens it
 *   saved     after End (lesson.ended "stopped"): "[bonsai] Lesson saved · [Undo]" for ~8 s, then idle (review A3)
 *   notice    one line for ~5 s over any of them (engine errors, a failed build, notify()), then back
 * While the engine is thinking, the bonsai becomes the small spinner (LeadMark). Offline mid-lesson: hollow dot.
 * Quiet start (round 5, features/errors startup.ts): while the app's own engine is in its first start, or first-run
 * setup is not finished, the idle pill never says "Can't reach miyagi": it reads "miyagi is getting ready" with the
 * soft progress line along its foot, and only after a real failure or 45 s "miyagi couldn't start · Retry".
 * Calm: nothing animates unless the state really changed (no timer ticks, no repeats of the same line).
 *
 * Measured from mockup 01 (1×): art 15 from the left edge, 11 before the text (= pad 13 + 16px mark box + gap 8) ·
 * 14 right · text → count 15 · count → dot 9 ·
 * 13px medium · "Step 4 ·" in the muted label color, title in the text color.
 * The step-pass moment (check → flash → crossfade) is driven by ./store.ts.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { bridge } from '../../bridge'
import { useKey } from '../../core/keys'
import { useDock } from '../../core/dock'
import { notify, useCurrentStep, useLesson, useStepPhase, useThinking } from '../../core/lesson'
import { restViewFor } from '../../core/islandRest'
import type { NotchView } from '../../core/notchGeometry'
import { defineFeature } from '../../core/registry'
import { color, copy, dock, fill } from '../../core/theme'
import { beat, enter, fade, pressMotion, press, spring, textSwap } from '../../core/ui/motion'
import { Kbd, Spinner, StepDots } from '../../core/ui/atoms'
import { MiyagiMark } from '../../core/ui/Mark'
import { Buddy } from '../buddy/store'
import { useChecking } from '../drawer/v2/view'
import { openBuildCard } from '../building/store'
import { BootLine, useLinePhase } from '../errors/boot'
import { retryBoot, useBoot, useBootClock, useBootInput, useSetupPending } from '../errors/startup'
import { openPanel } from './panel'
import { BuildLine, FitSwap, LeadMark, PhaseLead, StatusMark, StepCount, SwapText, type Mark, type Phase } from './parts'
import { LESSON_SAVED, resumeSaved, retryEngine, undoEnd, UNREACHABLE, useHeldPass, usePill, type SavedOffer } from './store'

/**
 * Offline, but the app is bringing its own engine up (main/localEngine.ts, built Mac app): say what's happening.
 * "Download miyagi again" says where a copy without its engine gets one (miyagi.study); "miyagi couldn't start" opens
 * the engine's log. The same words as the home rail and setup (features/errors/startup.ts).
 */
function offlineLabel(state?: string): { text: string; busy: boolean } | undefined {
  if (state === 'installing') return { text: 'Setting up miyagi', busy: true }
  if (state === 'starting' || state === 'checking') return { text: 'Starting miyagi', busy: true }
  if (state === 'missing') return { text: `Download ${copy.name} again`, busy: false }
  if (state === 'failed') return { text: `${copy.name} couldn't start`, busy: false }
  return undefined // nothing more to say than "Can't reach miyagi · Retry" (Unreachable)
}

/**
 * No engine answers and a connect attempt has failed (Michael's review A16): "Can't reach miyagi · Retry". The whole
 * pill is the Retry (a 34px target); the chip is drawn like the saved line's Undo (neutral chrome, concentric with the
 * pill's right end). Pressed, the bonsai spins until that attempt ends; main also keeps retrying by itself.
 */
function Unreachable({ text = UNREACHABLE, onRetry = retryEngine, busy }: { text?: string; onRetry?: () => void; busy?: boolean } = {}): ReactNode {
  const pillRetrying = usePill((s) => s.retrying)
  const retrying = busy ?? pillRetrying
  const [hot, setHot] = useState(false)
  return (
    <button
      type="button"
      className="flex h-[34px] cursor-pointer items-center whitespace-nowrap pl-[13px] pr-[6px] text-[13px] font-medium"
      style={{ color: color.label }}
      onClick={onRetry}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      aria-label={`${text}. Retry`}
      aria-busy={retrying || undefined}
      data-offline
    >
      <LeadMark busy={retrying} />
      <SwapText id={`unreachable-${text}`}>{text}</SwapText>
      <span>&nbsp;·&nbsp;</span>
      <motion.span
        className="ml-[4px] inline-flex h-[22px] items-center rounded-full px-[10px] text-[12px] font-medium"
        style={{ color: color.text }}
        initial={false}
        animate={{ backgroundColor: hot ? fill.chipHover : fill.button }}
        whileTap={{ scale: press.scale }}
        transition={{ ...fade.tint, scale: spring }}
      >
        Retry
      </motion.span>
    </button>
  )
}

/**
 * Cut a label at a word boundary with "…" past `max` characters, never mid-word (desktop test 3, item 9). One very long
 * word stays whole (a CSS max width is the last resort).
 */
function clipWords(text: string, max: number): string {
  if (text.length <= max) return text
  const at = text.lastIndexOf(' ', max)
  return at > 0 ? `${text.slice(0, at).replace(/[\s,:·–—-]+$/, '')}…` : text
}

/** Longest lesson title the Continue pill shows (about 180px at 13px), so the pill stays near the notice line's width. */
const OFFER_MAX = 28

/** The idle pill's words for a saved lesson the engine offers back (review A7). */
function continueLabel(o: SavedOffer): { id: string; title?: string; count?: { n: number; total: number }; full?: string; aria: string } {
  const title = o.title ? clipWords(o.title, OFFER_MAX) : undefined
  const count = o.n !== undefined && o.total !== undefined ? { n: o.n, total: o.total } : undefined
  return {
    id: `continue-${o.title ?? ''}-${o.n ?? ''}-${o.total ?? ''}`,
    title,
    count,
    full: o.title && title !== o.title ? `Continue ${o.title}` : undefined,
    aria: `Continue ${o.title ?? 'the lesson'}${count ? `, step ${count.n} of ${count.total}` : ''}`
  }
}

function Idle(): ReactNode {
  const launcherKey = useKey('launcher') ?? '' // live: the learner's own key when they rebound it
  const offline = usePill((s) => s.offline)
  const resuming = usePill((s) => s.resuming)
  const offer = usePill((s) => s.offer)
  const local = useLesson((s) => s.localEngine)
  const off = offlineLabel(local?.state)
  // Quiet start: the first start of the app's own engine, or setup not finished (features/errors startup.ts).
  const boot = useBoot()
  const bootIn = useBootInput()
  const setupPending = useSetupPending()
  const retryHold = useBootClock((s) => s.retryHold)
  const firstOrSetup = !bootIn.everOpen || setupPending
  // The engine offers a saved lesson back and its card is closed (review A7): the pill is the way back into it.
  const cont = !offline && offer ? continueLabel(offer) : undefined
  // "miyagi is getting ready": same button as "ask miyagi", so the words crossfade and the keycap rises in when it's up.
  const ready = !bootIn.connected && firstOrSetup && (boot.phase === 'starting' || boot.phase === 'reconnecting')
  const line = useLinePhase(ready, bootIn.connected)
  // The same words as the home rail (startup.ts sets a line for starting and reconnecting), so they never disagree.
  const readyText = boot.line || `${copy.name} is getting ready`
  if (!bootIn.connected && firstOrSetup && boot.phase === 'failed' && local?.state !== 'missing')
    return <Unreachable text={boot.line} onRetry={retryBoot} busy={retryHold} />
  if (offline && !off && !ready) return <Unreachable />
  const click = (): void => {
    if (ready) return bridge.emit('launcher:toggle')
    if (cont) return resumeSaved()
    if (offline && local?.state === 'missing') {
      notify(`Download ${copy.name} again from miyagi.study.`) // main's MISSING_LINE is too long for the pill
      return
    }
    if (offline && local?.state === 'failed') {
      void bridge.invoke('engine-local:logs').catch(() => undefined)
      return
    }
    bridge.emit('launcher:toggle')
  }
  return (
    <button
      className="group relative flex h-[34px] cursor-pointer items-center whitespace-nowrap pl-[13px] pr-[14px] text-[13px] font-medium"
      style={{ color: offline || ready ? color.label : color.text }}
      onClick={click}
      title={ready ? undefined : offline ? local?.line : cont?.full}
      aria-label={ready ? readyText : offline && off ? `${off.text}: miyagi is not connected` : cont ? cont.aria : 'ask miyagi: open the launcher'}
      data-offer={cont ? cont.id : undefined}
      data-getting-ready={ready || undefined}
    >
      <LeadMark busy={resuming} />
      <SwapText
        id={ready ? `boot-${boot.phase}` : offline ? `offline-${local?.state ?? ''}` : cont ? cont.id : 'ask'}
        className="flex opacity-90 transition-opacity duration-150 group-hover:opacity-100"
      >
        {ready ? (
          readyText
        ) : offline && off ? (
          off.text
        ) : cont ? (
          cont.title ? (
            // Like compact's "Step 4 · <title>": the lead-in muted, the lesson in the text color.
            <>
              <span style={{ color: color.label }}>Continue ·&nbsp;</span>
              <span className="max-w-[220px] truncate">{cont.title}</span>
            </>
          ) : (
            'Continue the lesson'
          )
        ) : (
          copy.ask
        )}
      </SwapText>
      {!ready && offline && off?.busy && <span className="ml-[10px] inline-flex"><Spinner size={13} c={color.label} /></span>}
      {/* Fully round (radius 10 inside the pill's 17). Hidden offline: nothing to ask. Hidden on Continue: a click resumes.
          It rises in when miyagi is up (getting ready, then ask miyagi). */}
      {!offline && !cont && !ready && (
        <motion.span className="ml-[10px] inline-flex" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: enter(beat) }}>
          <Kbd className="!h-[20px] !rounded-full !px-[8px]">{launcherKey}</Kbd>
        </motion.span>
      )}
      {/* The status dot on the right, like every pill state (BRAND.md): gray watching, hollow gray offline (audit A21).
          Spaced like compact: 15 after text, 9 after the key chip, spinner or step count. */}
      {cont ? (
        <span className="ml-[15px] flex items-center gap-[9px]">
          {cont.count && <StepCount n={cont.count.n} total={cont.count.total} />}
          <StatusMark mark="watching" />
        </span>
      ) : (
        <span className={`flex items-center ${ready || (offline && !off?.busy) ? 'ml-[15px]' : 'ml-[9px]'}`}>
          <StatusMark mark={offline && !ready ? 'offline' : 'watching'} />
        </span>
      )}
      {/* The soft progress line along the pill's foot while it gets ready (the home rail's line): runs out when it's up. */}
      <AnimatePresence>{line !== 'off' && <BootLine key="boot-line" done={line === 'done'} inset={17} right={17} bottom={4} />}</AnimatePresence>
    </button>
  )
}

/**
 * The stage part of a lesson.building message: drops a trailing timer ("· 0:15", "(0:15)", "· 15s")
 * and the "Gemini is " lead-in, so "Gemini is watching the video · 0:15" → "Watching the video".
 */
function buildingStage(message?: string): string {
  if (!message) return ''
  const s = message
    .replace(/\s*(?:[·•|–—-]\s*)?\(?\d{1,2}:\d{2}(?::\d{2})?\)?\s*$/, '')
    .replace(/\s*(?:[·•|–—-]\s*)?\(?\d+(?:\.\d+)?\s*s\)?\s*$/, '')
    .replace(/^\s*gemini\s+is\s+/i, '')
    .replace(/[\s·•|–—-]+$/, '')
    .trim()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}

/** Longest stage label the building pill shows (about 220px at 13px), so it stays close to the 300px landing width. */
const STAGE_MAX = 34

/**
 * The pill's words for a build stage (desktop test 3, item 9): the stage's first clause ("First steps ready; the rest
 * builds while you work" → "First steps ready"), and past STAGE_MAX characters it ends at a word boundary with "…",
 * never mid-word. The pill keeps the full stage as its title and accessible label.
 */
function stageLabel(stage: string): string {
  const clause = stage.split(/\s*;\s*|\.\s+|\s[–—]\s/)[0].trim() || stage
  return clipWords(clause, STAGE_MAX)
}

/** The building pill once lesson.ready has landed and the first step hasn't started: nothing is working any more. */
const READY = 'Lesson ready'
/** From the moment a build is sent until the engine's first lesson.building (Michael's review A20). */
export const PLANNING = 'Planning your lesson…'

function Building(): ReactNode {
  const { message, progress, lesson, building } = useLesson(
    useShallow((s) => ({ message: s.buildingMessage, progress: s.buildingProgress, lesson: !!s.lesson, building: s.building }))
  )
  const kept = usePill((s) => s.buildMessage)
  const planned = usePill((s) => s.planning)
  const shown = useRef<string>(undefined)
  // Planning: the pill's own flag (the launcher just landed on it with a build), or, freshly drawn with no build running
  // yet, the launcher's collapse onto the pill (it draws this content before the engine has said anything).
  const planning = planned || (!building && !shown.current)
  const ready = lesson && building && !planning
  // Calm: show only the stage. The text (and so the crossfade) changes on a real stage change, never on the timer
  // tick; the progress line carries the motion. Leaving (a failed or dropped build) it keeps its last words.
  const stage =
    !building && !planning && shown.current ? shown.current : planning ? PLANNING : ready ? READY : buildingStage(message ?? kept) || PLANNING
  shown.current = stage
  const text = stageLabel(stage)
  // A click opens the build card, where Stop building is (a tester, Nov 25: "midway I want to just remove the plan ...
  // click on it ... it still doesn't do that"). Once the lesson is ready there is nothing left to stop: no click.
  return (
    <button
      type="button"
      aria-label={ready ? stage : `${stage}. Open to stop or keep working`}
      title={text !== stage ? stage : ready ? undefined : 'Stop or keep building'}
      className={`relative flex h-[34px] items-center whitespace-nowrap pl-[13px] pr-[14px] text-[13px] font-medium${ready ? '' : ' cursor-pointer'}`}
      style={{ color: color.text }}
      data-planning={planning || undefined}
      data-build-pill
      disabled={ready}
      // Never takes focus from the app the learner types in (as the launcher's EndLink): the click alone opens the card.
      onMouseDown={(e) => e.preventDefault()}
      onClick={ready ? undefined : openBuildCard}
    >
      <span role="status" className="sr-only">
        {stage}
      </span>
      <MiyagiMark size={16} depth className="mr-[8px]" />
      {/* Never cut mid-word (item 9): the slot is always as wide as the stage's words; the island springs around it. */}
      <FitSwap id={text}>{text}</FitSwap>
      {/* Building: the spinner where the count will be. Set (Michael's audit A5): static, the gray dot only, no spinner, no line. */}
      <span className="ml-[15px] flex items-center">{ready ? <StatusMark mark="watching" /> : <Spinner size={16} />}</span>
      <AnimatePresence>{!ready && !planning && progress !== undefined && <BuildLine progress={progress} />}</AnimatePresence>
    </button>
  )
}

/**
 * What a lesson pill line shows. `phase` set = a v2 phase line (Les-Checking / Les-NotYet / Les-Passed): its glyph leads
 * instead of the bonsai and there's no status dot; otherwise the step's title with the dot on the right (Les-Working).
 */
type Shown = { key: string; index: number; title: string; mark: Mark; phase?: Phase }

const NEXT_PART = 'Next part is still building'
/** The pill beside the open lesson panel, Les-Working: only the status. */
const WATCHING = 'Watching'
/** Les-Checking's line while a check the learner asked for is in flight. */
export const CHECKING = 'Checking your work'
/** Les-NotYet: no hue, the white ring and these words. */
export const NOT_YET = 'Not yet'
/** Les-Passed: "Step 2 passed" (the green check leads). */
export const passedLine = (n: number): string => `Step ${n} passed`

/** What the pill shows: the engine's step, except during/after a pass, where the pill runs ahead. */
function useShown(): Shown & { total: number } {
  const l = useLesson(
    useShallow((s) => ({
      stepId: s.stepId,
      title: s.stepTitle,
      steps: s.steps,
      // v2: the outline's count when the engine sends it, so "2 of 6" never jumps while later steps are still written.
      outline: s.lesson?.outline?.count ?? 0,
      complete: s.complete,
      // A long video still building: after its last known step there is a next part coming, not the end.
      morePending: s.pendingNext || !s.complete
    }))
  )
  const phase = useStepPhase()
  // The lesson panel's own "checking" rule (a fresh Check press, or the stage's &panel=checking): when the panel says
  // Checking, the pill must too, not "Watching" with a spinner (lane QA).
  const panelChecking = useChecking()
  const held = useHeldPass()
  const { celebrating, advanced, offline } = usePill(
    useShallow((s) => ({ celebrating: s.celebrating, advanced: s.advanced, offline: s.offline }))
  )
  const total = Math.max(1, l.steps.length, l.outline)
  const at = (id?: string): number => l.steps.findIndex((x) => x.id === id)
  const titleOf = (i: number, fallback = ''): string => l.steps[i]?.title ?? fallback

  // 1) The check is drawing: hold the passed step on screen (even if step.started already moved on).
  if (celebrating) {
    const i = Math.max(0, at(celebrating))
    return { key: `${celebrating}:passed`, index: i, title: passedLine(i + 1), mark: 'watching', phase: 'passed', total }
  }
  // 1b) With the lesson panel in play: the panel still shows Les-Passed for the held step (until Next step), so the pill
  //     says the same, even though the engine already started the next one. (Held on the step on screen: case 3.)
  if (held && held !== l.stepId && at(held) >= 0) {
    const i = at(held)
    return { key: `${held}:passed`, index: i, title: passedLine(i + 1), mark: offline ? 'offline' : 'watching', phase: 'passed', total }
  }
  // 2) After a pass, before the engine's step.started: the next step, the next part still building, or the end.
  //    (Only without the lesson panel: with it, the pill holds the passed line, cases 1b and 3.)
  if (advanced && advanced.from === l.stepId) {
    // lesson.updated may have appended the next step since the pass: look it up now, not at pass time.
    const to = advanced.to ?? l.steps[at(advanced.from) + 1]?.id
    if (!to || at(to) < 0) {
      const i = at(advanced.from)
      if (l.morePending) return { key: 'pending', index: i + 1, title: NEXT_PART, mark: offline ? 'offline' : 'pending', total }
      return { key: 'complete', index: total - 1, title: 'Lesson complete', mark: 'done', total }
    }
    const j = at(to)
    return { key: to, index: j, title: titleOf(j), mark: offline ? 'offline' : 'watching', total }
  }
  // 3) Normal: the engine's current step, titled from lesson.steps like the drawer and cases 1-2 (review A20: the pill
  // named steps differently from the drawer); step.started's title only for a step the list doesn't have.
  const found = at(l.stepId)
  const i = Math.max(0, found)
  const id = l.stepId ?? ''
  const mark: Mark = offline ? 'offline' : 'watching'
  if (phase === 'passed') {
    const lastKnown = found === l.steps.length - 1
    if (lastKnown && l.morePending) return { key: 'pending', index: i + 1, title: NEXT_PART, mark: offline ? 'offline' : 'pending', total }
    if (lastKnown && i === total - 1 && l.complete) return { key: 'complete', index: total - 1, title: 'Lesson complete', mark: 'done', total }
    return { key: `${id}:passed`, index: i, title: passedLine(i + 1), mark, phase: 'passed', total }
  }
  if (phase === 'checking' || panelChecking) return { key: `${id}:checking`, index: i, title: CHECKING, mark, phase: 'checking', total }
  if (phase === 'notyet') return { key: `${id}:notyet`, index: i, title: NOT_YET, mark, phase: 'notyet', total }
  return { key: id, index: i, title: found >= 0 ? titleOf(i, l.title) : l.title, mark, total }
}

/** The right end of a lesson line: "2 of 6" and the status dot (no dot on a phase line), or the spinner of a part still building. */
function LineEnd({ s, gap = 15 }: { s: Shown & { total: number }; gap?: number }): ReactNode {
  if (s.mark === 'pending')
    // Same shape as the building pill: a part is building, so the spinner sits where the count was.
    return (
      <span className="flex shrink-0 items-center" style={{ marginLeft: gap }}>
        <Spinner size={16} />
      </span>
    )
  return (
    <span className="flex shrink-0 items-center gap-[9px]" style={{ marginLeft: gap }}>
      <StepCount n={Math.min(s.total, s.index + 1)} total={s.total} />
      {!s.phase && <StatusMark mark={s.mark} />}
    </span>
  )
}

/**
 * The step pill (Les-Working and the pill lines of Les-Checking / NotYet / Passed): "[bonsai] Normalize the pixels
 * 2 of 6 ●", "[spinner] Checking your work 2 of 6", "[ring] Not yet 2 of 6", "[✓] Step 2 passed 2 of 6". No "Step N ·"
 * lead-in: the count on the right says which step (Michael, test 10).
 */
function Compact(): ReactNode {
  const s = useShown()
  // The lesson panel is open and already shows the step's title and "Step N of M" (persona QA: the pill repeated it).
  // The pill keeps only the status: "Watching" and the dot, or the phase line without the count.
  const docked = useDock((d) => d.open)
  const textLesson = useLesson((l) => l.lesson?.mode === 'lesson')
  const panelOpen = docked && textLesson
  const label = s.phase ? `${s.title}, step ${Math.min(s.total, s.index + 1)} of ${s.total}` : `miyagi is watching step ${Math.min(s.total, s.index + 1)} of ${s.total}`
  if (panelOpen && s.mark !== 'done' && s.mark !== 'pending')
    return (
      <div
        role="status"
        aria-label={label}
        className="flex h-[34px] items-center whitespace-nowrap pl-[13px] pr-[14px] text-[13px] font-medium"
        style={{ color: s.phase ? color.text : color.label }}
        data-step={s.key}
        data-line={s.phase ?? 'working'}
        data-panel-open
      >
        {s.phase ? <PhaseLead phase={s.phase} /> : <LeadMark />}
        <SwapText id={s.phase ? s.key : 'watching'} className="flex">
          <span>{s.phase ? s.title : WATCHING}</span>
        </SwapText>
        {!s.phase && (
          <span className="ml-[12px] flex items-center">
            <StatusMark mark={s.mark} />
          </span>
        )}
      </div>
    )
  return (
    <div
      role="status"
      aria-label={label}
      className="flex h-[34px] items-center whitespace-nowrap pl-[13px] pr-[14px] text-[13px] font-medium"
      style={{ color: color.text }}
      data-step={s.key}
      data-line={s.phase ?? 'working'}
    >
      {s.phase ? <PhaseLead phase={s.phase} /> : <LeadMark />}
      <SwapText id={s.key} className="flex">
        {s.mark === 'done' || s.mark === 'pending' ? <span>{s.title}</span> : <span className="max-w-[360px] truncate">{s.title}</span>}
      </SwapText>
      <LineEnd s={s} />
    </div>
  )
}

/**
 * Les-Mini: the lesson panel collapsed to the pill (core/dock `collapsed`, A1 sets it). dock.miniW wide (380), 34 tall
 * until wave 2: the bonsai (or the phase glyph), the step's title, one bar per step (StepDots 'bars': passed green, this
 * step white, the rest faint; past 10 steps one proportional track), "2 of 6" and the status dot. The whole pill is
 * the button that opens the panel again: a hover tint, a chevron that brightens, and on the very first collapse the title
 * reads "Click to reopen" for a moment.
 */
function Mini(): ReactNode {
  const s = useShown()
  const cur = useCurrentStep()
  const coach = useCoach()
  const [hot, setHot] = useState(false)
  const reduced = useReducedMotion()
  const n = Math.min(s.total, s.index + 1)
  const label = s.phase ? `${s.title}, step ${n} of ${s.total}. Click to open.` : `miyagi is watching step ${n} of ${s.total}, ${s.title}. Click to open.`
  // The first collapse ever says how to get back, in the title's place, for a moment (persona QA: Mini gave no hint).
  const line = coach ? { key: 'coach', text: REOPEN } : { key: s.key, text: s.title }
  return (
    <motion.button
      type="button"
      data-mini
      data-line={s.phase ?? 'working'}
      data-step={s.key}
      data-coach={coach || undefined}
      className="flex h-[34px] cursor-pointer items-center whitespace-nowrap rounded-full pl-[13px] pr-[10px] text-left text-[13px] font-medium"
      style={{ width: dock.miniW, color: color.text }}
      animate={{ backgroundColor: hot ? fill.chipHover : fill.clear }}
      whileTap={pressMotion().whileTap}
      transition={{ ...spring, backgroundColor: fade.tint }}
      onHoverStart={() => setHot(true)}
      onHoverEnd={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={() => setHot(false)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={openPanel}
      aria-label={label}
      title={OPEN_LESSON}
    >
      {s.phase ? <PhaseLead phase={s.phase} /> : <LeadMark />}
      <span className="relative min-w-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={line.key}
            className="block truncate leading-[18px]"
            style={{ color: coach ? color.label : undefined }}
            {...textSwap}
          >
            {line.text}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className="ml-[8px] flex shrink-0 items-center" aria-hidden>
        <StepDots variant="bars" total={s.total} current={s.index} passed={cur.passed} skipped={cur.skipped} cap={MINI_BARS_CAP} width={MINI_TRACK_W} />
      </span>
      <LineEnd s={s} gap={8} />
      {/* The way back: a chevron that points down into where the panel opens, brighter on hover. */}
      <motion.span
        className="ml-[6px] flex shrink-0 items-center"
        aria-hidden
        initial={false}
        animate={{ opacity: hot || coach ? 1 : 0.45, y: hot && !reduced ? 1 : 0 }}
        transition={{ ...spring, opacity: fade.tint }}
        style={{ color: color.text }}
      >
        <ChevronDown size={14} strokeWidth={2} />
      </motion.span>
    </motion.button>
  )
}

const OPEN_LESSON = 'Open the lesson panel'
const REOPEN = 'Click to reopen'
const COACH_KEY = 'miyagi.mini.coached'
const COACH_MS = 2600

/** True for COACH_MS the first time the Mini pill ever shows (remembered; a fresh profile sees it once). */
function useCoach(): boolean {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(COACH_KEY) !== '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    if (!on) return
    try {
      localStorage.setItem(COACH_KEY, '1')
    } catch {
      // storage unavailable: the coach line may show again next time, which is harmless
    }
    const id = setTimeout(() => setOn(false), COACH_MS)
    return () => clearTimeout(id)
  }, [on])
  return on
}

/** Les-Mini: one bar per step up to 10, then one proportional track this wide. */
const MINI_BARS_CAP = 10
const MINI_TRACK_W = 96

/** The notice line: the bonsai and one line of text. White for errors too: nothing red, no extra icon. */
function NoticeLine(): ReactNode {
  const notice = usePill((s) => s.notice)
  // While the mode fades out the notice is already gone: keep the last line so the width doesn't collapse.
  const last = useRef(notice)
  if (notice) last.current = notice
  const n = last.current
  return (
    <div
      role={n?.tone === 'error' ? 'alert' : 'status'}
      className="flex h-[34px] items-center whitespace-nowrap pl-[13px] pr-[16px] text-[13px] font-medium"
      style={{ color: color.text }}
      data-notice={n?.tone}
    >
      <MiyagiMark size={16} depth className="mr-[8px]" />
      <SwapText id={n?.text ?? ''}>
        <span className="block max-w-[380px] truncate">{n?.text}</span>
      </SwapText>
    </div>
  )
}

/**
 * After End kept the save (review A3): where it went, and a way back for UNDO_MS. Undo is a small neutral chip (chrome,
 * not an option: no pastel; not the surface's primary: no white fill), concentric with the pill's right end.
 */
function SavedLine(): ReactNode {
  return (
    <div role="status" className="flex h-[34px] items-center whitespace-nowrap pl-[13px] pr-[6px] text-[13px] font-medium" style={{ color: color.text }} data-saved>
      <MiyagiMark size={16} depth className="mr-[8px]" />
      <span>{LESSON_SAVED}</span>
      <span style={{ color: color.label }}>&nbsp;·&nbsp;</span>
      <motion.button
        type="button"
        data-hit
        className="ml-[4px] h-[22px] cursor-pointer rounded-full px-[10px] text-[12px] font-medium"
        style={{ backgroundColor: fill.button, color: color.text }}
        whileHover={{ backgroundColor: fill.chipHover }}
        whileTap={{ scale: press.scale }}
        transition={{ ...spring, backgroundColor: fade.tint }}
        onClick={undoEnd}
        aria-label="Undo: continue the lesson"
      >
        Undo
      </motion.button>
    </div>
  )
}

/**
 * In the notch (core/Island.tsx, layout.notch.place 'notch'): while the engine is connected or a lesson is loaded the
 * island keeps one quiet ear each side of the notch (bonsai left, status dot right), so it is plainly there; with
 * nothing going on it is just the notch. Anything with words (offline, getting ready, a saved lesson to continue,
 * notices, the mini line) drops its usual line under the notch, and a hover peek does the same.
 */
function useIdleView(): NotchView {
  const offline = usePill((s) => s.offline)
  const offer = usePill((s) => s.offer)
  const boot = useBoot()
  const bootIn = useBootInput()
  const setupPending = useSetupPending()
  const thinking = useThinking()
  const connected = useLesson((s) => s.connected)
  const lessonLoaded = useLesson((s) => !!s.lesson)
  const local = useLesson((s) => s.localEngine?.state)
  const firstOrSetup = !bootIn.everOpen || setupPending
  // Exactly Idle's own conditions (above): drop a line only when it says something other than "ask miyagi". Before,
  // 'failed' and an offer Idle didn't show dropped a plain "ask miyagi" pill under the notch, which looked like the
  // old pill below the menu bar, so choosing "In the notch" seemed to do nothing (Michael, Nov 21).
  const gettingReady = !bootIn.connected && firstOrSetup && (boot.phase === 'starting' || boot.phase === 'reconnecting')
  // A start that failed is Idle's "miyagi couldn't start · Retry": it must drop too, or the notch shows a calm ear and a
  // watching dot while nothing runs, and Retry is only reachable below the menu bar (MIC-83).
  const couldntStart = !bootIn.connected && firstOrSetup && boot.phase === 'failed' && local !== 'missing'
  return restViewFor({ wantsDrop: offline || gettingReady || couldntStart || (offer && !offline), connected, lessonLoaded, thinking })
}

/** The right ear at rest: the spinner while the engine is thinking, else the quiet status dot (watching). */
function IdleEar(): ReactNode {
  const thinking = useThinking()
  const live = useLesson((s) => s.connected || !!s.lesson)
  if (thinking) return <Spinner size={14} />
  return live ? <StatusMark mark="watching" /> : null
}

/** The right ear of a lesson line: the phase glyph (checking, not yet, passed), the spinner while thinking, else the status dot. */
function StatusEar(): ReactNode {
  const s = useShown()
  const thinking = useThinking()
  if (s.phase) return <PhaseLead phase={s.phase} flush />
  if (thinking || s.mark === 'pending') return <Spinner size={14} />
  return <StatusMark mark={s.mark} />
}

/**
 * The left ear: bon's living bonsai (features/buddy Buddy) in place of the static mark. It sways while the engine thinks,
 * blooms once on every real pass and leans toward what bon points at. Same brand tree, same 16 px, in color.
 */
/** bon in the pill. A click opens the ask box: click bon and type (founder, Dec 6). */
function BonEar(): ReactNode {
  return (
    <button
      type="button"
      data-hit
      data-bon-ear
      aria-label="Ask bon"
      title="Ask bon"
      onClick={(e) => {
        e.stopPropagation()
        bridge.emit('launcher:toggle')
      }}
      className="pointer-events-auto grid cursor-pointer place-items-center"
      style={{ width: 24, height: 24, margin: -4, padding: 0, border: 0, background: 'none', borderRadius: 8 }}
    >
      <Buddy size={16} depth />
    </button>
  )
}

/** A build in flight: the spinner. */
function BuildingEar(): ReactNode {
  return <Spinner size={14} />
}

export default defineFeature({
  id: 'pill',
  islandModes: [
    // No step and nothing building. Also a lesson that's set but stopped building before its first step (a failed or
    // dropped build after lesson.ready): no mode covered that, and the island drew nothing (review A20: "blank").
    { id: 'idle', priority: 0, useActive: () => useLesson((s) => !s.stepId && !s.building), Content: Idle, notch: { useView: useIdleView, Left: BonEar, Right: IdleEar } },
    { id: 'compact', priority: 2, useActive: () => useLesson((s) => !!s.stepId), Content: Compact, notch: { useView: () => 'ears', Left: BonEar, Right: StatusEar } },
    // Over compact while a new build is being planned (a lesson started from the launcher during another one); otherwise
    // building (no step yet) and compact (a step) never overlap.
    {
      id: 'building',
      priority: 3,
      useActive: () => {
        const planning = usePill((s) => s.planning)
        const building = useLesson((s) => s.building && !s.stepId)
        return planning || building
      },
      Content: Building,
      notch: { useView: () => 'ears', Left: BonEar, Right: BuildingEar }
    },
    // Over the idle pill only (a new lesson building or on screen wins), and never offline: Undo would go nowhere.
    {
      id: 'saved',
      priority: 4,
      useActive: () => {
        const undo = usePill((s) => s.undo && !s.offline)
        const idle = useLesson((s) => !s.lesson && !s.building)
        return undo && idle
      },
      Content: SavedLine
    },
    // Above the pill states, below hover (20) and cards (40+): a card the learner opened stays in front.
    { id: 'notice', priority: 5, useActive: () => usePill((s) => !!s.notice), Content: NoticeLine },
    // v2 Les-Mini (README priority table: 9): the lesson panel collapsed to the pill. It steps aside for the pill's own
    // notice line (5) while that shows, and for A7's lines while the engine is offline or busy (6) or the lesson is
    // paused or blocked (7), so 'Reconnecting', 'Lesson paused' or a kernel blocker is never hidden for the whole
    // collapsed lesson. Mini comes back as soon as they clear.
    {
      id: 'mini',
      priority: 9,
      useActive: () => {
        const collapsed = useDock((d) => d.collapsed)
        const step = useLesson((s) => !!s.stepId)
        const engineLine = useLesson((s) => !s.connected || !!s.busy || !!s.paused || Object.keys(s.blockers).length > 0)
        const notice = usePill((s) => !!s.notice)
        return collapsed && step && !notice && !engineLine
      },
      Content: Mini
    }
  ]
  // No gear beside the pill any more (launch-ease lane): glued to its right edge it covered the status dot and other
  // top-of-screen UI on Michael's Mac. Settings: right-click the pill (features/launch), the menu bar item, the overview
  // card's footer, the launcher, the Library's sidebar.
})

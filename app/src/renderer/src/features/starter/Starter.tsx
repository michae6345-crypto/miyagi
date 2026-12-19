/**
 * Feature: starter (MIC-196). The 60-second first lesson, a page of the setup window right after You're ready
 * (onboarding Ready.tsx hands over to it). Two real steps in a practice app drawn here, then Home:
 *   1  bon points at one button (a ring in bon's color, bon beside it with its arm out); the learner clicks it.
 *   2  hold the push-to-talk keys (keycap from the platform); a meter fills while they are down.
 *   3  done: one line on where asking lives, and Go to Home (the ONE primary).
 * Skip on every step. Green only for what passed (the step dots, the ring and the meter once passed, the Good line).
 * The same top-anchored v4 page as every setup step (onboarding v4.tsx), so it reads as the next page of setup.
 */
import { motion } from 'motion/react'
import { Check } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, radius2, v4c, v4type } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { Keycap } from '../../core/ui/Keycap'
import { StepDots } from '../../core/ui/StepDots'
import { enter } from '../../core/ui/motion'
import { Character } from '../buddy/Character'
import { useSkin } from '../buddy/skin'
import { Actions, FLOW_TOP, Rise, SetupPage, SetupTitle, TextAction } from '../onboarding/v4'
import { usePtt } from '../ptt/store'
import { chordDown, holdProgress, REAL_STEPS } from './flow'
import { finishStarter, send, useStarter } from './store'

/** The practice app's buttons; bon points at TARGET, the last one, and stands beside it. Plain words, nothing lesson-specific. */
const BUTTONS = ['Open', 'Share', 'Run'] as const
const TARGET = 'Run'
const SANDBOX_W = 400
const RING_PAD = 5

export const PASSED_LINE = 'Good. Now the next one.'

export function Starter({ chrome, onDone }: { chrome: 'window' | 'flow'; onDone: () => void }): ReactNode {
  const step = useStarter((s) => s.step)
  const passed = useStarter((s) => s.passed)
  const end = (how: 'passed' | 'skipped'): void => {
    finishStarter(how)
    onDone()
  }
  const index = REAL_STEPS.indexOf(step)
  return (
    <div data-onb-chrome={chrome} data-starter={step} className="flex h-full w-full flex-col">
      {chrome === 'window' && <header data-drag className="mg-flow-head mg-lights-pad shrink-0" />}
      <div className="relative min-h-0 flex-1">
        {/* Keyed by step: each step rises in like a new setup page. */}
        <SetupPage key={step} view={`starter-${step}`} top={chrome === 'flow' ? FLOW_TOP : undefined} enterDelay={0.05}>
          <Rise className="flex justify-center" style={{ marginBottom: 16 }}>
            <StepDots total={REAL_STEPS.length} current={index} passed={passed.map((p) => REAL_STEPS.indexOf(p))} />
          </Rise>
          {step === 'click' && <ClickStep />}
          {step === 'hold' && <HoldStep />}
          {step === 'done' && <DoneStep />}
          <Actions
            style={{ marginTop: 24 }}
            end={
              step === 'done' ? undefined : (
                <span data-starter-skip>
                  <TextAction label="Skip" onClick={() => end('skipped')} />
                </span>
              )
            }
          >
            {step === 'done' && (
              <span data-onb-primary>
                <PrimaryButton size="lg" block label="Go to Home" onClick={() => end('passed')} />
              </span>
            )}
          </Actions>
        </SetupPage>
      </div>
    </div>
  )
}

/** The practice app: a small window card, the page's own surface (nothing pops over the page). */
function Sandbox({ children }: { children: ReactNode }): ReactNode {
  return (
    <Rise className="flex justify-center" style={{ marginTop: 24 }}>
      <div
        data-starter-sandbox
        className="relative flex flex-col items-center"
        style={{ width: SANDBOX_W, maxWidth: '100%', padding: '28px 24px', borderRadius: radius2.group, background: v4c.card, boxShadow: `inset 0 0 0 1px ${v4c.hair}` }}
      >
        {children}
      </div>
    </Rise>
  )
}

/** The line under the practice app: the Good line once passed, a hueless Not yet after a wrong click. */
function Line({ cheer, notYet }: { cheer: boolean; notYet?: string }): ReactNode {
  const text = cheer ? PASSED_LINE : notYet
  return (
    <Rise className="flex justify-center" style={{ marginTop: 14, minHeight: 20 }}>
      {text && (
        <motion.span key={text} data-starter-line={cheer ? 'passed' : 'not-yet'} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={enter()} style={{ ...v4type.body, color: cheer ? color.greenText : color.label }}>
          {text}
        </motion.span>
      )}
    </Rise>
  )
}

function ClickStep(): ReactNode {
  const cheer = useStarter((s) => s.cheer)
  const miss = useStarter((s) => s.miss)
  const skin = useSkin()
  return (
    <>
      <SetupTitle title="Click the button bon points at" lede="In a lesson, bon shows you where. You do it." />
      <Sandbox>
        <div className="flex items-center gap-[10px]">
          {BUTTONS.map((b) => {
            const target = b === TARGET
            return (
              <span key={b} className="relative" data-starter-button={b} data-starter-target={target || undefined}>
                <QuietButton label={b} onClick={() => send(target ? { type: 'target', at: Date.now() } : { type: 'other' })} />
                {target && (
                  <>
                    {/* The thing bon is talking about, ringed in bon's color; green once it is passed. */}
                    <motion.span
                      aria-hidden
                      data-starter-ring={cheer ? 'passed' : 'point'}
                      className="pointer-events-none absolute"
                      style={{ inset: -RING_PAD, borderRadius: radius2.card, boxShadow: `0 0 0 2px ${cheer ? color.green : skin.stroke}` }}
                      initial={{ opacity: 0, scale: 1.08 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={enter(0.35)}
                    />
                    <motion.span
                      aria-hidden
                      className="pointer-events-none absolute"
                      style={{ left: '100%', top: '50%', marginLeft: RING_PAD + 2, marginTop: -30 }}
                      initial={{ opacity: 0, x: 12 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={enter(0.2)}
                    >
                      <Character size={52} point={cheer ? 0 : -1} mood={cheer ? 'happy' : 'curious'} look={{ x: -1, y: 0.1 }} />
                    </motion.span>
                    {cheer && (
                      <span aria-hidden className="pointer-events-none absolute grid place-items-center" style={{ right: -RING_PAD - 7, top: -RING_PAD - 7, width: 16, height: 16, borderRadius: radius2.round, background: color.green, color: color.onGreen }}>
                        <Check size={11} strokeWidth={2.6} />
                      </span>
                    )}
                  </>
                )}
              </span>
            )
          })}
          {/* Room for bon beside the last button. */}
          <span aria-hidden style={{ width: 52 }} />
        </div>
      </Sandbox>
      <Line cheer={cheer} notYet={miss > 0 ? 'Not yet. Try the one bon points at.' : undefined} />
    </>
  )
}

function HoldStep(): ReactNode {
  const cheer = useStarter((s) => s.cheer)
  const holding = useStarter((s) => s.holdAt !== undefined)
  const heard = usePtt((s) => (s.ptt.phase === 'listening' || s.ptt.phase === 'sending' ? s.ptt.text.trim() : ''))
  const [now, setNow] = useState(() => Date.now())

  // The window's own keys: the hold needs no helper, no microphone and no engine.
  useEffect(() => {
    const keys = (e: KeyboardEvent): void => {
      if (e.repeat) return
      send({ type: 'keys', down: chordDown(e), at: Date.now() })
    }
    const up = (): void => send({ type: 'keys', down: false, at: Date.now() })
    window.addEventListener('keydown', keys)
    window.addEventListener('keyup', keys)
    window.addEventListener('blur', up)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('keyup', keys)
      window.removeEventListener('blur', up)
    }
  }, [])
  // While the keys are down: tick (the pass) and redraw the meter.
  useEffect(() => {
    if (!holding) return
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      send({ type: 'tick', at: t })
    }, 40)
    return () => clearInterval(id)
  }, [holding])

  const progress = useStarter((s) => holdProgress(s, now))
  return (
    <>
      <SetupTitle
        title="Now hold the talk keys"
        lede={
          <>
            Hold <Keycap k="ptt" /> for a moment. That’s how you ask bon.
          </>
        }
      />
      <Sandbox>
        <Character size={72} mood={cheer ? 'happy' : holding ? 'listening' : 'calm'} />
        <div className="flex items-center justify-center" style={{ marginTop: 14 }} data-starter-keys>
          <Keycap k="ptt" />
        </div>
        <div aria-hidden data-starter-meter={cheer ? 'passed' : holding ? 'holding' : 'rest'} className="overflow-hidden" style={{ marginTop: 14, width: 160, height: 4, borderRadius: radius2.round, background: v4c.track }}>
          <div style={{ width: '100%', height: '100%', transformOrigin: 'left', transform: `scaleX(${cheer ? 1 : progress})`, background: cheer ? color.green : color.text }} />
        </div>
        {heard && (
          <span data-starter-heard style={{ ...v4type.meta, color: color.label, marginTop: 10 }}>
            “{heard}”
          </span>
        )}
      </Sandbox>
      <Line cheer={cheer} />
    </>
  )
}

function DoneStep(): ReactNode {
  return (
    <>
      <Rise className="flex justify-center" style={{ marginBottom: 12 }}>
        <Character size={88} mood="happy" />
      </Rise>
      <SetupTitle
        title="That’s your first lesson"
        lede={
          <>
            Hold <Keycap k="ptt" /> in any app to ask bon.
          </>
        }
      />
    </>
  )
}

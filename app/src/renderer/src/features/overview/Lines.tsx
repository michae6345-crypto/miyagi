/**
 * The overview's text lines, all read from core/lesson (nothing PINN-specific, nothing explains the UI):
 *  - Instructions: the step's "what do I do now", one idea at a time (calm.ts ideas); a quiet "1 of 3" pager steps
 *    through the rest. The lesson's plan waits behind "All steps".
 *  - StepSnippet: the code to type for this step (spotlight.snippet), monospace, under the instructions.
 *  - GoalNote: lesson.goalMatch.note in amber under the title, only when the video doesn't fit the goal (score < 0.5).
 *  - Meta: who built the lesson (builtByLabel) and, for a long video still building, where its parts stand.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { builtByLabel, useLesson } from '../../core/lesson'
import { color, fill, font } from '../../core/theme'
import { useDrawer } from '../drawer/store'
import { useStepSnippet } from './snippet'
import { ideas } from './calm'
import { AllSteps } from './Plan'
import { fade } from '../../core/ui/motion'

/** Below this goalMatch score the video doesn't fit what the learner asked for (contract: preflight warning). */
const GOAL_MISMATCH = 0.5

/**
 * The step's "what do I do now", one idea at a time (Eyuel, Nov 29 and Dec 7, MIC-168: "little text at a time would
 * have made it much better on my eyes"). Each idea is one sentence or clause of 12 words or fewer (calm.ts ideas). The
 * pager under it is quiet text, no hue; it starts over at the first idea for every new step.
 */
export function Instructions(): ReactNode {
  const text = useLesson((s) => s.instructions.trim())
  const stepId = useLesson((s) => s.stepId ?? '')
  return (
    <>
      {text && <Ideas key={`${stepId}\u0000${text}`} text={text} />}
      <AllSteps />
    </>
  )
}

function Ideas({ text }: { text: string }): ReactNode {
  const list = useMemo(() => ideas(text), [text])
  const [at, setAt] = useState(0)
  const i = Math.min(at, Math.max(0, list.length - 1))
  if (!list.length) return null
  const many = list.length > 1
  return (
    <div data-part="ideas" className="mt-[14px]">
      {/* Every idea sits in the same grid cell, so the card keeps the height of the longest one and never jumps as the
          learner pages; only the current one shows. */}
      <div className="grid">
        {list.map((idea, k) => (
          <motion.div
            key={k}
            data-part={k === i ? 'idea' : undefined}
            aria-hidden={k !== i || undefined}
            className="line-clamp-2 text-[15px] leading-[21px] [grid-area:1/1]"
            style={{ color: color.text, visibility: k === i ? 'visible' : 'hidden' }}
            initial={false}
            animate={{ opacity: k === i ? 1 : 0 }}
            transition={k === i ? fade.in : fade.out}
          >
            <Inline text={idea} />
          </motion.div>
        ))}
      </div>
      {many && (
        <div data-part="idea-pager" className="-ml-[6px] mt-[6px] flex items-center gap-[2px] text-[12.5px] font-medium" style={{ color: color.faint }}>
          <PagerButton label="Previous" disabled={i === 0} onPress={() => setAt(i - 1)}>
            <ChevronLeft size={13} strokeWidth={2} aria-hidden />
          </PagerButton>
          <span data-part="idea-count" className="tabular-nums" aria-live="polite">
            {i + 1} of {list.length}
          </span>
          <PagerButton label="Next" disabled={i === list.length - 1} onPress={() => setAt(i + 1)}>
            <ChevronRight size={13} strokeWidth={2} aria-hidden />
          </PagerButton>
        </div>
      )}
    </div>
  )
}

function PagerButton({ label, disabled, onPress, children }: { label: string; disabled: boolean; onPress: () => void; children: ReactNode }): ReactNode {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      data-part={`idea-${label.toLowerCase()}`}
      className="grid h-[22px] w-[22px] cursor-pointer place-items-center rounded-full disabled:cursor-default"
      style={{ color: disabled ? fill.track : color.label }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      {children}
    </button>
  )
}

/** An idea with its `code` in the mono face, as in the drawer (no backticks on screen). */
function Inline({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`)/)
  return (
    <>
      {parts.map((p, k) =>
        p.startsWith('`') && p.endsWith('`') && p.length > 1 ? (
          <code key={k} style={{ fontFamily: font.mono, fontSize: '0.92em' }}>
            {p.slice(1, -1)}
          </code>
        ) : (
          p
        )
      )}
    </>
  )
}

/** The code to type for this step, monospace like the cards' diff view (spotlight.snippet, kept by ./snippet). */
export function StepSnippet(): ReactNode {
  const stepId = useLesson((s) => s.stepId)
  const snip = useStepSnippet()
  // The code lives in one place (Michael's desktop test, item 5): in a "Just teach me" lesson or with the drawer
  // open, the drawer has it.
  const textLesson = useLesson((s) => s.lesson?.mode === 'lesson')
  const drawerOpen = useDrawer((s) => s.open)
  if (textLesson || drawerOpen || !snip.code || snip.stepId !== stepId) return null
  return (
    <pre
      className="mt-[10px] max-h-[126px] overflow-hidden whitespace-pre rounded-[12px] px-[12px] py-[8px] text-[12.5px] leading-[18px]"
      style={{ fontFamily: font.mono, background: fill.field, color: color.text }}
    >
      {snip.code}
    </pre>
  )
}

export function GoalNote(): ReactNode {
  const goal = useLesson((s) => s.lesson?.goalMatch)
  const note = goal?.note.trim()
  if (!note || goal?.score == null || goal.score >= GOAL_MISMATCH) return null
  return (
    // One line: the title already carries the step; the whole note is in the tooltip (MIC-168, less text at once).
    <div data-part="goal-note" className="mt-[3px] truncate text-[13px] leading-[17px]" style={{ color: color.label }} title={note}>
      {note}
    </div>
  )
}

/** "Next part is still building" while the learner waits on it; otherwise "More steps coming" until the lesson is complete. */
export function partLine(complete: boolean, pendingNext: boolean): string | undefined {
  return pendingNext ? 'Next part is still building' : complete ? undefined : 'More steps coming'
}

export function Meta(): ReactNode {
  const m = useLesson(useShallow((s) => ({ by: builtByLabel(s.lesson?.builtBy, s.lesson?.mode, s.demo), part: partLine(s.complete, s.pendingNext) })))
  if (!m.by && !m.part) return null
  return (
    <div className="mt-[16px] flex items-center justify-between gap-[12px] text-[13px] leading-[17px]" style={{ color: color.faint }}>
      <span className="truncate">{m.by}</span>
      {m.part && <span className="shrink-0">{m.part}</span>}
    </div>
  )
}

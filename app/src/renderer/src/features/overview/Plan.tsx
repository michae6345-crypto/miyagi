/**
 * Feature: overview. The plan folded behind a quiet "All steps" (Eyuel's test, Nov 29: the island's lesson plan was too
 * much text at once). Shared by the hover step card (./index.tsx) and the "Before you start" sheet (before-start).
 *
 *   GlanceLine  one short line under a title (calm.ts shortLine: one sentence, 12 words at most).
 *   AllSteps    a faint text button; open, it shows `children` (the full text, in short pieces) and every step of the
 *               lesson in order (calm.ts planRows): done = a green dot (passed), current = a white dot and white text,
 *               skipped = a faint ring, to come = a dim dot. It folds again for a new lesson. Island tokens, no hue.
 */
import { AnimatePresence, motion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ChevronDown } from 'lucide-react'
import { useLesson } from '../../core/lesson'
import { color, fill } from '../../core/theme'
import { fade } from '../../core/ui/motion'
import { Prose } from '../drawer/v2/ui'
import { planRows, shortLine, type RowState } from './calm'

export function GlanceLine({ text, className = 'mt-[6px]' }: { text: string; className?: string }): ReactNode {
  const { line } = shortLine(text)
  if (!line) return null
  return (
    <div data-part="glance-line" className={`${className} line-clamp-2 text-[14px] leading-[20px]`} style={{ color: color.label }} title={text}>
      {line}
    </div>
  )
}

/** The engine's full text in short pieces (drawer/readable.ts), island colors. */
export function FullText({ text, tone = color.label }: { text: string; tone?: string }): ReactNode {
  return <Prose text={text} gap={6} style={{ fontSize: 13.5, lineHeight: '20px', color: tone }} />
}

const DOT: Record<RowState, { bg: string; ring?: string }> = {
  done: { bg: color.green },
  current: { bg: color.text },
  skipped: { bg: fill.clear, ring: fill.ring },
  todo: { bg: fill.track }
}

function Rows(): ReactNode {
  const rows = useLesson(
    useShallow((s) => planRows({ steps: s.steps, outline: s.lesson?.outline, stepId: s.stepId, passed: s.passed, skipped: s.skipped }))
  )
  if (!rows.length) return null
  return (
    <ol data-part="plan-rows" className="m-0 flex list-none flex-col gap-[6px] p-0">
      {rows.map((r) => (
        <li key={r.key} data-state={r.state} className="flex min-w-0 items-center gap-[10px] text-[13px] leading-[18px]">
          <span
            aria-hidden
            className="h-[7px] w-[7px] shrink-0 rounded-full"
            style={{ background: DOT[r.state].bg, boxShadow: DOT[r.state].ring ? `inset 0 0 0 1.5px ${DOT[r.state].ring}` : undefined }}
          />
          <span className="min-w-0 truncate" title={r.title} style={{ color: r.state === 'current' ? color.text : color.label, fontWeight: r.state === 'current' ? 600 : 400 }}>
            {r.title}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** "All steps": folded by default, and folded again for each new lesson (keyed by the lesson's title). */
export function AllSteps({ children }: { children?: ReactNode }): ReactNode {
  const lessonKey = useLesson((s) => s.lesson?.title ?? '')
  return <Fold key={lessonKey}>{children}</Fold>
}

function Fold({ children }: { children?: ReactNode }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <div data-part="all-steps" data-open={open || undefined} className="mt-[12px]">
      <button
        type="button"
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-[4px] text-[12.5px] font-medium"
        style={{ color: color.faint }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((x) => !x)}
      >
        {open ? 'Fewer details' : 'All steps'}
        <ChevronDown size={12} strokeWidth={2} aria-hidden style={{ transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="fold" data-fold className="mt-[10px] flex flex-col gap-[14px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: fade.out }} transition={fade.in}>
            {children}
            <Rows />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

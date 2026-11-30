/**
 * The right-side panel's look and place (split out of Layer.tsx, Nov 28), shared by a highlight's explanation (this
 * feature) and a spoken question's answer (features/voice-ask). In the RIGHT column the lesson panel lives in
 * (model.panelSpot): under the lesson panel when there is room, else over it in its largest free gap, never over the
 * editor. bon's mark and a title, an optional quoted question, the body, the options; a spinner while Claude answers.
 * Interactive (data-hit: the overlay is click-through elsewhere).
 */
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { useDock } from '../../core/dock'
import { toLocal } from '../../core/geometry'
import { useLesson } from '../../core/lesson'
import { glass, spring } from '../../core/theme'
import { OptionButton, QuietButton, Spinner } from '../../core/ui/atoms'
import { MiyagiMark } from '../../core/ui/Mark'
import { panelSpot, type Rect, type View } from './model'

export const view = (l: Layout): View => ({ width: l.width, height: l.height, workArea: { x: l.workArea.x, y: l.workArea.y, w: l.workArea.width, h: l.workArea.height } })

/** The lesson panel's buttons (same overlay window), in local coordinates: the panel never covers one. */
function panelControls(dock: Rect | undefined): Rect[] {
  if (!dock || typeof document === 'undefined') return []
  const out: Rect[] = []
  // Inside the lesson panel itself (a step sliding in counts too); the code's Copy button is not one to keep clear.
  for (const el of Array.from(document.querySelectorAll('[data-part="lesson-panel"] button, [data-part="lesson-panel"] [role="button"]'))) {
    if (el.closest('[data-part="panel-code-copy"]')) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height) out.push({ x: Math.max(r.x, dock.x), y: r.y, w: Math.min(r.width, dock.w), h: r.height })
  }
  return out
}

export type PanelOption = { label: string; busy?: boolean; onClick: () => void }

export type PanelContent = {
  /** Changes when a new answer opens (re-measures the lesson panel). */
  id: string
  title: string
  /** One quiet line over the body: the learner's question, quoted. */
  quote?: string
  /** One quiet line: the answer is about an earlier step ("About: Load the data"). */
  about?: string
  pending: boolean
  /** The pending line ("Reading it", "Thinking"). */
  pendingLabel: string
  lines?: string[]
  error?: { line: string; retry?: () => void; kind: string }
  options: PanelOption[]
  onClose: () => void
  /** data-* hooks for tests and shots: data-explain-panel or data-voice-panel. */
  hook: 'explain' | 'voice'
}

export function RightPanel({ layout, content }: { layout: Layout; content?: PanelContent }): ReactNode {
  const dockRect = useDock((d) => (d.open ? d.rect : undefined))
  const stepId = useLesson((s) => s.stepId)
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(160)
  // Re-measure the lesson panel's controls once its motion settles (a new step slides in; its height springs).
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!content) return
    const t = setTimeout(() => setTick((n) => n + 1), 450)
    const el = typeof document !== 'undefined' ? document.querySelector('[data-part="lesson-panel"]') : null
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setTick((n) => n + 1)) : undefined
    if (el && ro) ro.observe(el)
    return () => {
      clearTimeout(t)
      ro?.disconnect()
    }
  }, [content?.id, dockRect?.h, dockRect?.y, stepId])
  useLayoutEffect(() => {
    const el = ref.current
    if (el && Math.abs(el.scrollHeight - h) > 2) setH(el.scrollHeight)
  })
  const dock = dockRect ? toLocal(dockRect, layout.origin) : undefined
  const at = panelSpot(view(layout), dock, h, content ? panelControls(dock) : [])
  const hook = content ? { [`data-${content.hook}-panel`]: '' } : {}
  return (
    <AnimatePresence>
      {content && (
        <motion.section
          key={`${content.hook}-panel`}
          data-hit
          {...hook}
          aria-label={content.title}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={spring}
          className="fixed flex flex-col overflow-hidden rounded-[20px]"
          style={{ left: at.x, top: at.y, width: at.w, maxHeight: at.h, background: glass.bg, color: glass.text, boxShadow: glass.shadow, userSelect: 'text' }}
        >
          <div ref={ref} className="flex flex-col overflow-y-auto" style={{ padding: 16, gap: 12 }}>
            <header className="flex min-w-0 items-center gap-[8px]">
              <MiyagiMark size={16} />
              <h2 className="m-0 min-w-0 flex-1 truncate text-[14px] font-semibold" style={{ letterSpacing: '-0.01em' }}>
                {content.title}
              </h2>
              <button
                type="button"
                aria-label="Close"
                {...{ [`data-${content.hook}-close`]: '' }}
                className="mg-press grid h-[24px] w-[24px] shrink-0 cursor-pointer place-items-center rounded-full"
                style={{ background: glass.key, color: glass.label }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={content.onClose}
              >
                <X size={13} strokeWidth={2} />
              </button>
            </header>
            {content.about && (
              <div data-panel-about className="shrink-0 truncate text-[12px]" style={{ color: glass.label }}>
                {content.about}
              </div>
            )}
            {content.quote && (
              <div data-panel-quote className="shrink-0 truncate text-[13px]" style={{ color: glass.label }}>
                {`“${content.quote}”`}
              </div>
            )}
            <Body content={content} />
            {!content.error && content.options.length > 0 && (
              <div className="flex items-center gap-[8px]">
                {content.options.map((o) => (
                  <OptionButton key={o.label} action="explain" label={o.label} busy={o.busy} onClick={o.onClick} />
                ))}
              </div>
            )}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  )
}

function Body({ content }: { content: PanelContent }): ReactNode {
  const hook = content.hook
  if (content.error)
    return (
      <div {...{ [`data-${hook}-error`]: content.error.kind }} className="flex items-center justify-between gap-[12px] text-[13px]" style={{ color: glass.label }}>
        <span>{content.error.line}</span>
        {content.error.retry && <QuietButton label="Try again" onClick={content.error.retry} />}
      </div>
    )
  if (content.pending && !content.lines)
    return (
      <div {...{ [`data-${hook}-pending`]: '' }} className="flex items-center gap-[8px] text-[13px]" style={{ color: glass.label }}>
        <Spinner size={13} c={glass.label} track={glass.track} />
        {content.pendingLabel}
      </div>
    )
  return (
    <div {...{ [`data-${hook}-lines`]: '' }} className="flex flex-col gap-[6px] text-[14px] leading-[20px]" style={{ opacity: content.pending ? 0.5 : 1 }}>
      {(content.lines ?? []).map((line, i) => (
        <p key={i} className="m-0">
          {line}
        </p>
      ))}
    </div>
  )
}

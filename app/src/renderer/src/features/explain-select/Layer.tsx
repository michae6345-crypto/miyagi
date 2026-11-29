/**
 * Feature: explain-select. The overlay layer (z 49: over the lesson panel and bon's strokes, under the island):
 *
 *   chip    bon's mark and an Explain option, just under the highlighted code (model.chipSpot). One click asks.
 *   panel   the explanation in the RIGHT column, under the lesson panel (model.panelSpot): the selection's title, 1-4
 *           short lines, then Simpler and More. A spinner while Claude answers; a calm line if it can't.
 *
 * Neither reads or changes the lesson, so both work while a step runs, on "Step done.", between steps and with no lesson.
 * Interactive parts carry data-hit (the overlay is click-through elsewhere).
 */
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { useDock, useReserved } from '../../core/dock'
import { toLocal } from '../../core/geometry'
import { useLesson } from '../../core/lesson'
import { glass, spring } from '../../core/theme'
import { OptionButton, QuietButton, Spinner } from '../../core/ui/atoms'
import { MiyagiMark } from '../../core/ui/Mark'
import { chipSpot, panelSpot, type Rect, type View } from './model'
import { close, explain, useExplainSelect, type Ask } from './store'

const view = (l: Layout): View => ({ width: l.width, height: l.height, workArea: { x: l.workArea.x, y: l.workArea.y, w: l.workArea.width, h: l.workArea.height } })

export function ExplainSelectLayer({ layout }: { layout: Layout }): ReactNode {
  const on = useExplainSelect((s) => s.on)
  if (!on) return null
  return (
    <>
      <Chip layout={layout} />
      <Panel layout={layout} />
    </>
  )
}

/** The lesson panel's buttons (same overlay window), in local coordinates: the explanation never covers one. */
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

function Chip({ layout }: { layout: Layout }): ReactNode {
  const sel = useExplainSelect((s) => s.sel)
  const open = useExplainSelect((s) => !!s.ask)
  const dockRect = useDock((d) => (d.open ? d.rect : undefined))
  const reserved = useReserved()
  const v = view(layout)
  const local = sel?.rect ? toLocal(sel.rect, layout.origin) : undefined
  const dock = dockRect ? toLocal(dockRect, layout.origin) : undefined
  const avoid = reserved.map((r) => toLocal(r, layout.origin))
  const panel = typeof document !== 'undefined' ? document.querySelector('[data-explain-panel]')?.getBoundingClientRect() : undefined
  if (open && panel?.width) avoid.push({ x: panel.x, y: panel.y, w: panel.width, h: panel.height }) // never on the open explanation
  const at = sel ? chipSpot(v, local, avoid, dock) : undefined
  return (
    <AnimatePresence>
      {sel && at && (
        <motion.div
          key={sel.selId}
          data-hit
          data-explain-chip
          initial={{ opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={spring}
          className="fixed flex items-center gap-[6px] rounded-full"
          style={{ left: at.x, top: at.y, padding: '2px 2px 2px 8px', background: glass.bg, boxShadow: glass.shadow }}
        >
          <MiyagiMark size={16} />
          <OptionButton action="explain" label="Explain" onClick={() => explain('plain', 'chip')} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Panel({ layout }: { layout: Layout }): ReactNode {
  const ask = useExplainSelect((s) => s.ask)
  const selRect = useExplainSelect((s) => s.shown?.rect)
  const dockRect = useDock((d) => (d.open ? d.rect : undefined))
  const stepId = useLesson((s) => s.stepId)
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(160)
  // Re-measure the lesson panel's controls once its motion settles (a new step slides in; its height springs).
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!ask) return
    const t = setTimeout(() => setTick((n) => n + 1), 450)
    const el = typeof document !== 'undefined' ? document.querySelector('[data-part="lesson-panel"]') : null
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setTick((n) => n + 1)) : undefined
    if (el && ro) ro.observe(el)
    return () => {
      clearTimeout(t)
      ro?.disconnect()
    }
  }, [ask?.askId, dockRect?.h, dockRect?.y, stepId])
  useLayoutEffect(() => {
    const el = ref.current
    if (el && Math.abs(el.scrollHeight - h) > 2) setH(el.scrollHeight)
  })
  const dock = dockRect ? toLocal(dockRect, layout.origin) : undefined
  const sel = selRect ? toLocal(selRect, layout.origin) : undefined
  const at = panelSpot(view(layout), dock, h, ask ? panelControls(dock) : [], sel)
  return (
    <AnimatePresence>
      {ask && (
        <motion.section
          key="explain-select-panel"
          data-hit
          data-explain-panel
          aria-label={ask.title}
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
                {ask.title}
              </h2>
              <button
                type="button"
                aria-label="Close"
                data-explain-close
                className="mg-press grid h-[24px] w-[24px] shrink-0 cursor-pointer place-items-center rounded-full"
                style={{ background: glass.key, color: glass.label }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={close}
              >
                <X size={13} strokeWidth={2} />
              </button>
            </header>
            <Body ask={ask} />
            {!ask.error && (
              <div className="flex items-center gap-[8px]">
                <OptionButton action="explain" label="Simpler" busy={ask.pending && ask.style === 'simpler'} onClick={() => explain('simpler')} />
                <OptionButton action="explain" label="More" busy={ask.pending && ask.style === 'more'} onClick={() => explain('more')} />
              </div>
            )}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  )
}

const ERROR_LINE: Record<NonNullable<Ask['error']>, string> = {
  failed: "Couldn't reach Claude just now.",
  gone: 'Select it again to ask.',
  off: 'Turn on Explain what I highlight in Settings.'
}

function Body({ ask }: { ask: Ask }): ReactNode {
  if (ask.error)
    return (
      <div data-explain-error={ask.error} className="flex items-center justify-between gap-[12px] text-[13px]" style={{ color: glass.label }}>
        <span>{ERROR_LINE[ask.error]}</span>
        {ask.error === 'failed' && <QuietButton label="Try again" onClick={() => explain(ask.style)} />}
      </div>
    )
  if (ask.pending && !ask.lines)
    return (
      <div data-explain-pending className="flex items-center gap-[8px] text-[13px]" style={{ color: glass.label }}>
        <Spinner size={13} c={glass.label} track={glass.track} />
        Reading it
      </div>
    )
  return (
    <div data-explain-lines className="flex flex-col gap-[6px] text-[14px] leading-[20px]" style={{ opacity: ask.pending ? 0.5 : 1 }}>
      {(ask.lines ?? []).map((line, i) => (
        <p key={i} className="m-0">
          {line}
        </p>
      ))}
    </div>
  )
}

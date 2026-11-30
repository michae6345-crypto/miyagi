/**
 * Feature: explain-select. The overlay layer (z 49: over the lesson panel and bon's strokes, under the island):
 *
 *   chip    bon's mark and an Explain option, just under the highlighted code (model.chipSpot). One click asks.
 *   panel   the explanation in the RIGHT column, under the lesson panel (PanelView.tsx, shared with features/voice-ask:
 *           one slot, slot.ts): the selection's title, 1-4 short lines, then Simpler and More. A spinner while Claude
 *           answers; a calm line if it can't.
 *
 * Neither reads or changes the lesson, so both work while a step runs, on "Step done.", between steps and with no lesson.
 * Interactive parts carry data-hit (the overlay is click-through elsewhere).
 */
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { useDock, useReserved } from '../../core/dock'
import { toLocal } from '../../core/geometry'
import { glass, spring } from '../../core/theme'
import { OptionButton } from '../../core/ui/atoms'
import { MiyagiMark } from '../../core/ui/Mark'
import { chipSpot } from './model'
import { RightPanel, view, type PanelContent } from './PanelView'
import { usePanelSlot } from './slot'
import { close, explain, useExplainSelect, type Ask } from './store'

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

function Chip({ layout }: { layout: Layout }): ReactNode {
  const sel = useExplainSelect((s) => s.sel)
  const open = usePanelSlot((s) => !!s.owner) // either answer in the right column (this one, or a spoken one)
  const dockRect = useDock((d) => (d.open ? d.rect : undefined))
  const reserved = useReserved()
  const v = view(layout)
  const local = sel?.rect ? toLocal(sel.rect, layout.origin) : undefined
  const dock = dockRect ? toLocal(dockRect, layout.origin) : undefined
  const avoid = reserved.map((r) => toLocal(r, layout.origin))
  const panel = typeof document !== 'undefined' ? document.querySelector('[data-explain-panel], [data-voice-panel]')?.getBoundingClientRect() : undefined
  if (open && panel?.width) avoid.push({ x: panel.x, y: panel.y, w: panel.width, h: panel.height }) // never on the open answer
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
  const mine = usePanelSlot((s) => s.owner === 'select')
  return <RightPanel layout={layout} content={ask && mine ? content(ask) : undefined} />
}

const ERROR_LINE: Record<NonNullable<Ask['error']>, string> = {
  failed: "Couldn't reach Claude just now.",
  gone: 'Select it again to ask.',
  off: 'Turn on Explain what I highlight in Settings.'
}

function content(ask: Ask): PanelContent {
  return {
    id: ask.askId,
    hook: 'explain',
    title: ask.title,
    pending: ask.pending,
    pendingLabel: 'Reading it',
    lines: ask.lines,
    error: ask.error ? { kind: ask.error, line: ERROR_LINE[ask.error], retry: ask.error === 'failed' ? () => explain(ask.style) : undefined } : undefined,
    options: [
      { label: 'Simpler', busy: ask.pending && ask.style === 'simpler', onClick: () => explain('simpler') },
      { label: 'More', busy: ask.pending && ask.style === 'more', onClick: () => explain('more') }
    ],
    onClose: close
  }
}

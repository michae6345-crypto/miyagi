/**
 * Text clamped to a few lines that opens in place: when it doesn't fit, a faint "More" under it (and a click on
 * the text itself) shows all of it; "Less" folds it back. Nothing to click when it fits. A new text starts folded.
 */
import { ChevronDown } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { color } from '../../core/theme'
import { readable } from '../drawer/readable'

export function Clamp({ text, lines, className = '', style }: { text: string; lines: number; className?: string; style?: CSSProperties }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const [seen, setSeen] = useState(text)
  // A new text (the next card) starts folded.
  if (seen !== text) {
    setSeen(text)
    setOpen(false)
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1)
  }, [text, lines, open])
  const can = over || open
  const toggle = can ? () => setOpen((x) => !x) : undefined
  const clamp: CSSProperties = open ? {} : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }
  return (
    <>
      <div ref={ref} dir="auto" data-clamp={open ? 'open' : over ? 'folded' : undefined} className={`${className} ${can ? 'cursor-pointer' : ''}`} style={{ ...style, ...clamp }} onClick={toggle}>
        {open ? <Pieces text={text} /> : text}
      </div>
      {can && (
        <button
          type="button"
          data-more
          className="mt-[2px] flex cursor-pointer items-center gap-[3px] text-[12px] font-medium"
          style={{ color: color.faint }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggle}
        >
          {open ? 'Less' : 'More'}
          <ChevronDown size={12} strokeWidth={2} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
        </button>
      )}
    </>
  )
}

/**
 * The opened text in short pieces (drawer/readable.ts, Eyuel Nov 28: an opened explanation was one long paragraph):
 * the engine's breaks, lists as lists, a long paragraph split every two sentences. Folded, it stays one clamped run.
 */
function Pieces({ text }: { text: string }): ReactNode {
  const blocks = readable(text)
  if (blocks.length < 2 && blocks[0]?.kind !== 'list') return text
  return (
    <span data-prose className="flex flex-col gap-[8px]" style={{ maxWidth: '62ch' }}>
      {blocks.map((b, i) =>
        b.kind === 'p' ? (
          <span key={i} className="block">
            {b.text}
          </span>
        ) : (
          <span key={i} className="flex flex-col gap-[3px]">
            {b.items.map((t, j) => (
              <span key={j} className="flex items-baseline gap-[8px]">
                <span aria-hidden className="shrink-0" style={{ minWidth: b.ordered ? '1.4em' : '0.8em', color: color.faint }}>
                  {b.ordered ? `${t.n ?? j + 1}.` : '•'}
                </span>
                <span className="min-w-0">{t.text}</span>
              </span>
            ))}
          </span>
        )
      )}
    </span>
  )
}

/** Lines a card body shows before "More" (Explain / Hint / Answer). */
export const BODY_LINES = 6
/** Lines a body-as-headline (the title only repeated the kind) shows before "More". */
export const HEADLINE_LINES = 3

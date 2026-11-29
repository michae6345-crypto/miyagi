/**
 * Feature: whatsnew. Settings > About > What's new: every version this copy has run, newest first. Each entry is its
 * version (mono, label color) and date, then the release's own lines. The running one says "This version", in an
 * outline, no hue. It opens in place of About's rows with "‹ About" to go back (like settings/LicensesView.tsx);
 * leaving the panel closes it. In the v4 page the big header carries the title and the way back (settings/Content.tsx).
 */
import { ChevronLeft } from 'lucide-react'
import { useContext, useEffect, useRef, type ReactNode } from 'react'
import { color, fill, font, highlight, radius2, type2 } from '../../core/theme'
import { Flat } from '../settings/ui'
import { pageEntries, shortDate, WN_COPY, type PageEntry } from './log'
import { closeWhatsNewPage } from './pageOpen'
import { useWhatsNew } from './store'

/** "‹ About": the way back to About's rows. */
export function WhatsNewBack(): ReactNode {
  return (
    <button
      type="button"
      data-wn-back
      className="mg-press flex w-fit cursor-pointer items-center gap-[4px] whitespace-nowrap"
      style={{ fontSize: type2.sm, color: color.label, background: 'none', border: 0, padding: 0, minHeight: 24, marginBottom: 6 }}
      onClick={closeWhatsNewPage}
    >
      <ChevronLeft size={14} strokeWidth={1.8} aria-hidden />
      {WN_COPY.back}
    </button>
  )
}

function Entry({ e, flat, divider }: { e: PageEntry; flat: boolean; divider: boolean }): ReactNode {
  const date = shortDate(e.at)
  return (
    <li data-wn-entry={e.version} className="relative flex flex-col" style={{ gap: 8, padding: flat ? '16px 0' : '14px 16px' }}>
      {divider && <span aria-hidden className="absolute h-px" style={{ top: 0, left: flat ? 0 : 16, right: 0, background: fill.hairline }} />}
      <h3 className="m-0 flex min-h-[24px] items-center gap-[10px]" style={{ fontSize: type2.xs, fontWeight: 500 }}>
        <span className="tabular-nums" style={{ fontFamily: font.mono, color: color.label }}>
          {e.version}
        </span>
        {date && <span style={{ color: color.label }}>{date}</span>}
        {e.here && (
          <span
            data-wn-here
            className="flex h-[22px] shrink-0 items-center whitespace-nowrap px-[8px]"
            style={{ borderRadius: radius2.keycap, boxShadow: `inset 0 0 0 1px ${fill.hairline}`, fontSize: type2.micro, color: color.text }}
          >
            {WN_COPY.here}
          </span>
        )}
      </h3>
      <ul className="m-0 flex list-none flex-col" style={{ padding: '0 0 0 14px', gap: 6 }}>
        {e.notes.map((n, i) => (
          // A release may repeat a line: the index keeps keys unique.
          <li key={`${i}-${n}`} className="relative" style={{ fontSize: type2.md, lineHeight: '20px', color: color.text }}>
            <span aria-hidden className="absolute" style={{ left: -14, top: 8, width: 4, height: 4, borderRadius: radius2.round, background: fill.ring }} />
            {n}
          </li>
        ))}
      </ul>
    </li>
  )
}

export function WhatsNewPage(): ReactNode {
  const flat = useContext(Flat)
  const view = useWhatsNew((s) => s.view)
  const h = useRef<HTMLHeadingElement>(null)
  useEffect(() => h.current?.focus({ preventScroll: true }), [])
  const list = view ? pageEntries(view.entries, view.current) : []
  return (
    <div data-wn-page className="flex flex-col gap-[24px]">
      {!flat && (
        <div className="flex flex-col">
          <WhatsNewBack />
          <h2 ref={h} tabIndex={-1} className="m-0 font-semibold outline-none" style={{ fontSize: 20, color: color.text }}>
            {WN_COPY.pageTitle}
          </h2>
        </div>
      )}
      {list.length === 0 ? (
        <p data-wn-empty className="m-0" style={{ fontSize: type2.sm, color: color.label, marginTop: flat ? 24 : 0 }}>
          {WN_COPY.empty}
        </p>
      ) : (
        <ol
          aria-label={WN_COPY.pageTitle}
          className="m-0 flex list-none flex-col p-0"
          style={
            flat
              ? { marginTop: 16, maxWidth: 684 }
              : { borderRadius: radius2.card, background: fill.group, boxShadow: `${highlight.topSoft}, inset 0 0 0 1px ${fill.hairline}` }
          }
        >
          {list.map((e, i) => (
            <Entry key={`${e.version}-${i}`} e={e} flat={flat} divider={i > 0 || flat} />
          ))}
        </ol>
      )}
    </div>
  )
}

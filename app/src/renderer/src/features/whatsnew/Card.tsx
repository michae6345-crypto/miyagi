/**
 * Feature: whatsnew. The one-time card after an update, grown out of the island (never mid-lesson):
 *
 *   head    the bonsai, miyagi, the version · the Esc keycap
 *   title   "What's new in miyagi"
 *   lines   up to three of the release's own lines (log.ts CARD_LINES)
 *   actions See all (quiet: Settings > About > What's new) · Got it (the ONE primary)
 *
 * No hue: nothing here passed or failed. Got it, See all and Esc all mark it seen.
 */
import { useEffect, type ReactNode } from 'react'
import { color, copy, fill, font, radius2, type2 } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { Keycap } from '../../core/ui/Keycap'
import { MiyagiMark } from '../../core/ui/Mark'
import { WN_COPY } from './log'
import { gotIt, seeAll, setVisible, useWhatsNew } from './store'

export const CARD_WIDTH = 400

export function WhatsNewCard(): ReactNode {
  const card = useWhatsNew((s) => s.view?.card)
  const busy = useWhatsNew((s) => s.busy)
  useEffect(() => {
    setVisible(true)
    return () => setVisible(false)
  }, [])
  if (!card) return null
  return (
    <div data-wn-card role="dialog" aria-labelledby="wn-title" className="flex flex-col" style={{ padding: 20, gap: 16, color: color.text }}>
      <div className="flex min-h-[22px] items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <MiyagiMark size={18} />
          <span style={{ fontFamily: font.brand, fontSize: type2.md, fontWeight: 500 }}>{copy.name}</span>
          <span className="tabular-nums" style={{ fontFamily: font.mono, fontSize: type2.micro, color: color.label }}>
            {card.version}
          </span>
        </div>
        <Keycap k="dismiss" />
      </div>
      <h2 id="wn-title" className="m-0" style={{ fontSize: type2.lg, lineHeight: '22px', fontWeight: 600 }}>
        {WN_COPY.title}
      </h2>
      <ul data-wn-lines className="m-0 flex list-none flex-col" style={{ padding: '0 0 0 12px', gap: 8 }}>
        {card.notes.map((n, i) => (
          // A release may repeat a line: the index keeps keys unique.
          <li key={`${i}-${n}`} className="relative" style={{ fontSize: type2.sm, lineHeight: '18px', color: color.label }}>
            <span aria-hidden className="absolute" style={{ left: -12, top: 7, width: 4, height: 4, borderRadius: radius2.round, background: fill.ring }} />
            {n}
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-end gap-2">
        <QuietButton size="lg" label={WN_COPY.seeAll} busy={busy === 'all'} disabled={busy === 'seen'} onClick={() => void seeAll()} />
        <PrimaryButton size="lg" label={WN_COPY.gotIt} busy={busy === 'seen'} disabled={busy === 'all'} onClick={() => void gotIt()} />
      </div>
    </div>
  )
}

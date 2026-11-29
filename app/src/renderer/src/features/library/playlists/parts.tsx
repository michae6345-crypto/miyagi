/**
 * Feature: library, playlists. Small pieces for the playlist list and page: the neutral tile, the calm two-tap
 * confirm (the same idea as features/cards TwoTap and PlanPage's Remove plan: the first tap only arms it), and the
 * up / down buttons. Neutral chrome only: no status color, no pastel.
 */
import { ChevronDown, ChevronUp, ListVideo, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { QuietButton } from '../../../core/ui/buttons'
import { color, fill, radius2, type2 } from '../../../core/theme'

/** How long a two-tap stays armed for its second tap. */
export const ARM_MS = 4000

/** A playlist's picture: a neutral tile with the list glyph (a playlist has no art of its own). */
export function PlaylistTile({ w = 132, h = 74 }: { w?: number; h?: number }): ReactNode {
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: w, height: h, borderRadius: radius2.card, background: fill.tile, color: fill.tileGlyph }}>
      <ListVideo size={Math.round(Math.min(w, h) * 0.34)} strokeWidth={1.6} />
    </span>
  )
}

/**
 * A destructive action that asks twice: the first tap arms it (its label turns into the question) for ARM_MS, the
 * second within that time acts. A stray click does nothing. `small`: the quiet text link used inside a row.
 */
export function TwoTap({ label, armedLabel, onConfirm, small = false, ariaLabel, data }: { label: string; armedLabel: string; onConfirm: () => void; small?: boolean; ariaLabel?: string; data?: string }): ReactNode {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), ARM_MS)
    return () => clearTimeout(t)
  }, [armed])
  const act = (): void => {
    if (!armed) return setArmed(true)
    setArmed(false)
    onConfirm()
  }
  if (!small)
    return (
      <span data-two-tap={armed ? 'armed' : 'idle'} data-playlist-confirm={data} aria-live="polite" className="flex">
        <QuietButton label={armed ? armedLabel : label} onClick={act} />
      </span>
    )
  return (
    <button
      type="button"
      data-two-tap={armed ? 'armed' : 'idle'}
      data-playlist-confirm={data}
      aria-label={armed ? armedLabel : (ariaLabel ?? label)}
      onClick={(e) => {
        e.stopPropagation()
        act()
      }}
      className="cursor-pointer whitespace-nowrap outline-offset-2 focus-visible:outline-2"
      style={{ height: 28, padding: '0 8px', border: 0, borderRadius: radius2.control, background: armed ? fill.button : 'none', color: armed ? color.text : color.label, fontSize: type2.sm, outlineColor: color.text }}
    >
      {armed ? armedLabel : label}
    </button>
  )
}

/** A small square icon button for a row (Move up / Move down). Disabled at the ends, never hidden, so rows don't jump. */
export function IconButton({ icon: I, label, onClick, disabled }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }): ReactNode {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="flex cursor-pointer items-center justify-center outline-offset-1 focus-visible:outline-2 disabled:cursor-default"
      style={{ width: 28, height: 28, padding: 0, border: 0, borderRadius: radius2.control, background: 'none', color: disabled ? color.faint : color.label, opacity: disabled ? 0.5 : 1, outlineColor: color.text }}
    >
      <I aria-hidden size={16} strokeWidth={1.8} />
    </button>
  )
}

export function MoveButtons({ title, first, last, onUp, onDown }: { title: string; first: boolean; last: boolean; onUp: () => void; onDown: () => void }): ReactNode {
  return (
    <span className="flex items-center">
      <IconButton icon={ChevronUp} label={`Move ${title} up`} disabled={first} onClick={onUp} />
      <IconButton icon={ChevronDown} label={`Move ${title} down`} disabled={last} onClick={onDown} />
    </span>
  )
}

/** "1 lesson", "4 lessons". */
export const lessonsLabel = (n: number): string => `${n} ${n === 1 ? 'lesson' : 'lessons'}`

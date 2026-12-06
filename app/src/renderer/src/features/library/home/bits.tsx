/**
 * Feature: library. Home v4's small parts, drawn to Adrian's ui-next mock (v4.css, app.css): section heads with a quiet
 * link, hairline rows, thin bars, gray tags, the green check (passed, nothing else), the week's bars and the covers.
 * Neutral everywhere; the only hues on the page are the ask chips (options) and the green of passed and mastered.
 */
import { ChevronRight } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { color, fill, radius2, surface } from '../../../core/theme'
import type { CoverKind, WeekBar } from './data'
import { Thumb, type Art } from '../../plans/Thumb'

/** The mock's sizes (app.css / v4.css), in one place. */
export const T = { h1: 32, body: 14, row: 14, meta: 13, sec: 12.5, small: 12.5 } as const
export const hair = color.hairline
export const tagBg = fill.chipHover

/** A section head: 12.5 semibold muted, an optional link on the right ("Browse plans ›"). */
export function Sec({ id, children, link, onLink, first }: { id?: string; children: ReactNode; link?: string; onLink?: () => void; first?: boolean }): ReactNode {
  return (
    <div className="flex items-center" style={{ margin: first ? '8px 0 8px' : '30px 0 10px', fontSize: T.sec, fontWeight: 550, color: color.label, minHeight: 18 }}>
      <h2 id={id} className="m-0" style={{ font: 'inherit' }}>
        {children}
      </h2>
      {link &&
        (onLink ? (
          <button type="button" onClick={onLink} className="ml-auto flex cursor-pointer items-center gap-[3px] rounded-[6px] outline-offset-2 hover:underline focus-visible:outline-2" style={{ fontWeight: 450, color: color.label, outlineColor: color.text, minHeight: 24, marginBlock: -3 }}>
            {link}
            <ChevronRight aria-hidden size={13} strokeWidth={1.8} />
          </button>
        ) : (
          <span className="ml-auto" style={{ fontWeight: 450 }}>
            {link}
          </span>
        ))}
    </div>
  )
}

/** A thin bar: ink, or green when it counts what's mastered. */
export function Bar({ fraction, green, width, label }: { fraction: number; green?: boolean; width?: number; label?: string }): ReactNode {
  const f = Math.max(0, Math.min(1, fraction))
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="block shrink-0 overflow-hidden" style={{ width: width ?? '100%', height: 4, borderRadius: 2, background: fill.track }}>
      <span className="block h-full" style={{ width: `${f * 100}%`, borderRadius: 2, background: green ? color.green : color.text }} />
    </span>
  )
}

/** A gray tag (a skill's name): no hue, it's a label, not an option. */
export function Tag({ children, onClick, label }: { children: ReactNode; onClick?: () => void; label?: string }): ReactNode {
  const s: CSSProperties = { height: 20, padding: '0 6px', borderRadius: 4, fontSize: T.small, lineHeight: '20px', color: color.text, whiteSpace: 'nowrap' }
  // With onClick (a skill tag outside a clickable row): a button with a hover fill and the focus ring.
  if (onClick)
    return (
      <button type="button" aria-label={label} title={label} onClick={onClick} className="inline-flex max-w-full cursor-pointer items-center truncate outline-offset-1 hover:underline focus-visible:outline-2" style={{ ...s, border: 0, background: tagBg, outlineColor: color.text }}>
        {children}
      </button>
    )
  return (
    <span className="inline-flex max-w-full items-center truncate" title={typeof children === 'string' ? children : undefined} style={{ ...s, background: tagBg }}>
      {children}
    </span>
  )
}

/** Passed: the green disc with the ink tick. */
export function Check({ size = 16 }: { size?: number }): ReactNode {
  return (
    <span aria-hidden className="inline-grid shrink-0 place-items-center" style={{ width: size, height: size, borderRadius: radius2.round, background: color.green }}>
      <svg viewBox="0 0 12 12" width={size * 0.62} height={size * 0.62} fill="none" stroke={color.onGreen} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
        <path d="m2.6 6.3 2.3 2.3 4.6-4.9" />
      </svg>
    </span>
  )
}

/** Not done yet: a hollow ring, no hue. */
export function Hollow(): ReactNode {
  return <span aria-hidden className="block shrink-0" style={{ width: 16, height: 16, borderRadius: radius2.round, boxShadow: `inset 0 0 0 1.6px ${fill.ring}` }} />
}

export function Chev(): ReactNode {
  return <ChevronRight aria-hidden size={14} strokeWidth={1.8} className="shrink-0" style={{ color: fill.ring }} />
}

/** A full-width row with a hairline above the next one and a quiet hover. Grid columns come from the caller. */
export function RowBtn({ children, onClick, label, cols, minH = 46, style, data }: { children: ReactNode; onClick?: () => void; label?: string; cols: string; minH?: number; style?: CSSProperties; data?: Record<string, string> }): ReactNode {
  const s: CSSProperties = { display: 'grid', gridTemplateColumns: cols, alignItems: 'center', columnGap: 16, minHeight: minH, padding: '0 8px', margin: '0 -8px', borderRadius: 6, fontSize: T.row, textAlign: 'left', width: 'calc(100% + 16px)', ...style }
  if (!onClick)
    return (
      <div className="mg-h4-row" style={s} {...data}>
        {children}
      </div>
    )
  return (
    <button type="button" aria-label={label} onClick={onClick} className="mg-h4-row cursor-pointer outline-offset-[-2px] hover:bg-(--s-row-hover) focus-visible:outline-2" style={{ ...s, outlineColor: color.text }} {...data}>
      {children}
    </button>
  )
}

/**
 * The rows' hairlines (a row after a row), one rule for the page. The row's top corners go square under a hairline, so
 * the line stays straight instead of curling down the row's rounded sides (it read as a box).
 */
export const rowCss = `.mg-h4-card { border: 0; padding: 10px; border-radius: 14px; background: ${surface.row}; color: ${color.text}; transition: background-color .12s; } .mg-h4-card:hover { background: ${surface.rowHover}; } .mg-h4-card:focus-visible { outline: 2px solid ${color.text}; outline-offset: 2px; } .mg-h4-list > .mg-h4-row + .mg-h4-row { box-shadow: 0 -1px 0 ${hair}; border-top-left-radius: 0 !important; border-top-right-radius: 0 !important; } .mg-h4-list > .mg-h4-row:hover + .mg-h4-row, .mg-h4-list > .mg-h4-row:hover { box-shadow: none; }`

/** A rail row: one line, a name and a quiet value. */
export function RailRow({ icon: I, children, right, onClick, label, tall }: { icon?: ReactNode; children: ReactNode; right?: ReactNode; onClick?: () => void; label?: string; tall?: boolean }): ReactNode {
  const lead = I ?? null
  const inner = (
    <>
      {lead}
      <span className="min-w-0 flex-1 truncate text-left" title={typeof children === 'string' ? children : undefined} style={{ fontWeight: 520, color: color.text }}>
        {children}
      </span>
      {right}
    </>
  )
  const s: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: tall ? 48 : 33, fontSize: 13.5, width: '100%' }
  return onClick ? (
    <button type="button" aria-label={label} onClick={onClick} className="mg-h4-row cursor-pointer rounded-[6px] outline-offset-2 focus-visible:outline-2" style={{ ...s, outlineColor: color.text }}>
      {inner}
    </button>
  ) : (
    <div className="mg-h4-row" style={s}>
      {inner}
    </div>
  )
}

export const muted: CSSProperties = { color: color.label, fontSize: T.meta, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }

/** The week: seven plain bars, today in ink, the others a quiet gray, a value over each day that has one. */
export function WeekChart({ bars, unit }: { bars: WeekBar[]; unit: string }): ReactNode {
  const W = 284
  const H = 96
  const base = 70
  const top = 16
  const bw = 26
  const gap = (W - 7 * bw) / 6
  const max = Math.max(1, ...bars.map((b) => b.value))
  return (
    <svg role="img" aria-label={`This week: ${bars.map((b) => `${b.name} ${b.value} ${unit}`).join(', ')}`} viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" style={{ maxWidth: W }}>
      <path d={`M0 ${base}H${W}`} stroke={surface.border} />
      {bars.map((b, i) => {
        const x = i * (bw + gap)
        const h = (b.value / max) * (base - top)
        return (
          <g key={i}>
            {b.value > 0 ? (
              <path d={`M${x} ${base}V${base - h + 3}a3 3 0 0 1 3-3h${bw - 6}a3 3 0 0 1 3 3V${base}z`} fill={b.today ? color.text : fill.ring} />
            ) : (
              <rect x={x} y={base - 2} width={bw} height={2} fill={fill.track} />
            )}
            {b.value > 0 && (
              <text x={x + bw / 2} y={base - h - 5} textAnchor="middle" style={{ fontSize: 11.5, fontWeight: b.today ? 600 : 550, fill: b.today ? color.text : color.label }}>
                {b.value}
              </text>
            )}
            <text x={x + bw / 2} y={base + 17} textAnchor="middle" style={{ fontSize: 11.5, fontWeight: b.today ? 600 : 400, fill: b.today ? color.text : color.label }}>
              {b.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** A cover's kind as one of the plans' pictures (plans/Thumb). */
const COVER_ART: Record<CoverKind, Art> = { code: 'code', nb: 'plot', plot: 'plot', table: 'table', term: 'terminal', net: 'network', mug: 'mug', cad: 'plate' }

/**
 * A cover: the same colored scene the plans use (plans/Thumb, Dec 6), so a lesson looks the same on Home as in the
 * Library. `seed` (a plan id) picks its pastel; without one, the kind's own.
 */
export function Cover({ kind, width, radius = 8, seed, lesson }: { kind: CoverKind; width: number | string; radius?: number; seed?: string; lesson?: string | null }): ReactNode {
  return <Thumb art={COVER_ART[kind]} seed={seed} lesson={lesson} w={width} radius={radius} />
}

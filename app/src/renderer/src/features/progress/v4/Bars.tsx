/**
 * Feature: progress. The v4 page's bar charts: today (or this week) in ink, the rest gray, the value over a bar.
 *
 * No dashed guide line (MIC-105, Eyuel's test Nov 28: "15 min" sat on today's "13", and when a bar passed the line its
 * label had nowhere to go). The values over the bars already say how much; the line only added a second number to
 * read and the overlaps. Its own file, so test/progressChart.test.ts renders it in node.
 */
import type { ReactNode } from 'react'
import { color, fill } from '../../../core/theme'
import { weeksTitle, type Bar } from './model'

export const CHART_W = 684

/** Where each bar sits and which values show: the daily chart labels every day, the weekly one Now and its peak. */
export function barLayout(bars: Bar[], weekly: boolean, height: number, empty = false, width = CHART_W) {
  const base = height - 30
  const top = 18
  const max = Math.max(...bars.map((b) => b.value), 0)
  const scale = Math.max(max, 1) * 1.08
  // Narrower than the page's chart (a layout option's band): bars narrow with it, text keeps its size.
  const bw = Math.round(((weekly ? 40 : 60) * Math.min(width, CHART_W)) / CHART_W)
  const gap = bars.length > 1 ? (width - bars.length * bw) / (bars.length - 1) : 0
  const peak = bars.reduce((p, b, i) => (b.value > bars[p].value ? i : p), 0)
  return bars.map((b, i) => {
    const h = (b.value / scale) * (base - top)
    return {
      bar: b,
      x: i * (bw + gap),
      w: bw,
      h,
      base,
      value: !empty && !b.future && b.value > 0 && (!weekly || b.now || i === peak)
    }
  })
}

export function Bars({ bars, minutes, weekly, height, empty, width = CHART_W }: { bars: Bar[]; minutes: boolean; weekly: boolean; height: number; empty?: boolean; width?: number }): ReactNode {
  const unit = minutes ? 'minutes' : 'steps'
  const marks = barLayout(bars, weekly, height, empty, width)
  const base = height - 30
  return (
    <svg
      role="img"
      aria-label={weekly ? weeksTitle(bars, unit).label : `This week, ${unit} a day`}
      viewBox={`0 0 ${width} ${height}`}
      className="block h-auto w-full"
      style={{ overflow: 'visible' }}
    >
      <path d={`M0 ${base}H${width}`} stroke={fill.track} />
      {marks.map(({ bar: b, x, w, h, value }) => {
        // A week still to come (the chart starts at the learner's first week): an empty slot, nothing drawn.
        if (b.future) return <g key={b.key} data-future />
        return (
          <g key={b.key}>
            <title>{`${b.label || b.key}: ${b.value} ${unit}`}</title>
            {b.value > 0 ? (
              <path d={`M${x} ${base}V${base - h + 4}a4 4 0 0 1 4-4h${w - 8}a4 4 0 0 1 4 4V${base}z`} style={{ fill: b.now ? color.text : fill.ring }} />
            ) : (
              <rect x={x} y={base - 2} width={w} height={2} style={{ fill: fill.track }} />
            )}
            {value && (
              <text
                x={x + w / 2}
                y={base - h - 7}
                textAnchor="middle"
                style={{
                  fontSize: 11.5,
                  fontWeight: b.now ? 600 : 550,
                  fill: b.now ? color.text : color.label
                }}
              >
                {b.value}
              </text>
            )}
            {b.label && (
              <text
                x={x + w / 2}
                y={base + 18}
                textAnchor="middle"
                style={{
                  fontSize: 11.5,
                  fontWeight: b.now ? 600 : 400,
                  fill: b.now ? color.text : color.label
                }}
              >
                {b.label}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

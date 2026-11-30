/**
 * Feature: voice-ask. bon's voice bubble (drawn inside bon's own bubble by features/buddy Companion.tsx, so it rides
 * with bon and its perch planning). One fixed-size row, so the bubble never changes size while words come in:
 *
 *   listening   seven bars that move with the mic level (bubbleState.ts levels; transform only), then the words on ONE line,
 *               newest in view (the line is truncated from the left)
 *   thinking    the bars rest low and drift slowly; "Thinking"
 *   answered    a small arrow toward the right-side panel; "My answer is on the right"
 *   error       the line alone, in the label color
 *
 * No hue of its own: the bars take bon's stroke color (passed in by Companion, as its listening bars do), the words the
 * theme's text color. No glow, no gradient. With reduced motion nothing drifts; the bars still show the level.
 */
import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { color } from '../../core/theme'
import { barHeights, bubbleLine, LEVELS, QUIET, useVoiceBubble, type BubbleState } from './bubbleState'
import './voice.css'

/** The row's size: the bubble's text width in Companion (BUBBLE.maxText) and one line. */
export const VOICE_W = 236
const BAR_MAX = 16

/** Beside bon in the overlay (features/buddy Companion.tsx): this window's hold (bubbleState.ts). */
export function VoiceBubble({ tint, measure = false }: { tint: string; measure?: boolean }): ReactNode {
  const phase = useVoiceBubble((s) => s.phase)
  const words = useVoiceBubble((s) => s.words)
  const error = useVoiceBubble((s) => s.error)
  const levels = useVoiceBubble((s) => s.levels)
  return <VoiceBubbleView tint={tint} measure={measure} phase={phase} words={words} error={error} levels={levels} />
}

/** The look alone, for any hold's state (the dashboard's bon row passes its own, Dashboard.tsx). */
export function VoiceBubbleView({ tint, measure = false, phase, words, error, levels }: { tint: string; measure?: boolean } & Pick<BubbleState, 'phase' | 'words' | 'error' | 'levels'>): ReactNode {
  const line = bubbleLine({ phase, words, error })
  const heights = barHeights(measure || phase !== 'listening' ? QUIET : levels, 3, BAR_MAX)
  return (
    <span
      data-voice-bubble={measure ? undefined : phase}
      {...(measure ? {} : error ? { 'data-voice-error': error } : {})}
      role={measure ? undefined : 'status'}
      aria-live={measure ? undefined : 'polite'}
      className="flex items-center gap-[10px] whitespace-nowrap"
      style={{ width: VOICE_W }}
    >
      {(phase === 'listening' || phase === 'thinking') && (
        <span aria-hidden className="va-bars" data-drift={phase === 'thinking' || undefined} style={{ color: tint, height: BAR_MAX }}>
          {Array.from({ length: LEVELS }, (_, i) => (
            <i key={i} style={{ transform: `scaleY(${(heights[i] ?? 3) / BAR_MAX})` }} />
          ))}
        </span>
      )}
      {phase === 'answered' && <ArrowRight aria-hidden size={14} strokeWidth={2} style={{ color: tint, flexShrink: 0 }} />}
      {/* Newest words stay in view: laid out right to left so the ellipsis lands on the left; the text reads left to right. */}
      <span
        data-voice-line
        className="block min-w-0 flex-1 overflow-hidden"
        style={{ direction: 'rtl', textAlign: 'left', textOverflow: 'ellipsis', color: line.quiet ? color.label : color.text }}
      >
        <span style={{ direction: 'ltr', unicodeBidi: 'embed' }}>{line.text}</span>
      </span>
    </span>
  )
}

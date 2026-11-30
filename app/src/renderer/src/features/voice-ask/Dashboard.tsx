/**
 * Feature: voice-ask. bon on the dashboard (Home, above the ask field; BON-COACH-SPEC D3's proposed spot), only while
 * Settings > Talk to bon is on. Off: nothing renders and nothing runs, so Home is exactly as before.
 *
 *   bon       its own character (the learner's level and colors), listening or thinking with the hold
 *   the line  at rest, "Ask bon about what you're learning." with "or hold ⌃⌥" (the keycap from bridge.platform.keys);
 *             during a hold, the same live voice bubble as beside bon (Bubble.tsx): bars from the mic, the words
 *   Talk to bon  press and hold to talk, or click to start and click again to send (home.ts talk)
 *   the answer   under the row: the title, the question quoted, 1-4 lines, Simpler and More, Try again
 *
 * Neutral chrome on the page's own surface (fill.chip), theme tokens only, no hue: the one primary stays Continue's.
 */
import { Mic, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { bridge } from '../../bridge'
import { color, fill, type2 } from '../../core/theme'
import { OptionButton, QuietButton, Spinner } from '../../core/ui/atoms'
import { Keycap } from '../../core/ui/Keycap'
import { Character, type Mood } from '../buddy/Character'
import { usePtt } from '../ptt/store'
import { VoiceBubbleView } from './Bubble'
import { againHome, closeHomeAnswer, mountHome, talk, useHomeTalk, type HomeAnswer } from './home'

const ERROR_LINE: Record<NonNullable<HomeAnswer['error']>, string> = {
  failed: "Couldn't reach Claude just now.",
  cap: "That's a lot of questions. Try again soon.",
  offline: "miyagi isn't connected yet."
}

export function DashboardBon(): ReactNode {
  const on = usePtt((s) => s.voiceAsk)
  if (!on || bridge.platform.os !== 'mac') return null
  return <Row />
}

function Row(): ReactNode {
  useEffect(() => mountHome(), [])
  const listening = useHomeTalk((s) => s.button.mode !== 'idle')
  // Esc anywhere in this window while the button listens: cancel (the button need not have focus).
  useEffect(() => {
    if (!listening || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) talk('stop')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [listening])
  const phase = useHomeTalk((s) => s.phase)
  const words = useHomeTalk((s) => s.words)
  const error = useHomeTalk((s) => s.error)
  const levels = useHomeTalk((s) => s.levels)
  const answer = useHomeTalk((s) => s.answer)
  const button = useHomeTalk((s) => s.button)
  const mood: Mood = phase === 'listening' ? 'listening' : phase === 'thinking' ? 'thinking' : answer?.lines && !answer.pending ? 'happy' : 'calm'
  const live = phase !== 'idle'
  const label = button.mode === 'clicked' ? 'Send' : phase === 'listening' ? 'Listening' : 'Talk to bon'
  return (
    <section data-voice-home={phase} aria-label="Talk to bon" className="flex flex-col" style={{ gap: 12, paddingBottom: 16 }}>
      <div className="flex min-w-0 items-center" style={{ gap: 14 }}>
        <span aria-hidden className="shrink-0" style={{ width: 44, height: 44 }}>
          <Character size={44} mood={mood} talking={phase === 'listening'} />
        </span>
        <div className="min-w-0 flex-1">
          {live ? (
            <div
              data-voice-home-bubble
              className="inline-flex max-w-full items-center rounded-full"
              style={{ padding: '8px 14px', background: fill.chip, boxShadow: `inset 0 0 0 1px ${fill.chipBorder}`, fontSize: type2.sm, fontWeight: 500 }}
            >
              <VoiceBubbleView tint={color.text} phase={phase} words={words} error={error} levels={levels} />
            </div>
          ) : (
            <div className="flex min-w-0 flex-col" style={{ gap: 3 }}>
              <span style={{ fontSize: type2.md, color: color.text, fontWeight: 500 }}>Ask bon about what you're learning.</span>
              <span className="flex items-center gap-[6px]" style={{ fontSize: type2.xs, color: color.label }}>
                or hold <Keycap k="ptt" size="sm" />
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          data-voice-home-talk={button.mode}
          aria-pressed={button.mode !== 'idle'}
          disabled={phase === 'thinking'}
          className="mg-press flex shrink-0 cursor-pointer items-center gap-[7px] rounded-full disabled:cursor-default"
          style={{ height: 32, padding: '0 14px', background: fill.chip, boxShadow: `inset 0 0 0 1px ${fill.chipBorder}`, color: fill.chipText, fontSize: type2.sm, fontWeight: 500, opacity: phase === 'thinking' ? 0.55 : 1 }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture?.(e.pointerId)
            talk('down')
          }}
          onPointerUp={() => talk('up')}
          onPointerCancel={() => talk('stop')}
          onKeyDown={(e) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
              e.preventDefault()
              talk('down')
            }
          }}
          onKeyUp={(e) => {
            if (e.key === ' ' || e.key === 'Enter') talk('up')
          }}
        >
          <Mic aria-hidden size={14} strokeWidth={2} />
          {label}
        </button>
      </div>
      {answer?.shown && <Answer a={answer} />}
    </section>
  )
}

function Answer({ a }: { a: HomeAnswer }): ReactNode {
  return (
    <div data-voice-home-answer className="flex flex-col" style={{ gap: 8, paddingLeft: 58 }}>
      <div className="flex min-w-0 items-center gap-[8px]">
        <span className="min-w-0 flex-1 truncate" style={{ fontSize: type2.md, fontWeight: 600, color: color.text }}>
          {a.title || 'bon'}
        </span>
        <button
          type="button"
          aria-label="Close"
          data-voice-home-close
          className="mg-press grid h-[24px] w-[24px] shrink-0 cursor-pointer place-items-center rounded-full"
          style={{ background: fill.chip, color: color.label }}
          onClick={closeHomeAnswer}
        >
          <X size={13} strokeWidth={2} />
        </button>
      </div>
      <div className="truncate" style={{ fontSize: type2.sm, color: color.label }}>{`“${a.question}”`}</div>
      {a.error ? (
        <div data-voice-home-error={a.error} className="flex items-center gap-[12px]" style={{ fontSize: type2.sm, color: color.label }}>
          <span>{ERROR_LINE[a.error]}</span>
          {a.error === 'failed' && <QuietButton label="Try again" onClick={() => againHome(a.style)} />}
        </div>
      ) : a.pending && !a.lines ? (
        <div className="flex items-center gap-[8px]" style={{ fontSize: type2.sm, color: color.label }}>
          <Spinner size={13} />
          Thinking
        </div>
      ) : (
        <div data-voice-home-lines className="flex flex-col gap-[6px]" style={{ fontSize: type2.md, lineHeight: '20px', color: color.text, opacity: a.pending ? 0.5 : 1 }}>
          {(a.lines ?? []).map((line, i) => (
            <p key={i} className="m-0">
              {line}
            </p>
          ))}
        </div>
      )}
      {!a.error && a.lines && (
        <div className="flex items-center gap-[8px]">
          <OptionButton action="explain" label="Simpler" busy={a.pending && a.style === 'simpler'} onClick={() => againHome('simpler')} />
          <OptionButton action="explain" label="More" busy={a.pending && a.style === 'more'} onClick={() => againHome('more')} />
        </div>
      )}
    </div>
  )
}

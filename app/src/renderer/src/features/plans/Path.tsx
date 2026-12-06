/**
 * Feature: plans. A plan's lessons as a path (the founder, Dec 6: "emulate Duolingo... really hard to navigate right
 * now... a lot of writing"): one big round node per lesson, winding down the page, then the project at the end.
 *
 *   passed    green with a check (green still only means passed)
 *   current   white, a little bigger, with a "Start" or "Continue" tag over it: the one thing to press
 *   later     a quiet disc with its number
 *
 * Each node says only the lesson's title and its minutes. A click opens the lesson card (features/lesson-card), which
 * holds the rest (what passes it, the skills it grows, Start). Nodes are real buttons: Tab moves along the path, Enter
 * opens. The press sinks the node onto its lip, the way a physical key does; no glow, no bounce.
 */
import { Check, Flag, Play } from 'lucide-react'
import { motion, type MotionProps } from 'motion/react'
import type { CSSProperties, ReactNode } from 'react'
import { enter, staggerDelay } from '../../core/ui/motion'
import { color, surface, type2 } from '../../core/theme'

export type PathLesson = { title: string; minutes?: number; passed: boolean }

/** Each stop pops in down the path, one after another (from .6, never from 0; a fade alone with Reduce Motion). */
const appear = (i: number): Pick<MotionProps, 'initial' | 'animate' | 'transition'> => ({ initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, transition: enter(0.08 + staggerDelay(i) * 1.5) })

/** How far each node sits from the middle, in px, repeating: a gentle S down the page. */
const SWAY = [0, 56, 84, 56, 0, -56, -84, -56]
const NODE = 68
const ROW = 112

export function LessonPath({ lessons, current, tag = 'Start', finale, onOpen, label }: { lessons: PathLesson[]; current: number | null; tag?: string; finale?: { title: string; line?: string }; onOpen: (i: number, el: HTMLElement) => void; label: string }): ReactNode {
  const rows = lessons.length + (finale ? 1 : 0)
  const x = (i: number): number => SWAY[i % SWAY.length]
  return (
    <nav aria-label={label} className="mg-path relative mx-auto" style={{ width: '100%', maxWidth: 560, height: rows * ROW + 24 }}>
      <PathStyle />
      {/* The trail between the nodes: a dotted hairline, behind them. */}
      <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" style={{ pointerEvents: 'none' }}>
        {Array.from({ length: rows - 1 }, (_, i) => (
          <line key={i} x1={`calc(50% + ${x(i)}px)`} y1={i * ROW + NODE / 2 + 12} x2={`calc(50% + ${x(i + 1)}px)`} y2={(i + 1) * ROW + NODE / 2 + 12} stroke={color.hairline} strokeWidth={3} strokeDasharray="1 9" strokeLinecap="round" />
        ))}
      </svg>
      {lessons.map((l, i) => {
        const state = l.passed ? 'passed' : i === current ? 'current' : 'later'
        return <Node key={`${i}-${l.title}`} index={i} lesson={l} state={state} sway={x(i)} tag={tag} onOpen={onOpen} />
      })}
      {finale && <Finale index={lessons.length} sway={x(lessons.length)} title={finale.title} line={finale.line} reached={current === null && lessons.every((l) => l.passed)} />}
    </nav>
  )
}

function Node({ index, lesson, state, sway, tag, onOpen }: { index: number; lesson: PathLesson; state: 'passed' | 'current' | 'later'; sway: number; tag: string; onOpen: (i: number, el: HTMLElement) => void }): ReactNode {
  const big = state === 'current'
  const size = big ? NODE + 8 : NODE
  const look: CSSProperties =
    state === 'passed'
      ? { background: color.green, color: color.onGreen, ['--lip' as string]: color.greenDeep }
      : state === 'current'
        ? { background: color.accent, color: color.onAccent, ['--lip' as string]: `color-mix(in srgb, ${color.accent} 62%, ${color.faint})` }
        : { background: surface.row, color: color.label, ['--lip' as string]: surface.border }
  // The label sits on the side away from the middle, so it never runs under the next node.
  const right = sway <= 0
  return (
    <motion.div className="absolute" style={{ top: index * ROW + 12 - (big ? 4 : 0), left: `calc(50% + ${sway}px - ${size / 2}px)`, width: size }} data-path-node={state} {...appear(index)}>
      {big && (
        <motion.span
          aria-hidden
          className="mg-path-tag absolute left-1/2 flex items-center"
          style={{ bottom: size + 14, x: '-50%' }}
          // A small hello once the path has landed: two hops, then still (no looping decoration).
          initial={{ y: 0 }}
          animate={{ y: [0, -7, 0, -3, 0] }}
          transition={{ duration: 0.9, ease: 'easeOut', delay: 0.35 + staggerDelay(index) * 1.5 }}
        >
          {tag}
        </motion.span>
      )}
      <button
        type="button"
        data-plan-lesson={String(index + 1)}
        aria-haspopup="dialog"
        aria-label={`Lesson ${index + 1}: ${lesson.title}${state === 'passed' ? ', passed' : state === 'current' ? ', up next' : ''}`}
        onClick={(e) => onOpen(index, e.currentTarget)}
        data-state={state}
        className="mg-path-node flex cursor-pointer items-center justify-center"
        style={{ width: size, height: size, ...look }}
      >
        {state === 'passed' ? <Check size={30} strokeWidth={3} /> : state === 'current' ? <Play size={28} strokeWidth={2.4} fill="currentColor" style={{ marginLeft: 3 }} /> : <span style={{ fontSize: type2.xl, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{index + 1}</span>}
      </button>
      <span
        className="absolute flex flex-col"
        style={{ top: size / 2, transform: 'translateY(-50%)', [right ? 'left' : 'right']: size + 16, width: 200, textAlign: right ? 'left' : 'right', pointerEvents: 'none' }}
      >
        <span style={{ fontSize: type2.body, lineHeight: '20px', fontWeight: 600, color: state === 'later' ? color.label : color.text, textWrap: 'balance' }}>{lesson.title}</span>
        {lesson.minutes !== undefined && <span style={{ fontSize: type2.sm, lineHeight: '18px', color: color.faint }}>{lesson.minutes} min</span>}
      </span>
    </motion.div>
  )
}

/** The project at the end of the path: a bigger square stop with a flag. */
function Finale({ index, sway, title, line, reached }: { index: number; sway: number; title: string; line?: string; reached: boolean }): ReactNode {
  const size = NODE + 12
  const right = sway <= 0
  return (
    <motion.div className="absolute" style={{ top: index * ROW + 6, left: `calc(50% + ${sway}px - ${size / 2}px)`, width: size }} data-path-node="finale" {...appear(index)}>
      <span
        aria-hidden
        className="flex items-center justify-center"
        style={{ width: size, height: size, borderRadius: 24, background: reached ? color.accent : surface.row, color: reached ? color.onAccent : color.label, boxShadow: reached ? undefined : `inset 0 0 0 2px ${surface.border}` }}
      >
        <Flag size={32} strokeWidth={2.2} />
      </span>
      <span className="absolute flex flex-col" style={{ top: size / 2, transform: 'translateY(-50%)', [right ? 'left' : 'right']: size + 16, width: 220, textAlign: right ? 'left' : 'right' }}>
        <span style={{ fontSize: type2.xs, lineHeight: '16px', fontWeight: 600, color: color.faint, letterSpacing: '.04em', textTransform: 'uppercase' }}>Project</span>
        <span style={{ fontSize: type2.body, lineHeight: '20px', fontWeight: 600, color: color.text, textWrap: 'balance' }}>{title}</span>
        {line && <span style={{ fontSize: type2.sm, lineHeight: '18px', color: color.faint }}>{line}</span>}
      </span>
    </motion.div>
  )
}

/** The nodes' press and focus (a lip under each node that the press sinks into), and the "Start" tag. */
function PathStyle(): ReactNode {
  return (
    <style>{`.mg-path-node{border:0;border-radius:999px;padding:0;box-shadow:0 6px 0 var(--lip);transform:translateY(0);transition:transform 90ms ease, box-shadow 90ms ease, filter 120ms ease}
.mg-path-node[data-state=later]{box-shadow:inset 0 0 0 2px ${surface.border},0 6px 0 var(--lip)}
.mg-path-node:hover{filter:brightness(1.06)}
.mg-path-node:active{transform:translateY(5px);box-shadow:0 1px 0 var(--lip)}
.mg-path-node[data-state=later]:active{box-shadow:inset 0 0 0 2px ${surface.border},0 1px 0 var(--lip)}
.mg-path-node:focus-visible{outline:3px solid ${color.text};outline-offset:4px}
.mg-path-tag{white-space:nowrap;height:30px;padding:0 12px;border-radius:10px;background:${color.accent};color:${color.onAccent};font-size:${type2.sm}px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.mg-path-tag::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:${color.accent}}
@media (prefers-reduced-motion: reduce){.mg-path-node{transition:none}}`}</style>
  )
}

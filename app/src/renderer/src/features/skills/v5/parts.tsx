/**
 * Feature: skills. The v5 page's small parts: the progress ring, the topic tile, the back link, and the skill path
 * (one round stop per skill, the Duolingo-style path the plan page uses, plans/Path.tsx, in its look).
 *
 *   ring      a thick ring that fills green with what's mastered (green still only means mastered), the count inside
 *   stop      mastered: green with a check · working on / next: white with a play, a little bigger, tagged
 *             · ready: a quiet disc with a play · locked: a quiet disc with a lock
 */
import { Check, ChevronLeft, Flag, Lock, Play } from 'lucide-react'
import { motion, type MotionProps } from 'motion/react'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { color, fill, surface, type2 } from '../../../core/theme'
import { enter, staggerDelay } from '../../../core/ui/motion'
import { liftCard } from '../../plans/Motion'
import { Thumb, artForId } from '../../plans/Thumb'
import type { SkillGraphNode } from '../model'
import type { SkillGroup } from './model'

/** A thick ring: the mastered share in green on a quiet track; the count (or a check, when it's all mastered) inside. */
export function Ring({ done, total, size = 56, stroke = 7 }: { done: number; total: number; size?: number; stroke?: number }): ReactNode {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const f = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0
  const all = total > 0 && done >= total
  return (
    <span role="img" aria-label={`${done} of ${total} mastered`} className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} data-skills-ring={all ? 'all' : String(done)}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={fill.track} strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color.green}
          strokeWidth={stroke}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - f) }}
          transition={enter(0.15)}
        />
      </svg>
      {all ? (
        <Check size={size * 0.38} strokeWidth={3} style={{ color: color.greenText }} aria-hidden />
      ) : (
        <span aria-hidden style={{ fontSize: size >= 56 ? type2.body : type2.sm, fontWeight: 700, color: color.text, fontVariantNumeric: 'tabular-nums' }}>
          {done}/{total}
        </span>
      )}
    </span>
  )
}

/** The picture of a topic: its plan's own when there is one. */
export function GroupThumb({ group, w, h, radius }: { group: SkillGroup; w: number | string; h?: number; radius?: number }): ReactNode {
  return <Thumb art={group.seed ? artForId(group.seed) : group.art} seed={group.seed} w={w} h={h} radius={radius} />
}

/** One topic: a big picture, its ring, its name, what's next. The whole tile is the button. */
export function GroupTile({ group, onOpen }: { group: SkillGroup; onOpen: () => void }): ReactNode {
  const all = group.total > 0 && group.mastered >= group.total
  const line = all ? 'All mastered' : group.next ? `Next: ${group.next.label}` : ''
  return (
    <motion.button
      type="button"
      data-skills-group={group.id}
      onClick={onOpen}
      aria-label={`${group.label}: ${group.mastered} of ${group.total} skills mastered. ${line}`}
      className="mg-lift group flex w-full cursor-pointer flex-col overflow-hidden text-left"
      style={{ padding: 0, border: 0, borderRadius: 16, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text }}
      {...liftCard}
    >
      <GroupThumb group={group} w="100%" radius={0} />
      <span className="flex flex-col" style={{ gap: 10, padding: '14px 16px 16px' }}>
        <span className="flex items-baseline justify-between" style={{ gap: 8 }}>
          <span style={{ fontSize: type2.lg, lineHeight: '22px', fontWeight: 650, letterSpacing: '-0.01em', textWrap: 'balance' }}>{group.label}</span>
          <span className="shrink-0" style={{ fontSize: type2.sm, fontWeight: 650, color: all ? color.greenText : color.label, fontVariantNumeric: 'tabular-nums' }}>
            {group.mastered}/{group.total}
          </span>
        </span>
        <SkillBar skills={group.skills} />
        {line && (
          <span className="truncate" style={{ fontSize: type2.sm, lineHeight: '18px', color: all ? color.greenText : color.label, fontWeight: all ? 600 : 400 }}>
            {line}
          </span>
        )}
      </span>
    </motion.button>
  )
}

/**
 * A topic broken into its skills: one segment each, in order. Green mastered, ink the one being worked on, a quiet
 * track for the rest. The segments fill in one after another when the tile appears.
 */
export function SkillBar({ skills, height = 8 }: { skills: SkillGraphNode[]; height?: number }): ReactNode {
  return (
    <span aria-hidden className="flex w-full" style={{ gap: skills.length > 14 ? 2 : 3 }} data-skills-bar={skills.length}>
      {skills.map((n, i) => {
        const bg = n.state === 'mastered' ? color.green : n.state === 'practicing' ? color.text : fill.track
        return (
          <motion.span
            key={n.id}
            className="block flex-1"
            style={{ height, borderRadius: height / 2, background: bg, transformOrigin: '0 50%' }}
            initial={n.state === 'locked' || n.state === 'ready' ? false : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={enter(0.12 + Math.min(i, 12) * 0.03)}
          />
        )
      })}
    </span>
  )
}

/** The way back, one level: "Skills", or the topic's name. */
export function BackLink({ label, onClick }: { label: string; onClick: () => void }): ReactNode {
  return (
    <button type="button" data-skills-back onClick={onClick} className="flex cursor-pointer items-center self-start" style={{ gap: 4, height: 32, padding: '0 10px 0 4px', marginLeft: -4, border: 0, borderRadius: 8, background: 'none', color: color.label, fontSize: type2.sm, fontWeight: 600 }}>
      <ChevronLeft size={16} strokeWidth={2.2} aria-hidden />
      {label}
    </button>
  )
}

// ---- the skill path -------------------------------------------------------------------------------------------------

export type StopState = 'mastered' | 'current' | 'ready' | 'locked'
export const stopState = (n: SkillGraphNode, current: boolean): StopState => (n.state === 'mastered' ? 'mastered' : current ? 'current' : n.state === 'locked' ? 'locked' : 'ready')

const appear = (i: number): Pick<MotionProps, 'initial' | 'animate' | 'transition'> => ({ initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, transition: enter(0.08 + staggerDelay(i) * 1.5) })
const SWAY = [0, 56, 84, 56, 0, -56, -84, -56]
const NODE = 68
const ROW = 124

/**
 * A topic's skills as a path down the page, the project (if any) at the end. A stop opens the skill's page; the one
 * to do now is white and tagged ("Continue" / "Start").
 */
export function SkillPath({ skills, current, tag, project, onOpen, label }: { skills: SkillGraphNode[]; current?: string; tag: string; project?: SkillGraphNode; onOpen: (id: string) => void; label: string }): ReactNode {
  const rows = skills.length + (project ? 1 : 0)
  const x = (i: number): number => SWAY[i % SWAY.length]
  // A long topic: bring the stop to press into view when the page opens (it can sit below the fold).
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current?.querySelector('[data-skills-stop="current"]')
    if (!el || typeof el.getBoundingClientRect !== 'function') return
    const r = el.getBoundingClientRect()
    if (r.bottom > innerHeight - 40) (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [current])
  return (
    <nav ref={ref} aria-label={label} className="relative mx-auto" style={{ width: '100%', maxWidth: 560, height: rows * ROW + 24 }}>
      <StopStyle />
      <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" style={{ pointerEvents: 'none' }}>
        {Array.from({ length: Math.max(0, rows - 1) }, (_, i) => (
          <line key={i} x1={`calc(50% + ${x(i)}px)`} y1={i * ROW + NODE / 2 + 12} x2={`calc(50% + ${x(i + 1)}px)`} y2={(i + 1) * ROW + NODE / 2 + 12} stroke={color.hairline} strokeWidth={3} strokeDasharray="1 9" strokeLinecap="round" />
        ))}
      </svg>
      {skills.map((n, i) => (
        <Stop key={n.id} index={i} n={n} state={stopState(n, n.id === current)} sway={x(i)} tag={tag} onOpen={onOpen} />
      ))}
      {project && <ProjectStop index={skills.length} sway={x(skills.length)} n={project} onOpen={onOpen} />}
    </nav>
  )
}

function Stop({ index, n, state, sway, tag, onOpen }: { index: number; n: SkillGraphNode; state: StopState; sway: number; tag: string; onOpen: (id: string) => void }): ReactNode {
  const big = state === 'current'
  const size = big ? NODE + 8 : NODE
  const look: CSSProperties =
    state === 'mastered'
      ? { background: color.green, color: color.onGreen, ['--lip' as string]: color.greenDeep }
      : state === 'current'
        ? { background: color.accent, color: color.onAccent, ['--lip' as string]: `color-mix(in srgb, ${color.accent} 62%, ${color.faint})` }
        : { background: surface.row, color: state === 'locked' ? color.faint : color.text, ['--lip' as string]: surface.border }
  const right = sway <= 0
  const sub = state === 'mastered' ? (n.review ? 'Time to practice' : 'Mastered') : state === 'locked' ? 'Locked' : n.state === 'practicing' ? (n.evidence ? `${n.evidence.done} of ${n.evidence.total} steps` : 'Working on it') : 'Ready'
  return (
    <motion.div className="absolute" style={{ top: index * ROW + 12 - (big ? 4 : 0), left: `calc(50% + ${sway}px - ${size / 2}px)`, width: size }} data-skills-stop={state} {...appear(index)}>
      {big && (
        <motion.span aria-hidden className="mg-skill-tag absolute left-1/2 flex items-center" style={{ bottom: size + 14, x: '-50%' }} initial={{ y: 0 }} animate={{ y: [0, -7, 0, -3, 0] }} transition={{ duration: 0.9, ease: 'easeOut', delay: 0.35 + staggerDelay(index) * 1.5 }}>
          {tag}
        </motion.span>
      )}
      <button
        type="button"
        data-skill-card={n.id}
        data-state={state}
        aria-label={`${n.label}: ${sub}`}
        onClick={() => onOpen(n.id)}
        className="mg-skill-node flex cursor-pointer items-center justify-center"
        style={{ width: size, height: size, ...look }}
      >
        {state === 'mastered' ? <Check size={30} strokeWidth={3} /> : state === 'locked' ? <Lock size={24} strokeWidth={2.2} /> : <Play size={state === 'current' ? 28 : 24} strokeWidth={2.4} fill="currentColor" style={{ marginLeft: 3 }} />}
      </button>
      <span className="absolute flex flex-col" style={{ top: size / 2, transform: 'translateY(-50%)', [right ? 'left' : 'right']: size + 16, width: 200, textAlign: right ? 'left' : 'right', pointerEvents: 'none' }}>
        <span style={{ fontSize: type2.body, lineHeight: '20px', fontWeight: 600, color: state === 'locked' ? color.label : color.text, textWrap: 'balance' }}>{n.label}</span>
        <span style={{ fontSize: type2.sm, lineHeight: '18px', color: state === 'mastered' && !n.review ? color.greenText : color.faint }}>{sub}</span>
      </span>
    </motion.div>
  )
}

function ProjectStop({ index, sway, n, onOpen }: { index: number; sway: number; n: SkillGraphNode; onOpen: (id: string) => void }): ReactNode {
  const size = NODE + 12
  const right = sway <= 0
  const done = n.state === 'mastered'
  return (
    <motion.div className="absolute" style={{ top: index * ROW + 6, left: `calc(50% + ${sway}px - ${size / 2}px)`, width: size }} data-skills-stop="project" {...appear(index)}>
      <button
        type="button"
        data-skill-card={n.id}
        onClick={() => onOpen(n.id)}
        aria-label={`Project: ${n.label}`}
        className="flex cursor-pointer items-center justify-center"
        style={{ width: size, height: size, border: 0, borderRadius: 24, background: done ? color.green : surface.row, color: done ? color.onGreen : color.label, boxShadow: done ? undefined : `inset 0 0 0 2px ${surface.border}` }}
      >
        <Flag size={32} strokeWidth={2.2} />
      </button>
      <span className="absolute flex flex-col" style={{ top: size / 2, transform: 'translateY(-50%)', [right ? 'left' : 'right']: size + 16, width: 220, textAlign: right ? 'left' : 'right', pointerEvents: 'none' }}>
        <span style={{ fontSize: type2.xs, lineHeight: '16px', fontWeight: 600, color: color.faint, letterSpacing: '.04em', textTransform: 'uppercase' }}>Project</span>
        <span style={{ fontSize: type2.body, lineHeight: '20px', fontWeight: 600, color: color.text, textWrap: 'balance' }}>{n.label}</span>
      </span>
    </motion.div>
  )
}

function StopStyle(): ReactNode {
  return (
    <style>{`.mg-skill-node{border:0;border-radius:999px;padding:0;box-shadow:0 6px 0 var(--lip);transform:translateY(0);transition:transform 90ms ease, box-shadow 90ms ease, filter 120ms ease}
.mg-skill-node[data-state=ready],.mg-skill-node[data-state=locked]{box-shadow:inset 0 0 0 2px ${surface.border},0 6px 0 var(--lip)}
.mg-skill-node:hover{filter:brightness(1.06)}
.mg-skill-node:active{transform:translateY(5px);box-shadow:0 1px 0 var(--lip)}
.mg-skill-node:focus-visible{outline:3px solid ${color.text};outline-offset:4px}
.mg-skill-tag{white-space:nowrap;height:30px;padding:0 12px;border-radius:10px;background:${color.accent};color:${color.onAccent};font-size:${type2.sm}px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.mg-skill-tag::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:${color.accent}}
@media (prefers-reduced-motion: reduce){.mg-skill-node{transition:none}}`}</style>
  )
}

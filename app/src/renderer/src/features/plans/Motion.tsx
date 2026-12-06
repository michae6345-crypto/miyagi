/**
 * Feature: plans. The library pages' motion (the founder, Dec 6: "more animations, make the UI feel fresh"), on the
 * house vocabulary in core/ui/motion (one spring, 6 px rises, 35 ms stagger, transform and opacity only):
 *
 *   Page      a page rises into place when you open it (Home, Library, Browse plans, a plan, an app)
 *   Shelf     a grid whose cards arrive one after another
 *   liftCard  a card lifts 4 px on hover and dips on press (its picture zooms a little: motion.css)
 *   GrowBar   a progress bar that fills from the left when it appears (scaleX, so it stays a transform)
 *
 * Reduce Motion: MotionConfig reducedMotion="user" (main.tsx) keeps the fades and drops the travel and the scale.
 */
import { motion, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import { Children, type CSSProperties, type ReactNode } from 'react'
import { color, fill, radius2 } from '../../core/theme'
import { enter, press, riseIn, riseItem, spring, staggerList } from '../../core/ui/motion'
import './motion.css'

/** A page's root: it rises in on mount. */
export function Page({ children, ...rest }: HTMLMotionProps<'div'>): ReactNode {
  const reduce = useReducedMotion()
  return (
    <motion.div {...riseIn} initial={reduce ? { opacity: 0 } : riseIn.initial} {...rest}>
      {children}
    </motion.div>
  )
}

/** Cards in a grid that arrive one after another (the first eight; the rest with the eighth). */
export function Shelf({ children, style, className = 'grid' }: { children: ReactNode; style?: CSSProperties; className?: string }): ReactNode {
  return (
    <motion.div className={className} style={style} variants={staggerList} initial="hidden" animate="shown">
      {Children.map(children, (c) => (c == null || c === false ? c : <motion.div variants={riseItem} className="min-w-0">{c}</motion.div>))}
    </motion.div>
  )
}

/** Spread on a motion.button card: lift on hover, dip on press, on the house spring. */
export const liftCard = { whileHover: { y: -4 }, whileTap: { scale: press.scaleLarge }, transition: spring } as const

/** A thick progress bar that fills when it appears. `fraction` 0..1. */
export function GrowBar({ fraction, height = 10, maxWidth, tint = color.text, label }: { fraction: number; height?: number; maxWidth?: number; tint?: string; label?: string }): ReactNode {
  const f = Math.max(0, Math.min(1, fraction))
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="relative block flex-1 overflow-hidden" style={{ height, maxWidth, borderRadius: radius2.round, background: fill.track }}>
      <motion.span className="absolute inset-0 block" style={{ borderRadius: radius2.round, background: tint, transformOrigin: '0 50%' }} initial={{ scaleX: 0 }} animate={{ scaleX: f }} transition={enter(0.12)} />
    </span>
  )
}

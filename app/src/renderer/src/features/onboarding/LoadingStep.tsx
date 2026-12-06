/**
 * Feature: onboarding. A short "getting things ready" screen between two steps, so the next screen never snaps in
 * the instant a button is pressed (the founder, Dec 6: "we don't want it to instantly open, a tad of delay").
 *
 *   <LoadingStep title="Setting up miyagi for you" lines={['Picking your first lesson', …]} onDone={next} />
 *
 * It stays up for at least `minMs` (default 1600) AND until `until` settles (real work, e.g. a save), whichever is
 * later, then calls onDone once. Lines appear one by one across that time, each with a neutral check (never green:
 * green only means a step passed). A thin ink bar fills under the title. Reduced motion: no fill, the bar and lines
 * fade in. Same centered page as every setup screen (v4.tsx SetupPage).
 *
 * Reusable anywhere in the first run: pass your own title, lines and minMs. Keep minMs between 900 and 2200: long
 * enough to read as "working", never long enough to feel slow.
 */
import { Check } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { color, fill, radius2, v4type } from '../../core/theme'
import { MiyagiMark } from '../../core/ui/Mark'
import { ease, fade } from '../../core/ui/motion'
import { FLOW_TOP, Rise, SetupPage, SetupTitle } from './v4'

export const LOADING_MIN_MS = 1600

export function LoadingStep({
  title,
  lede,
  lines = [],
  minMs = LOADING_MIN_MS,
  until,
  onDone,
  chrome = 'flow'
}: {
  title: string
  lede?: string
  lines?: readonly string[]
  minMs?: number
  /** Real work to wait for as well (a save); a rejection still moves on. */
  until?: Promise<unknown>
  onDone: () => void
  chrome?: 'window' | 'flow'
}): ReactNode {
  const reduce = useReducedMotion() ?? false
  const [shown, setShown] = useState(0)
  const done = useRef(onDone)
  done.current = onDone

  // Wait for both the minimum and the work, then hand over once.
  useEffect(() => {
    let live = true
    const wait = new Promise<void>((r) => setTimeout(r, minMs))
    void Promise.all([wait, Promise.resolve(until).catch(() => undefined)]).then(() => {
      if (live) done.current()
    })
    return () => {
      live = false
    }
  }, [minMs, until])

  // Lines come in evenly across the first ~80% of the wait.
  useEffect(() => {
    if (!lines.length) return
    const each = (minMs * 0.8) / lines.length
    const timers = lines.map((_, i) => setTimeout(() => setShown(i + 1), Math.round(each * i + each * 0.4)))
    return () => timers.forEach(clearTimeout)
  }, [lines, minMs])

  return (
    <div data-onb-chrome={chrome} data-onb-loading className="flex h-full w-full flex-col">
      {chrome === 'window' && <header data-drag className="mg-flow-head mg-lights-pad shrink-0" />}
      <div className="relative min-h-0 flex-1">
        <SetupPage view="loading" top={chrome === 'flow' ? FLOW_TOP : undefined} labelledBy="onb-loading-title">
          <Rise className="flex justify-center" style={{ marginBottom: 16 }}>
            <motion.div animate={reduce ? { opacity: [0.7, 1, 0.7] } : { y: [0, -4, 0] }} transition={{ duration: 1.6, ease: ease.inOut, repeat: Infinity }}>
              <MiyagiMark size={48} />
            </motion.div>
          </Rise>
          <SetupTitle id="onb-loading-title" title={title} lede={lede} />
          <Rise style={{ marginTop: 20 }}>
            <div role="progressbar" aria-label={title} aria-busy className="relative h-[6px] w-full overflow-hidden" style={{ borderRadius: radius2.round, background: fill.trackSoft }}>
              <motion.span
                className="absolute inset-y-0 left-0 block w-full"
                style={{ borderRadius: radius2.round, background: color.text, originX: 0 }}
                initial={reduce ? { scaleX: 1, opacity: 0 } : { scaleX: 0.04 }}
                animate={reduce ? { scaleX: 1, opacity: 1 } : { scaleX: 1 }}
                transition={reduce ? fade.slow : { duration: minMs / 1000, ease: ease.out }}
              />
            </div>
          </Rise>
          {lines.length > 0 && (
            <Rise style={{ marginTop: 18 }}>
              <ul className="m-0 flex list-none flex-col items-center p-0" style={{ gap: 8 }} aria-live="polite">
                {lines.map((l, i) => (
                  <motion.li
                    key={l}
                    data-onb-loading-line={i < shown || undefined}
                    className="flex items-center"
                    style={{ ...v4type.body, gap: 8, color: color.text }}
                    initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                    animate={i < shown ? { opacity: 1, y: 0 } : { opacity: 0, y: reduce ? 0 : 4 }}
                    transition={fade.in}
                  >
                    <span aria-hidden className="grid place-items-center" style={{ width: 18, height: 18, borderRadius: radius2.round, background: fill.trackSoft }}>
                      <Check size={12} strokeWidth={3} />
                    </span>
                    {l}
                  </motion.li>
                ))}
              </ul>
            </Rise>
          )}
        </SetupPage>
      </div>
    </div>
  )
}

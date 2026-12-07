/**
 * Feature: drawer (v2, A1). The panel's header (Les-Anatomy "Collapse to pill" and "Step dots"): the tree and the
 * lowercase wordmark text, the lesson menu (Reset, Change lesson, End lesson), "Fit VS Code beside" (only while VS Code reaches under the panel, fitBeside.ts), the Hide button (every overlay, tester Eyuel Nov 25), the collapse button, the lesson's title with "Step N of M", then Back, the step dots and Next (MIC-157, MIC-158).
 */
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ChevronUp, EyeOff } from 'lucide-react'
import { useKey } from '../../../core/keys'
import { copy, font, radius2, surface, type2 } from '../../../core/theme'
import { pressMotion } from '../../../core/ui/motion'
import { MiyagiMark } from '../../../core/ui/Mark'
import { StepDots } from '../../../core/ui/StepDots'
import { Tip, tone } from './ui'
import { hideAllOverlays, hideTip } from '../hideOverlays'
import { useLesson } from '../../../core/lesson'
import { LessonMenu } from '../../library/LessonMenu'
import { FIT_LABEL, fitBeside, useFitOffered } from './fitBeside'
import type { StepNav } from './nav'

export function Header({
  lessonTitle,
  total,
  index,
  passed,
  skipped,
  onCollapse,
  nav,
  onBack,
  onNext
}: {
  lessonTitle: string
  total: number
  index: number
  passed: number[]
  skipped: number[]
  onCollapse: () => void
  /** Back / Next (nav.ts). Without it Back is off (the stage's bare header). */
  nav?: Pick<StepNav, 'canBack' | 'canForward'>
  onBack?: () => void
  onNext?: () => void
}): ReactNode {
  const n = Math.min(total, Math.max(1, index + 1))
  // The lesson menu (Nov 28, features/library/LessonMenu): Reset lesson, Change lesson, End lesson. The one in-lesson
  // place for it; it stays live in every panel state (Checking, Not yet, Step done, complete, paused under a card).
  const lessonId = useLesson((s) => s.lesson?.id)
  const fit = useFitOffered()
  return (
    <div data-part="panel-header" className="shrink-0">
      <div className="flex items-center gap-[8px]" style={{ padding: '12px 12px 0 20px' }}>
        <MiyagiMark size={20} />
        <span className="flex-1 truncate" style={{ fontFamily: font.brand, fontSize: type2.body, fontWeight: 600, letterSpacing: '-0.02em' }}>
          {copy.name}
        </span>
        {lessonId && <LessonMenu target={{ lessonId, title: lessonTitle, running: true, where: 'lesson' }} />}
        {fit && (
          <motion.button
            type="button"
            data-part="panel-fit-beside"
            className="mg-press shrink-0 cursor-pointer whitespace-nowrap"
            style={{ borderRadius: radius2.control, color: tone.label, fontSize: type2.xs, padding: '6px 8px' }}
            whileHover={{ color: tone.text }}
            {...pressMotion()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={fitBeside}
          >
            {FIT_LABEL}
          </motion.button>
        )}
        <Tip label={hideTip()}>
          <motion.button
            type="button"
            data-part="panel-hide"
            aria-label={hideTip()}
            className="mg-press grid h-[32px] w-[32px] shrink-0 cursor-pointer place-items-center"
            style={{ borderRadius: radius2.control, color: tone.label }}
            whileHover={{ color: tone.text }}
            {...pressMotion()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={hideAllOverlays}
          >
            <EyeOff size={16} strokeWidth={1.6} aria-hidden />
          </motion.button>
        </Tip>
        <Tip label="Collapse to the pill" k="dismiss">
          <motion.button
            type="button"
            data-part="panel-collapse"
            aria-label="Collapse to the pill"
            className="mg-press grid h-[32px] w-[32px] shrink-0 cursor-pointer place-items-center"
            style={{ borderRadius: radius2.control, color: tone.label }}
            whileHover={{ color: tone.text }}
            {...pressMotion()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCollapse}
          >
            <ChevronUp size={16} strokeWidth={1.6} aria-hidden />
          </motion.button>
        </Tip>
      </div>
      <div className="flex flex-col gap-[8px]" style={{ padding: '8px 20px 16px' }}>
        {(lessonTitle || total > 0) && (
          <div className="flex items-baseline gap-[12px]">
            <span className="min-w-0 flex-1 truncate" title={lessonTitle} style={{ fontSize: type2.xs, lineHeight: '16px', color: tone.label }}>
              {lessonTitle}
            </span>
            {total > 0 && (
              <span data-part="panel-step-count" className="shrink-0 whitespace-nowrap" style={{ fontSize: type2.xs, lineHeight: '16px', color: tone.label }}>
                Step {n} of {total}
              </span>
            )}
          </div>
        )}
        {total > 0 && (
          // Beta feedback Dec 6 (MIC-157, MIC-158): Back was a small item at the bottom of the panel and testers missed it.
          // It lives here now, beside the dots, as a real 32 px button; Next sits opposite it once the learner went back.
          <div data-part="panel-step-nav" className="flex items-center gap-[12px]">
            <Tip label="Previous step" k="back" side="top" align="start">
              <NavButton dir="back" onClick={onBack} disabled={!nav?.canBack} />
            </Tip>
            <div className="flex min-w-0 flex-1 justify-center">
              <StepDots total={total} current={index} passed={passed} skipped={skipped} />
            </div>
            {/* Always laid out, so the dots don't move when Next comes and goes. */}
            <div style={{ visibility: nav?.canForward ? 'visible' : 'hidden' }}>
              <Tip label="Next step you already reached" side="top">
                <NavButton dir="next" onClick={onNext} disabled={!nav?.canForward} />
              </Tip>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Back / Next: neutral chrome (never a pastel, never the white primary), 32 px tall, a chevron and the word. The keycap
 * stays in the tooltip and the aria label (bridge.platform.keys via useKey), never typed by hand.
 */
function NavButton({ dir, onClick, disabled }: { dir: 'back' | 'next'; onClick?: () => void; disabled?: boolean }): ReactNode {
  const key = useKey('back')
  const back = dir === 'back'
  const aria = back ? 'Back to the previous step' : 'Next step'
  return (
    <motion.button
      type="button"
      data-part={back ? 'panel-back' : 'panel-next'}
      data-key-button={back ? 'back' : undefined}
      aria-label={back && key ? `${aria} (${key})` : aria}
      disabled={disabled}
      className="mg-press flex h-[32px] min-w-[72px] shrink-0 cursor-pointer items-center justify-center gap-[4px] disabled:cursor-default"
      style={{
        padding: back ? '0 12px 0 8px' : '0 8px 0 12px',
        borderRadius: radius2.control,
        background: surface.row,
        boxShadow: `inset 0 0 0 1px ${surface.border}`,
        color: tone.text,
        fontSize: type2.sm,
        fontWeight: 500,
        opacity: disabled ? 0.4 : 1
      }}
      {...pressMotion(disabled)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={disabled ? undefined : onClick}
    >
      {back && <ChevronLeft size={16} strokeWidth={1.8} aria-hidden />}
      <span>{back ? 'Back' : 'Next'}</span>
      {!back && <ChevronRight size={16} strokeWidth={1.8} aria-hidden />}
    </motion.button>
  )
}

/**
 * Feature: drawer (v2, A1). The panel's header (Les-Anatomy "Collapse to pill" and "Step dots"): the tree and the
 * lowercase wordmark text, the lesson menu (Reset, Change lesson, End lesson), "Fit VS Code beside" (only while VS Code reaches under the panel, fitBeside.ts), the Hide button (every overlay, tester Eyuel Nov 25), the collapse button, the lesson's title, the step dots and "Step N of M".
 */
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { ChevronUp, EyeOff } from 'lucide-react'
import { copy, font, radius2, type2 } from '../../../core/theme'
import { pressMotion } from '../../../core/ui/motion'
import { MiyagiMark } from '../../../core/ui/Mark'
import { StepDots } from '../../../core/ui/StepDots'
import { Tip, tone } from './ui'
import { hideAllOverlays, hideTip } from '../hideOverlays'
import { useLesson } from '../../../core/lesson'
import { LessonMenu } from '../../library/LessonMenu'
import { FIT_LABEL, fitBeside, useFitOffered } from './fitBeside'

export function Header({
  lessonTitle,
  total,
  index,
  passed,
  skipped,
  onCollapse
}: {
  lessonTitle: string
  total: number
  index: number
  passed: number[]
  skipped: number[]
  onCollapse: () => void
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
        {lessonTitle && (
          <span className="truncate" title={lessonTitle} style={{ fontSize: type2.xs, lineHeight: '16px', color: tone.label }}>
            {lessonTitle}
          </span>
        )}
        {total > 0 && (
          <div className="flex items-center gap-[12px]">
            <StepDots total={total} current={index} passed={passed} skipped={skipped} />
            <span className="whitespace-nowrap" style={{ fontSize: type2.xs, color: tone.label }}>
              Step {n} of {total}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

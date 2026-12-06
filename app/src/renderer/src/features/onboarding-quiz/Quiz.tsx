/**
 * Feature: onboarding-quiz. The first run's few quick questions, one per screen (the founder, Dec 6; Duolingo's
 * opening questions as the model): a thin progress bar, a big title and one short line, a grid of big pastel tiles
 * (an icon and two or three words each), the ONE white primary Continue, and quiet Back and Skip under it. Nothing is
 * required: Skip moves on, Continue with nothing picked does too.
 *
 * Same page as every setup screen (onboarding v4.tsx SetupPage: one centered 480 column). Tiles are options, so they
 * are pastel (BRAND.md "Pastels for options"); a picked tile gets an ink ring and an ink check, never green (green
 * means passed). The progress bar is neutral (ink on its track). App answers are names only, no logos.
 *
 * Keys: Enter = Continue (unless focus is on a tile or a link), 1–8 toggles a tile, Esc is the flow's (Back to home
 * when the questions were reopened from Settings). Motion: questions slide 24 px on the house spring with a fade (like
 * Guided), tiles press to 0.97; reduced motion keeps the fades (MotionConfig in main.tsx). Transform and opacity only.
 */
import {
  Box,
  Briefcase,
  Brain,
  ChartColumn,
  Check,
  CodeXml,
  Cuboid,
  DraftingCompass,
  Footprints,
  Gamepad2,
  GraduationCap,
  Hammer,
  Heart,
  NotebookPen,
  PenTool,
  Rocket,
  Sheet,
  Sprout,
  Table2,
  type LucideIcon
} from 'lucide-react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { brand, color, fill, radius2, spring } from '../../core/theme'
import { PrimaryButton } from '../../core/ui/buttons'
import { fade, press, stagger as motionStagger } from '../../core/ui/motion'
import { Actions, BackLink, FLOW_TOP, Rise, SetupPage, SetupTitle, TextAction } from '../onboarding/v4'
import { clearQuestion, picked, QUESTIONS, toggle, type QuizOption, type TileTone } from './model'
import { finishQuiz, setAnswers, useQuiz } from './store'

const ICON: Record<string, LucideIcon> = {
  // what to learn
  code: CodeXml,
  data: ChartColumn,
  ai: Brain,
  '3d': Box,
  cad: DraftingCompass,
  sheets: Table2,
  design: PenTool,
  games: Gamepad2,
  // apps (neutral glyphs, never the app's mark)
  vscode: CodeXml,
  jupyter: NotebookPen,
  blender: Box,
  freecad: DraftingCompass,
  fusion: Cuboid,
  excel: Sheet,
  figma: PenTool,
  // how new
  new: Sprout,
  dabbled: Footprints,
  basics: Rocket,
  // why
  school: GraduationCap,
  work: Briefcase,
  project: Hammer,
  fun: Heart
}
/** The apps question reuses 'sheets' for Google Sheets: a sheet glyph there. */
const iconFor = (q: string, id: string): LucideIcon => (q === 'apps' && id === 'sheets' ? Sheet : (ICON[id] ?? Box))

const TILE: Record<TileTone, string> = {
  sky: brand.pastel.sky,
  lilac: brand.pastel.lilac,
  pink: brand.pastel.pink,
  seafoam: brand.pastel.seafoam,
  peach: brand.pastel.peachLight,
  sand: brand.pastel.sand
}

/** The picked ring and the check: ink in both appearances (the tile is always a light pastel). */
const INK = color.onPastel

function Tile({ q, option, on, wide, n, onTap }: { q: string; option: QuizOption; on: boolean; wide: boolean; n: number; onTap: () => void }): ReactNode {
  const I = iconFor(q, option.id)
  return (
    <motion.button
      type="button"
      data-quiz-tile={option.id}
      data-on={on || undefined}
      aria-pressed={on}
      aria-keyshortcuts={n <= 9 ? String(n) : undefined}
      className="relative flex cursor-pointer items-center text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
      style={{
        gap: 12,
        minHeight: wide ? 64 : 76,
        padding: wide ? '12px 16px' : '14px 14px',
        borderRadius: radius2.chip,
        border: 0,
        background: TILE[option.tone],
        color: INK,
        outlineColor: color.text,
        boxShadow: on ? `inset 0 0 0 3px ${INK}` : 'inset 0 0 0 1px rgba(20,20,20,.06)',
        transition: 'box-shadow 140ms ease'
      }}
      whileTap={{ scale: press.scale }}
      transition={spring}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onTap}
    >
      <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 38, height: 38, borderRadius: radius2.row, background: 'rgba(20,20,20,.08)' }}>
        <I size={20} strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1" style={{ fontSize: 15.5, lineHeight: '20px', fontWeight: 650 }}>
        {option.label}
      </span>
      <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 22, height: 22, borderRadius: radius2.round, background: on ? INK : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px rgba(20,20,20,.22)` }}>
        {on && <Check size={14} strokeWidth={3} style={{ color: TILE[option.tone] }} />}
      </span>
    </motion.button>
  )
}

/** The thin bar over the question: how far through, ink on its track (never green: nothing passed here). */
function Progress({ at, total }: { at: number; total: number }): ReactNode {
  return (
    <Rise style={{ marginBottom: 26 }} data={{ 'data-quiz-progress': `${at + 1}/${total}` }}>
      <div role="progressbar" aria-label="Questions" aria-valuemin={1} aria-valuemax={total} aria-valuenow={at + 1} className="relative h-[6px] w-full overflow-hidden" style={{ borderRadius: radius2.round, background: fill.trackSoft }}>
        <motion.span className="absolute inset-y-0 left-0 block w-full" style={{ borderRadius: radius2.round, background: color.text, originX: 0 }} initial={false} animate={{ scaleX: (at + 1) / total }} transition={spring} />
      </div>
    </Rise>
  )
}

type Slide = { d: number }
const slide: Variants = {
  hidden: ({ d }: Slide) => ({ opacity: 0, x: d * 24 }),
  shown: { opacity: 1, x: 0, transition: { x: spring, opacity: fade.in, staggerChildren: motionStagger.each } },
  exit: ({ d }: Slide) => ({ opacity: 0, x: d * -16, transition: fade.out })
}

/** ?quizStep=2 in the browser stage opens on that question (screenshots). */
function stageStep(): number {
  if (typeof location === 'undefined') return 0
  const n = Number(new URLSearchParams(location.search).get('quizStep'))
  return Number.isInteger(n) && n >= 1 && n <= QUESTIONS.length ? n - 1 : 0
}

export function Quiz({ chrome = 'flow', onDone }: { chrome?: 'window' | 'flow'; onDone: () => void }): ReactNode {
  const answers = useQuiz((s) => s.answers)
  const [at, setAt] = useState(stageStep)
  const [dir, setDir] = useState(1)
  const q = QUESTIONS[at]
  const chosen = picked(answers, q.id)
  const last = at === QUESTIONS.length - 1

  const next = useCallback(() => {
    if (last) {
      finishQuiz()
      onDone()
      return
    }
    setDir(1)
    setAt((i) => i + 1)
  }, [last, onDone])
  const skip = (): void => {
    setAnswers(clearQuestion(useQuiz.getState().answers, q.id))
    next()
  }
  const back = (): void => {
    setDir(-1)
    setAt((i) => Math.max(0, i - 1))
  }
  const tap = useCallback(
    (id: string) => {
      setAnswers(toggle(useQuiz.getState().answers, q.id, id))
    },
    [q.id]
  )

  // Enter = Continue; 1–9 taps a tile (a quick path for keyboard people).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
      const t = e.target as HTMLElement | null
      if (e.key === 'Enter') {
        if (t && t.closest('button, input, textarea, select, a')) return
        e.preventDefault()
        next()
        return
      }
      const n = Number(e.key)
      if (Number.isInteger(n) && n >= 1 && n <= q.options.length && !(t && t.closest('input, textarea'))) {
        e.preventDefault()
        tap(q.options[n - 1].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next, tap, q])

  // A single-answer question with three or four tiles reads best as one column of wide rows (Duolingo's level list).
  const wide = !q.multi
  return (
    <div data-onb-chrome={chrome} data-quiz={q.id} className="flex h-full w-full flex-col">
      {chrome === 'window' && <header data-drag className="mg-flow-head mg-lights-pad shrink-0" />}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AnimatePresence custom={{ d: dir }} initial={false} mode="popLayout">
          <motion.section key={q.id} custom={{ d: dir }} variants={slide} initial="hidden" animate="shown" exit="exit" className="absolute inset-0" aria-label={`Question ${at + 1} of ${QUESTIONS.length}`}>
            <SetupPage view="quiz" top={chrome === 'flow' ? FLOW_TOP : undefined} labelledBy="quiz-title">
              <Progress at={at} total={QUESTIONS.length} />
              <SetupTitle id="quiz-title" title={q.title} lede={q.lede} />
              <Rise style={{ marginTop: 24 }}>
                <div role="group" aria-labelledby="quiz-title" className={wide ? 'grid grid-cols-1 gap-[10px]' : 'grid grid-cols-2 gap-[10px]'}>
                  {q.options.map((o, i) => (
                    <Tile key={o.id} q={q.id} option={o} n={i + 1} wide={wide} on={chosen.includes(o.id)} onTap={() => tap(o.id)} />
                  ))}
                </div>
              </Rise>
              <Actions
                end={
                  <>
                    {at > 0 && (
                      <span data-quiz-back>
                        <BackLink onClick={back} />
                      </span>
                    )}
                    <span data-quiz-skip>
                      <TextAction label="Skip" onClick={skip} />
                    </span>
                  </>
                }
              >
                <span data-onb-primary data-quiz-continue>
                  <PrimaryButton size="lg" block label="Continue" onClick={next} />
                </span>
              </Actions>
            </SetupPage>
          </motion.section>
        </AnimatePresence>
      </div>
    </div>
  )
}

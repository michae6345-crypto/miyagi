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
  SquareTerminal,
  Table2,
  type LucideIcon
} from 'lucide-react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { brand, color, fill, radius2, spring } from '../../core/theme'
import { PrimaryButton } from '../../core/ui/buttons'
import { fade, press, stagger as motionStagger } from '../../core/ui/motion'
import { Actions, BackLink, FLOW_TOP, Rise, SetupPage, SetupTitle, TextAction } from '../onboarding/v4'
import { LoadingStep, LOADING_MIN_MS } from '../onboarding/LoadingStep'
import { PLANS } from '../plans/catalog'
import { AppLogo } from './Logo'
import { clearQuestion, loadingLines, picked, QUESTIONS, toggle, type QuizOption, type TileTone } from './model'
import { finishQuiz, setAnswers, useQuiz, useRecommendation } from './store'
import './quiz.css'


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
  terminal: SquareTerminal,
  onshape: Cuboid,
  solidworks: Cuboid,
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

/**
 * One answer. Three shapes, all compact so a question fits the first-run window (944 × 640) without scrolling:
 *   row    single-answer questions: one wide row per answer (Duolingo's level list)
 *   tile   two per row: an icon chip and the words
 *   app    three per row: the app's real logo on a white chip (Logo.tsx) and its name
 */
function Tile({ q, option, on, shape, n, onTap }: { q: string; option: QuizOption; on: boolean; shape: 'row' | 'tile' | 'app' | 'app4'; n: number; onTap: () => void }): ReactNode {
  const I = iconFor(q, option.id)
  if (shape === 'app4') return <StackTile option={option} on={on} n={n} onTap={onTap} icon={I} />
  const app = shape === 'app'
  const chip = app ? 30 : 32
  return (
    <motion.button
      type="button"
      data-quiz-tile={option.id}
      data-on={on || undefined}
      aria-pressed={on}
      aria-label={option.label}
      aria-keyshortcuts={n <= 9 ? String(n) : undefined}
      className="relative flex cursor-pointer items-center text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
      style={{
        gap: app ? 8 : 10,
        minHeight: app ? 52 : 54,
        padding: app ? '8px 8px 8px 9px' : '9px 12px 9px 10px',
        borderRadius: radius2.chip,
        border: 0,
        background: TILE[option.tone],
        color: INK,
        outlineColor: color.text,
        boxShadow: on ? `inset 0 0 0 2.5px ${INK}` : 'inset 0 0 0 1px rgba(20,20,20,.06)',
        transition: 'box-shadow 140ms ease'
      }}
      whileTap={{ scale: press.scale }}
      transition={spring}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onTap}
    >
      <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: chip, height: chip, borderRadius: radius2.control, background: app ? brand.surface : 'rgba(20,20,20,.08)' }}>
        {app ? <AppLogo id={option.id} size={20} fallback={<I size={17} strokeWidth={2} />} /> : <I size={18} strokeWidth={2} />}
      </span>
      <span className="min-w-0 flex-1" style={{ fontSize: app ? 13.5 : 15, lineHeight: app ? '17px' : '19px', fontWeight: 650 }}>
        {option.label}
      </span>
      <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 18, height: 18, borderRadius: radius2.round, background: on ? INK : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px rgba(20,20,20,.22)` }}>
        {on && <Check size={12} strokeWidth={3} style={{ color: TILE[option.tone] }} />}
      </span>
    </motion.button>
  )
}

/** Four per row (the apps question, 16 apps): the logo on top, the name under it, the check in the corner. */
function StackTile({ option, on, n, onTap, icon: I }: { option: QuizOption; on: boolean; n: number; onTap: () => void; icon: LucideIcon }): ReactNode {
  return (
    <motion.button
      type="button"
      data-quiz-tile={option.id}
      data-on={on || undefined}
      aria-pressed={on}
      aria-label={option.label}
      aria-keyshortcuts={n <= 9 ? String(n) : undefined}
      className="relative flex cursor-pointer flex-col items-center justify-center text-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
      style={{
        gap: 4,
        minHeight: 56,
        padding: '7px 6px 6px',
        borderRadius: radius2.chip,
        border: 0,
        background: TILE[option.tone],
        color: INK,
        outlineColor: color.text,
        boxShadow: on ? `inset 0 0 0 2.5px ${INK}` : 'inset 0 0 0 1px rgba(20,20,20,.06)',
        transition: 'box-shadow 140ms ease'
      }}
      whileTap={{ scale: press.scale }}
      transition={spring}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onTap}
    >
      <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 26, height: 26, borderRadius: radius2.control, background: brand.surface }}>
        <AppLogo id={option.id} size={17} fallback={<I size={15} strokeWidth={2} />} />
      </span>
      <span className="min-w-0 max-w-full truncate" style={{ fontSize: 12.5, lineHeight: '15px', fontWeight: 650 }}>
        {option.label}
      </span>
      <span aria-hidden className="absolute grid place-items-center" style={{ top: 6, right: 6, width: 15, height: 15, borderRadius: radius2.round, background: on ? INK : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px rgba(20,20,20,.22)` }}>
        {on && <Check size={10} strokeWidth={3} style={{ color: TILE[option.tone] }} />}
      </span>
    </motion.button>
  )
}

/**
 * A second, smaller question on the same screen (Duolingo-style "and…"): its label, then a row of pastel chips, one
 * answer, tapping the picked one clears it. Keeps the quiz to four screens (the founder: five at most).
 */
function AlsoRow({ also }: { also: NonNullable<(typeof QUESTIONS)[number]['also']> }): ReactNode {
  const picked1 = useQuiz((s) => s.answers[also.id])
  return (
    <Rise style={{ marginTop: 12 }} data={{ 'data-quiz-also': also.id }}>
      <div className="flex flex-col items-center" style={{ gap: 8 }}>
        <span id={`quiz-also-${also.id}`} style={{ fontSize: 13, fontWeight: 600, color: color.label }}>
          {also.label}
        </span>
        <div role="group" aria-labelledby={`quiz-also-${also.id}`} className="grid w-full gap-[8px]" style={{ gridTemplateColumns: `repeat(${also.options.length}, minmax(0, 1fr))` }}>
          {also.options.map((o) => {
            const on = picked1 === o.id
            const I = iconFor(also.id, o.id)
            return (
              <motion.button
                key={o.id}
                type="button"
                data-quiz-tile={o.id}
                data-on={on || undefined}
                aria-pressed={on}
                className="flex cursor-pointer items-center justify-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
                style={{ gap: 6, height: 38, padding: '0 8px', borderRadius: radius2.round, border: 0, background: TILE[o.tone], color: INK, outlineColor: color.text, fontSize: 13.5, fontWeight: 650, boxShadow: on ? `inset 0 0 0 2.5px ${INK}` : 'inset 0 0 0 1px rgba(20,20,20,.06)', transition: 'box-shadow 140ms ease' }}
                whileTap={{ scale: press.scale }}
                transition={spring}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setAnswers(toggle(useQuiz.getState().answers, also.id, o.id))}
              >
                {on ? <Check aria-hidden size={14} strokeWidth={3} /> : <I aria-hidden size={14} strokeWidth={2} />}
                <span className="truncate">{o.label}</span>
              </motion.button>
            )
          })}
        </div>
      </div>
    </Rise>
  )
}

/** The thin bar over the question: how far through, ink on its track (never green: nothing passed here). */
function Progress({ at, total }: { at: number; total: number }): ReactNode {
  return (
    <Rise style={{ marginBottom: 18 }} data={{ 'data-quiz-progress': `${at + 1}/${total}` }}>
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

/**
 * After the last answer: a short "Setting up miyagi for you" (onboarding/LoadingStep.tsx), saying what the answers
 * just did, while they're saved to disk. At least LOADING_MIN_MS, so setup never snaps in.
 */
function QuizLoading({ chrome, again, until, onDone }: { chrome: 'window' | 'flow'; again: boolean; until: Promise<unknown>; onDone: () => void }): ReactNode {
  const rec = useRecommendation()
  const [lines] = useState(() => loadingLines(rec, PLANS))
  return <LoadingStep chrome={chrome} title={again ? 'Updating your picks' : 'Setting up miyagi for you'} lines={lines} minMs={again ? 1200 : LOADING_MIN_MS} until={until} onDone={onDone} />
}

/** `again`: opened from Settings (a shorter "Updating your picks" at the end). */
export function Quiz({ chrome = 'flow', again = false, onDone }: { chrome?: 'window' | 'flow'; again?: boolean; onDone: () => void }): ReactNode {
  const answers = useQuiz((s) => s.answers)
  const [at, setAt] = useState(stageStep)
  const [dir, setDir] = useState(1)
  /** The last answer is in: the short loading step, then onDone. */
  const [saving, setSaving] = useState<Promise<unknown> | undefined>(undefined)
  const q = QUESTIONS[at]
  const chosen = picked(answers, q.id)
  const last = at === QUESTIONS.length - 1

  const next = useCallback(() => {
    if (last) {
      setSaving(finishQuiz())
      return
    }
    setDir(1)
    setAt((i) => i + 1)
  }, [last, onDone])
  const skip = (): void => {
    const cleared = clearQuestion(useQuiz.getState().answers, q.id)
    setAnswers(q.also ? clearQuestion(cleared, q.also.id) : cleared)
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
  const cols = q.cols ?? (q.multi ? 2 : 1)
  const shape = q.id === 'apps' || q.id === 'wish' ? (cols === 4 ? 'app4' : 'app') : cols === 1 ? 'row' : 'tile'
  if (saving) return <QuizLoading chrome={chrome} again={again} until={saving} onDone={onDone} />
  return (
    <div data-onb-chrome={chrome} data-quiz={q.id} className="flex h-full w-full flex-col">
      {chrome === 'window' && <header data-drag className="mg-flow-head mg-lights-pad shrink-0" />}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AnimatePresence custom={{ d: dir }} initial={false} mode="popLayout">
          <motion.section key={q.id} custom={{ d: dir }} variants={slide} initial="hidden" animate="shown" exit="exit" className="absolute inset-0" aria-label={`Question ${at + 1} of ${QUESTIONS.length}`}>
            <SetupPage view="quiz" top={chrome === 'flow' ? FLOW_TOP : undefined} labelledBy="quiz-title">
              <Progress at={at} total={QUESTIONS.length} />
              <SetupTitle id="quiz-title" title={q.title} lede={q.lede} />
              <Rise style={{ marginTop: 18 }}>
                <div role="group" aria-labelledby="quiz-title" className="grid gap-[8px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                  {q.options.map((o, i) => (
                    <Tile key={o.id} q={q.id} option={o} n={i + 1} shape={shape} on={chosen.includes(o.id)} onTap={() => tap(o.id)} />
                  ))}
                </div>
              </Rise>
              {q.also && <AlsoRow also={q.also} />}
              <Actions
                style={{ marginTop: 20 }}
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

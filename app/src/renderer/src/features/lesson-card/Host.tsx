/**
 * Feature: lesson-card. The one place the card is drawn: the home window's shell mounts <LessonCardHost/> once
 * (features/shell/Shell.tsx), so every entry point (plan tables, Library rows, Home's Up next, Skills) only calls
 * openLessonCard. It gathers the data the card shows, keeps the keyboard inside the card while it is open (Esc closes,
 * Tab and Shift+Tab wrap), focuses the card's first action, and closes it when a sheet or the setup flow covers home.
 * A saved lesson the Library list doesn't have yet is asked for by id (library:get): a skeleton card while it comes,
 * the gone card only once that answer failed or was empty.
 */
import { AnimatePresence, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { bridge } from '../../bridge'
import { copy } from '../../core/theme'
import { useCapability, useLesson } from '../../core/lesson'
import { useDash } from '../dashboard/store'
import { capsFrom, MENU_COPY, outcomeLine, resetLesson } from '../library/menuModel'
import { loadDetail, primeCaps, useLibrary } from '../library/store'
import { openPlan, usePlans } from '../plans/store'
import { useShell } from '../shell/store'
import { useSheet } from '../shell/sheet'
import { flowCovers, useFlow } from '../shell/flow/store'
import { buildSkillGraph } from '../skills/model'
import { useSkills } from '../skills/store'
import { GoneCard, LessonCard, LoadingCard, Scrim } from './Card'
import { FOCUSABLE, keyAction, trapTarget } from './focus'
import { cardFor, cardPhase, type CardSource, type CardSources, type LessonRef } from './model'
import { closeLessonCard, openLessonCard, startFromCard, useLessonCard, useStarting } from './store'

export function LessonCardHost(): ReactNode {
  const ref = useLessonCard((s) => s.ref)
  // A sheet (sign-in, account) or the setup flow over home: the card belonged to what is now covered.
  const sheet = useSheet((s) => s.kind)
  const covered = useFlow((s) => flowCovers(s.phase))
  useEffect(() => {
    if (sheet || covered) closeLessonCard(false)
  }, [sheet, covered])
  return <AnimatePresence>{ref && <CardLayer key="lesson-card" lessonRef={ref} />}</AnimatePresence>
}

/** A page lesson opens like the Library preview's "Open source" (main/safeOpen hands plain https to the browser). */
function openSource(url: string, kind: CardSource['kind']): void {
  if (kind === 'video') void bridge.invoke('open:external', url).catch(() => undefined)
  else void window.open(url, '_blank', 'noopener,noreferrer')
}

/** The dim and the card for one ref (exported for the tests' walk). */
export function CardLayer({ lessonRef }: { lessonRef: LessonRef }): ReactNode {
  const reduced = !!useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  const mine = usePlans((s) => s.mine)
  const planView = usePlans((s) => s.view)
  const page = useShell((s) => s.page)
  const items = useLibrary((s) => s.items)
  const listLoaded = useLibrary((s) => s.loaded)
  const details = useLibrary((s) => s.details)
  const detailFailed = useLibrary((s) => s.detailFailed)
  const libCaps = useLibrary((s) => s.caps)
  const capsKnown = useLibrary((s) => s.capsKnown)
  const anyStarting = useLibrary((s) => s.starting)
  const startError = useLibrary((s) => s.startError)
  const connected = useLesson((s) => s.connected)
  const completed = useDash((s) => s.data?.completed)
  const raw = useSkills((s) => s.raw)
  const canReset = useCapability('library.reset')
  const canRemove = useCapability('library.remove')
  const caps = capsFrom(libCaps, (t) => (t === 'library.reset' ? canReset : t === 'library.remove' ? canRemove : false))
  // The skill graph names engine skill ids and says which skills are mastered (a prerequisite done).
  const graph = useMemo(() => (raw ? buildSkillGraph(raw, Date.now()) : undefined), [raw])
  const src: CardSources = useMemo(
    () => ({
      mine,
      items,
      details,
      completed,
      labels: new Map(graph?.nodes.map((n) => [n.id, n.label]) ?? []),
      // By id only: a label can name another track's skill ("Arrays" in NumPy is not "Arrays" in C).
      mastered: (s) => graph?.byId[s.id]?.state === 'mastered',
      connected,
      canStart: libCaps.start,
      capsKnown,
      name: copy.name
    }),
    [mine, items, details, completed, graph, connected, libCaps.start, capsKnown]
  )
  const view = useMemo(() => cardFor(lessonRef, src), [lessonRef, src])
  const busy = useStarting(view?.action)
  const libraryId = view?.libraryId
  // A saved lesson the list doesn't have (a Skills link, a click before library.list answers): its preview may bring it.
  const phase = cardPhase(lessonRef, view, { details, failed: detailFailed, listLoaded })
  const asked = phase.ask
  const waiting = phase.show === 'loading'
  // The card that follows the skeleton takes its place without rising a second time.
  const [skeleton, setSkeleton] = useState(false)
  if (waiting && !skeleton) setSkeleton(true)

  useEffect(() => primeCaps(), [])
  useEffect(() => {
    if (asked) void loadDetail(asked)
  }, [asked])

  // Esc closes; Tab and Shift+Tab stay inside the card (capture phase, before the page's own Esc handlers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Closed and fading out: the keys are the page's again (no Tab pulled into the leaving card, no Esc swallowed).
      if (!useLessonCard.getState().ref) return
      const act = keyAction(e.key)
      if (!act) return
      if (act === 'close') {
        e.preventDefault()
        e.stopPropagation()
        closeLessonCard()
        return
      }
      const root = box.current
      if (!root) return
      const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
      const to = trapTarget(all.length, all.indexOf(document.activeElement as HTMLElement), e.shiftKey)
      if (to === null) return
      e.preventDefault()
      e.stopPropagation()
      all[to].focus()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [])

  // Focus lands on the card's one action (or Close, when it can't start), for each lesson the card shows.
  const key = view?.key ?? (waiting ? 'loading' : 'gone')
  useEffect(() => {
    const root = box.current
    const first = root?.querySelector<HTMLElement>('[data-button="primary"]:not([disabled])') ?? root?.querySelector<HTMLElement>('[data-lesson-card-close]') ?? root?.querySelector<HTMLElement>('button')
    first?.focus({ preventScroll: true })
  }, [key])

  const onClose = (): void => closeLessonCard()
  if (!view)
    return (
      <Scrim onClose={onClose}>
        {waiting ? <LoadingCard reduced={reduced} onClose={onClose} boxRef={box} /> : <GoneCard reduced={reduced} onClose={onClose} boxRef={box} />}
      </Scrim>
    )
  const k = view.kicker?.planId
  const onPlanPage = !!k && page === 'lessons' && planView.kind !== 'library' && 'id' in planView && planView.id === k
  return (
    <Scrim onClose={onClose}>
      <LessonCard
        boxRef={box}
        view={view}
        reduced={reduced}
        settled={skeleton}
        busy={busy}
        blocked={!!anyStarting}
        error={view.action.kind === 'library' && startError?.id === view.action.id ? startError.text : undefined}
        loadingSteps={!!libraryId && details[libraryId] === undefined && !detailFailed[libraryId]}
        onPlanPage={onPlanPage}
        canReset={caps.reset}
        onClose={onClose}
        onStart={() => startFromCard(view.action)}
        onOpenSource={openSource}
        onPlan={openPlan}
        onOpenRef={(r) => openLessonCard(r, { keepOpener: true })}
        onReset={async () => (view.reset ? outcomeLine(await resetLesson(view.reset, caps)) : MENU_COPY.failed)}
      />
    </Scrim>
  )
}

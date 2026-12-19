/**
 * Feature: onboarding. The end of setup: "You're ready". One calm centered v4 page (v4.tsx): the bonsai, one line, and
 * one big Show me around that starts a short tour (features/tips TourLayer.tsx: five coach marks over a sample panel, nothing
 * real starts, no engine needed). The primary is "Show me around"; "Skip" goes straight to home. Either way setup is
 * finished and the learner lands on Home: no lesson is ever started from here.
 * `again`: setup opened again over home; the primary is Done (back to home, no tour offered).
 * MIC-196: until the starter lesson was passed or skipped on this Mac, the primary is "Try your first lesson" instead
 * (features/starter: two practice steps on this page, then home; it replaces the tour, which it declines).
 * Before it, once: Pick your buddy's color (BuddyStep.tsx).
 */
import { useState, type ReactNode } from 'react'
import { color } from '../../core/theme'
import { PrimaryButton } from '../../core/ui/buttons'
import { useRecommendation } from '../onboarding-quiz/store'
import { MiyagiMark } from '../../core/ui/Mark'
import { isSkinChosen } from '../buddy/skin'
import { declineTour, startTour } from '../tips/tourStore'
import { Starter } from '../starter/Starter'
import { finishStarter, openStarter, stageStep, starterDue } from '../starter/store'
import { BuddyStep } from './BuddyStep'
import { thisDevice } from './device'
import { LauncherHint } from './parts'
import type { Row as RowData, Summary } from './rows'
import { startLearning } from './store'
import { Actions, FLOW_TOP, Rise, SetupPage, SetupTitle, TextAction } from './v4'

/**
 * `onStart`: home (the one-window flow hands over to it; the setup window opens the Library). `onTour`: the same, after
 * starting the walkthrough (the flow passes finishFlow). `rows`, `sum` are kept for the callers.
 * `chrome`: 'window' in the setup window (an empty drag strip where Guided has its header, then Guided's STAGE_TOP of
 * room), 'flow' inside the one-window flow (its strip is the header, and the walk's block starts right under it there,
 * because the flow caps the walk's height). Until the flow passes `chrome` (a shell request), `mark={false}`, which only
 * the flow passes, means 'flow'.
 */
type ReadyProps = {
  rows?: RowData[]
  sum?: Summary
  onStart?: () => void
  onTour?: () => void
  mark?: boolean
  again?: boolean
  chrome?: 'window' | 'flow'
}

/**
 * The first time through, the learner picks their buddy's color first (BuddyStep.tsx), then this screen. Decided when
 * it opens: a pick inside the step must not close it, only its Continue does. Not when setup is opened again: by then
 * the color lives in Settings.
 */
export function Ready(props: ReadyProps): ReactNode {
  const [picking, setPicking] = useState(() => !props.again && !isSkinChosen())
  // MIC-196: the first time through, the primary is the starter lesson (features/starter), a page of this window.
  const [starting, setStarting] = useState(() => {
    const at = stageStep()
    if (at) openStarter(at)
    return !!at
  })
  const chrome = props.chrome ?? (props.mark === false ? 'flow' : 'window')
  if (picking) return <BuddyStep chrome={chrome} onDone={() => setPicking(false)} />
  if (starting) return <Starter chrome={chrome} onDone={props.onStart ?? startLearning} />
  const starter = !props.again && starterDue()
  const begin = (): void => {
    openStarter()
    setStarting(true)
  }
  return <ReadyScreen {...props} onStarter={starter ? begin : undefined} />
}

function ReadyScreen({ onStart, onTour, onStarter, again, mark, chrome = mark === false ? 'flow' : 'window' }: ReadyProps & { onStarter?: () => void }): ReactNode {
  const rec = useRecommendation()
  const home = onStart ?? startLearning
  const tour = (): void => {
    startTour()
    ;(onTour ?? home)()
  }
  // Skip declines the tour too: it won't start by itself after the hand-off (Settings still has Show me around).
  const skip = (): void => {
    declineTour()
    if (onStarter) finishStarter('skipped')
    home()
  }
  // Dec 6 (Michael: "I like You're ready, miyagi is set up"; the sample lesson row was cluttered and it wasn't obvious
  // what to do): one centered column. The tree, the title and its line, then ONE big obvious action, Show me around
  // (bon walks a sample step, tips TourLayer), with Skip as quiet text under it, and the launcher's key at the foot.
  // No sample-lesson row and no setup rail: every row on it was already green.
  return (
    <div data-onb-chrome={chrome} className="flex h-full w-full flex-col">
      {chrome === 'window' && <header data-drag className="mg-flow-head mg-lights-pad shrink-0" />}
      <div className="relative min-h-0 flex-1">
        <SetupPage view="ready" top={chrome === 'flow' ? FLOW_TOP : undefined} enterDelay={0.05}>
          <Rise data={{ 'data-onb-stage': true }} className="flex justify-center" style={{ marginBottom: 18 }}>
            <MiyagiMark size={56} />
          </Rise>
          {/* The quick questions' answers, in one line at most (onboarding-quiz): what Home will start them on. */}
          <SetupTitle
            title="You’re ready"
            lede={
              <>
                {`miyagi is set up on ${thisDevice()}.`}
                {rec && !again && (
                  <span data-onb-ready-line style={{ display: 'block', color: color.text, marginTop: 4 }}>
                    {rec.line}
                  </span>
                )}
              </>
            }
          />
          <Actions
            style={{ marginTop: 32 }}
            end={
              again ? undefined : (
                <span data-onb-secondary>
                  <TextAction label="Skip for now" onClick={skip} />
                </span>
              )
            }
          >
            {again ? (
              <span data-onb-primary>
                <PrimaryButton size="lg" block label="Done" onClick={home} />
              </span>
            ) : onStarter ? (
              <span data-onb-primary data-onb-lesson="starter">
                <PrimaryButton size="lg" block label="Try your first lesson" onClick={onStarter} />
              </span>
            ) : (
              <span data-onb-primary data-onb-lesson="sample">
                <PrimaryButton size="lg" block label="Show me around" onClick={tour} />
              </span>
            )}
          </Actions>
          <Rise data={{ 'data-onb-launcher-hint': true }} className="flex justify-center" style={{ marginTop: 28 }}>
            <LauncherHint lead="Open miyagi anytime" />
          </Rise>
        </SetupPage>
      </div>
    </div>
  )
}

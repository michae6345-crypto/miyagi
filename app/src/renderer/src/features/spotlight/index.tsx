/** Feature: spotlight (screen-first). Dim + ONE rounded cut-out with a hairline ring at the engine's rect + caption. */
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { notify, useLesson } from '../../core/lesson'
import { defineFeature } from '../../core/registry'
import { dockRect } from '../player/dock'
import { useDock } from '../../core/dock'
import { plain } from './code'
import { hole, isUsableRect, MIN_VISIBLE_SHARE, overlapShare, toLocal } from './place'
import { Spotlight } from './Spotlight'
import { bonCircleFor, bonInBuild, captionWithCircle, drawnCircle, keepCircle, type KeptCircle } from './single'
import { useOverlaysHidden } from '../../core/overlayHidden'
import { getFeatures } from '../../core/registry'
import { usePointing } from '../buddy/pointing'
import type { Registered } from '../buddy/marks'
import { spotlightMode, useSpotlight, useSpotlightDrawn } from './store'

const mode = spotlightMode()

function SpotlightLayer({ layout }: { layout: Layout }): ReactNode {
  const t = useSpotlight((s) => s.target)
  const targets = useSpotlight((s) => s.targets)
  // A text lesson's "type here" target: the soft dim. A Show me answer keeps the strong one (audit A6).
  const showMe = useSpotlight((s) => s.showMe)
  const textLesson = useLesson((s) => s.lesson?.mode === 'lesson')
  // One mark per target (Michael's live test, Nov 28): when bon circles this target, its loop is the mark; the ring
  // is not drawn and the caption sits beside the loop (single.ts), for the rest of the step. bon off or hidden, or a
  // new target with no bon mark: the ring as before.
  const bonBuilt = useMemo(() => bonInBuild(getFeatures() as readonly Registered[]), [])
  const hidden = useOverlaysHidden((s) => s.hidden)
  const bonMarks = usePointing((s) => s.marks)
  const bonTrip = usePointing((s) => s.trip)
  const step = useLesson((s) => s.stepId)
  const kept = useRef<KeptCircle | undefined>(undefined)
  const screen = { x: 0, y: 0, w: layout.width, h: layout.height }
  const wa = layout.workArea
  // Engine rects are screen points from the primary display's top-left; this window starts at layout.origin
  // (core opens the overlay on the primary display).
  const local = t && isUsableRect(t.rect) ? toLocal(t.rect, layout.origin) : undefined
  // Draw only what's really on this display; a hole mostly off-screen isn't worth a dim.
  const here = local && overlapShare(hole(local), screen) >= MIN_VISIBLE_SHARE ? local : undefined

  // Nothing to point at (an empty or zero-size rect, or off the primary display): say it on the pill
  // instead of showing nothing. Once per target: a re-sent identical spotlight keeps the same object.
  useEffect(() => {
    // The pill shows text as-is: no literal backticks (A21).
    if (t && !here) notify(plain(t.caption ?? '').trim() || 'Not on this screen')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  // One rect per spotlight (Michael's tests 2-3, A10): the coach's other targets (card.targets / offtrack.targets)
  // are never drawn as more boxes; they're OCR'd text on screen, so the caption reads them to start past the longest
  // line beside the box.
  // Kept past bon's own mark for the rest of the step on this target (single.ts keepCircle): only bon's circle.
  const live = here && t ? bonCircleFor(t.rect, { inBuild: bonBuilt, hidden: false, marks: bonMarks, trip: bonTrip }) : undefined
  kept.current = keepCircle(kept.current, { target: here && t ? t.rect : undefined, step, live, inBuild: bonBuilt, caption: t?.caption })
  const bonMark = drawnCircle(kept.current, hidden)
  const circle = bonMark ? toLocal(bonMark, layout.origin) : undefined
  // The caption goes with bon's loop (demo test 1, G6): once the loop fades, no label is left on its own.
  // A new caption on the same box (a Not yet, a nudge) is always shown, beside where the loop was.
  const label = captionWithCircle(kept.current, live, hidden, t?.caption)
  // The docked lesson panel (core/dock, screen points): the caption never goes under it (demo test 1, G7).
  const docked = useDock((d) => (d.open && !d.collapsed ? d.rect : undefined))
  const panel = docked ? toLocal(docked, layout.origin) : undefined

  const text = here ? targets.map((x) => toLocal(x.rect, layout.origin)) : []

  // In Electron the lesson player is its own window (docked right 40%), so the overlay DOM can't see it:
  // keep the caption off it using the player's own dock math. (In the stage it's also in the DOM.)
  // A "Just teach me" lesson has no player (main/features/player.ts keeps it hidden): avoiding its empty dock
  // flipped the caption left, over the Explorer (Michael's audit A7).
  const playerOn = useLesson((s) => !!s.lesson && s.lesson.mode !== 'lesson')
  const dock = playerOn ? dockRect(wa) : undefined
  const avoid = dock ? [{ x: dock.x, y: dock.y, w: dock.width, h: dock.height }] : []
  // Suppressed with bon's faded loop: no scene at all, so the dim fades with the loop and the caption (no dimmed
  // screen with an empty hole for the rest of the step). A new caption, bon off, hidden or never circled: drawn as on main.
  const drawn = !!here && label
  // The loupe (features/loupe) follows the same gate.
  useLayoutEffect(() => {
    if (useSpotlightDrawn.getState().drawn !== drawn) useSpotlightDrawn.setState({ drawn })
  }, [drawn])
  return (
    <Spotlight
      target={drawn ? t : undefined}
      rect={drawn ? here : undefined}
      text={text}
      bounds={{ x: wa.x, y: wa.y, w: wa.width, h: wa.height }}
      avoid={avoid}
      mode={mode}
      soft={textLesson && !showMe}
      showCaption={drawn}
      panel={panel}
      circle={circle}
      screen={screen}
    />
  )
}

export default defineFeature({ id: 'spotlight', overlayLayers: [{ id: 'spotlight', z: 10, Component: SpotlightLayer }] })

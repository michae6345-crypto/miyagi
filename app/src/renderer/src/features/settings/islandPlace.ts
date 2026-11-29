/**
 * Settings > Island: which places to offer (tester, Nov 28: "In the notch" showed on a Mac without a notch, selected,
 * with "Moving miyagi..." forever under it; MIC-106). Pure, so it is tested offline (test/islandPlace.test.ts).
 *
 * The prefs default is 'notch', and main puts the island in a notch only when the notch helper has read one on the
 * island's display (common/notch.ts islandAnchor). So the row follows the island's display (layout.notch.island, the
 * overlay's, never the Settings window's), and offers "In the notch" only when that choice can act:
 *   a notch, read      both places, the pref selected
 *   no notch, known    "Below the menu bar" as plain text (no one-choice control), with a short reason
 *   not known          the same plain text, no reason (the helper hasn't read it, so "no notch" would be a guess)
 * Main re-sends the layout once the helper answers, so a notched Mac gets its two choices a moment later.
 */
import type { IslandFact, IslandPlace } from '../../../../common/notch'

export type PlaceOption = { value: IslandPlace; label: string }

export const PLACES: readonly PlaceOption[] = [
  { value: 'notch', label: 'In the notch' },
  { value: 'below', label: 'Below the menu bar' }
]

export const NO_NOTCH_CAPTION = 'This display has no notch.'
export const NOTCH_ELSEWHERE_CAPTION = 'miyagi stays on your main display, which has no notch.'

export type PlaceOffer = {
  options: readonly PlaceOption[]
  value: IslandPlace
  /** One option only: the row shows it as plain text, not a control. */
  fixed: boolean
  /** The caption that says why, when there is one. */
  why?: string
}

/** island: main's layout.notch.island (the island's display, not this window's). Absent: not known. */
export function islandPlaces(island: IslandFact | undefined, pref: IslandPlace): PlaceOffer {
  if (island?.known && island.hasNotch) return { options: PLACES, value: pref, fixed: false }
  const below = PLACES.filter((p) => p.value === 'below')
  if (!island?.known) return { options: below, value: 'below', fixed: true }
  return { options: below, value: 'below', fixed: true, why: island.elsewhere ? NOTCH_ELSEWHERE_CAPTION : NO_NOTCH_CAPTION }
}

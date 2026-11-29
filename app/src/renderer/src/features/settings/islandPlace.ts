/**
 * Settings > Island: which places to offer (tester, Nov 28: "In the notch" showed on a Mac without a notch, selected,
 * with "Moving miyagi..." forever under it). Pure, so it is tested offline (test/islandPlace.test.ts).
 *
 * The prefs default is 'notch', and main already puts the island below the menu bar on a display with no notch
 * (common/notch.ts effectivePlace). So the row follows the display: with a notch both places; without one only
 * "Below the menu bar", selected, with a short reason. Not known (no layout yet, or the notch helper hasn't read this
 * display, or it failed: hasNotch false is then only a guess): both, as before.
 */
import type { IslandPlace } from '../../../../common/notch'

export type PlaceOption = { value: IslandPlace; label: string }

export const PLACES: readonly PlaceOption[] = [
  { value: 'notch', label: 'In the notch' },
  { value: 'below', label: 'Below the menu bar' }
]

export const NO_NOTCH_CAPTION = 'No notch on this display. miyagi sits below the menu bar.'

export function islandPlaces(hasNotch: boolean | undefined, pref: IslandPlace, known?: boolean): { options: readonly PlaceOption[]; value: IslandPlace; noNotch: boolean } {
  if (known === true && hasNotch === false) return { options: PLACES.filter((p) => p.value === 'below'), value: 'below', noNotch: true }
  return { options: PLACES, value: pref, noNotch: false }
}

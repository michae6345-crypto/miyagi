/**
 * Settings > Island: which places to offer (tester, Nov 28: "In the notch" showed on a Mac without a notch, selected,
 * with "Moving miyagi..." forever under it; MIC-106). Pure, so it is tested offline (test/islandPlace.test.ts).
 *
 * The prefs default is 'notch', and main already puts the island below the menu bar on a display with no notch
 * (common/notch.ts effectivePlace). So the row follows the island's display (layout.notch.island, the overlay's, never the
 * Settings window's): with a notch both places; without one only
 * "Below the menu bar", selected, with a short reason. Not known (no layout yet, or the notch helper hasn't read this
 * display, or it failed: hasNotch false is then only a guess): both, as before.
 *
 * The caption says where the island really is on ITS display (layout.notch.island.place): a home window on a notchless
 * external display used to read its own 'below' and said "Moving miyagi…" for good while the island sat in the notch.
 * "Moving miyagi…" shows only while a pick is on its way (at most MOVE_WAIT_MS): a pick main cannot follow (the helper
 * never read the display: an Intel Mac whose helper failed, macOS 12) then says where miyagi is.
 */
import type { IslandFacts, IslandPlace } from '../../../../common/notch'

export type PlaceOption = { value: IslandPlace; label: string }

export const PLACES: readonly PlaceOption[] = [
  { value: 'notch', label: 'In the notch' },
  { value: 'below', label: 'Below the menu bar' }
]

export const NO_NOTCH_CAPTION = 'No notch on this display. miyagi sits below the menu bar.'
/** The island's display is another one (an external set as main): "this display" would be the notched laptop. */
export const NO_NOTCH_MAIN_CAPTION = 'No notch on the main display. miyagi sits below its menu bar.'
export const MOVING_CAPTION = 'Moving miyagi…'
/** A pick says "Moving miyagi…" at most this long: a helper read (2 s timeout, one retry) and the resend fit in it. */
export const MOVE_WAIT_MS = 5000

/**
 * island: main's layout.notch.island (the island's display, not this window's). Absent or not known: both places.
 * noNotch: one place only; the row shows it as plain text, never a one-choice control (MIC-106).
 */
export function islandPlaces(island: { hasNotch: boolean; known: boolean } | undefined, pref: IslandPlace): { options: readonly PlaceOption[]; value: IslandPlace; noNotch: boolean } {
  if (island?.known === true && island.hasNotch === false) return { options: PLACES.filter((p) => p.value === 'below'), value: 'below', noNotch: true }
  return { options: PLACES, value: pref, noNotch: false }
}

/** Where the island really is: on its own display (main's island facts), else this window's layout, else the pref. */
export function actualPlace(island: IslandFacts | undefined, own: IslandPlace | undefined, pref: IslandPlace): IslandPlace {
  return island?.place ?? own ?? pref
}

/**
 * The row's caption. `moving`: a pick is on its way (set on a click, cleared once `actual` follows or after
 * MOVE_WAIT_MS). `saved`: the short "Saved." after a click.
 */
export function islandCaption(island: IslandFacts | undefined, s: { pref: IslandPlace; actual: IslandPlace; moving: boolean; saved: boolean }): string {
  if (islandPlaces(island, s.pref).noNotch) return island?.here === false ? NO_NOTCH_MAIN_CAPTION : NO_NOTCH_CAPTION
  if (s.moving && s.pref !== s.actual) return MOVING_CAPTION
  const where = s.actual === 'notch' ? 'miyagi is in the notch now.' : 'miyagi is below the menu bar now.'
  return s.saved && s.pref === s.actual ? `Saved. ${where}` : where
}

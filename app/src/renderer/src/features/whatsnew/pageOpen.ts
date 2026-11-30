/**
 * Feature: whatsnew. Whether Settings > About shows the What's new page in place of its rows (like the licenses view,
 * settings/licenses.ts). No side effects, so the settings feature can import it without loading the rest.
 *
 *   open    About shows the page (the row's View, or See all on the island card)
 *   jump    bumped when See all asks the Settings sheet to switch to About first (settings/store.ts follows it)
 *
 * Leaving the About panel closes it (settings/LicensesView.tsx About, useClosesOnLeave).
 */
import { useEffect } from 'react'
import { create } from 'zustand'

export const useWhatsNewPage = create<{ open: boolean; jump: number }>(() => ({ open: false, jump: 0 }))

/** The About row's View: the page in place of About's rows. */
export const openWhatsNewPage = (): void => useWhatsNewPage.setState({ open: true })
export const closeWhatsNewPage = (): void => useWhatsNewPage.setState({ open: false })
/** See all: the page, and the sheet on About. */
export const jumpToWhatsNew = (): void => useWhatsNewPage.setState((s) => ({ open: true, jump: s.jump + 1 }))

/** About panels on show in this window. */
let shown = 0

/**
 * In About: leaving the panel closes the page. See all opens the page before About mounts, and React's StrictMode (dev)
 * runs a new component's cleanup once right after it mounts, then mounts it again: so a leave counts only if no About is
 * back on show a moment later.
 */
export function useClosesOnLeave(): void {
  useEffect(() => {
    shown++
    return () => {
      shown--
      setTimeout(() => {
        if (shown === 0) closeWhatsNewPage()
      }, 0)
    }
  }, [])
}

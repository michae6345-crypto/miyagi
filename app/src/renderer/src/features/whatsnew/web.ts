/**
 * Feature: whatsnew. Browser-stage stand-ins for src/main/features/whatsnew.ts (nothing here runs in Electron).
 *
 *   ?scenario=whatsnew              a log of three versions; the card grows from the pill after the quiet wait
 *   &wn=card (default) | page | empty
 *                                   card: lastSeen is an older version, so the one-time card is wanted
 *                                   page: seen already; Settings opens on About > What's new once the island painted
 *                                   empty: no entries yet; the same page says so
 *                                   (with &window=library&page=settings the sheet stays shut: About > View opens it there)
 *
 * Every other scenario answers an empty, seen log: no card, and About > What's new says "Nothing yet".
 * The log runs through the same pure rules main uses (log.ts), so the stage exercises them too.
 */
import { isElectron, registerWebHandler } from '../../bridge'
import { openSettings } from '../../core/surfaces'
import { addRelease, markSeen, viewOf, type WnLog } from './log'
import { jumpToWhatsNew } from './pageOpen'

const CURRENT = '0.1.3105'
const day = (d: number): number => new Date(2026, 10, d, 12).getTime()

/** Newest first, as main keeps them. The top one reaches this version; the release lines are PR 348's "What's new". */
function sampleLog(): WnLog {
  let log: WnLog = { lastSeen: '0.1.2990', entries: [] }
  const add = (version: string, notes: string[], at: number): void => {
    log = addRelease(log, { version, notes }, at) ?? log
  }
  add('0.1.2990', ['Light mode in every window, in the website cream.', 'The island lives in the notch now.', 'Push to talk. Speech stays on this Mac.'], day(21))
  const mid = [
    'Lessons open about twice as fast.',
    'The panel remembers where you left it.',
    'Clearer "Not yet" notes when a check fails.',
    'Fixes a stall when VS Code was closed mid-step.'
  ]
  add('0.1.3060', mid, day(25))
  add('0.1.3088', mid, day(26))
  const top = [
    'Notarized by Apple, so it opens like any other Mac app.',
    "No API key to set up. AI help runs on miyagi's cloud.",
    'Setup turns each permission green as soon as you allow it.',
    'A Keychain password prompt no longer stops miyagi from opening.',
    'Check my work reads the code you have, and Continue picks up where you left off.',
    'End a lesson from the lesson menu or the menu bar.'
  ]
  add('0.1.3101', top, day(28))
  add('0.1.3105', top, day(29))
  return log
}

function setupWeb(): void {
  const params = new URLSearchParams(location.search)
  const on = params.get('scenario') === 'whatsnew' || params.has('wn')
  const mode = on ? (params.get('wn') ?? 'card') : 'off'
  let log: WnLog = mode === 'card' ? sampleLog() : mode === 'page' ? { ...sampleLog(), lastSeen: CURRENT } : { lastSeen: CURRENT, entries: [] }

  registerWebHandler('whatsnew:get', () => viewOf(log, CURRENT))
  registerWebHandler('whatsnew:seen', () => {
    log = markSeen(log, CURRENT) ?? log
    return viewOf(log, CURRENT)
  })
  // One renderer here: the page opens in place, no broadcast needed.
  registerWebHandler('whatsnew:page', () => {
    jumpToWhatsNew()
    return true
  })

  // The page shots: Settings on About > What's new once the island has painted (like ?settings=<section>).
  if ((mode === 'page' || mode === 'empty') && !params.has('window'))
    setTimeout(() => {
      jumpToWhatsNew()
      void openSettings()
    }, 600)
}

if (!isElectron) setupWeb()

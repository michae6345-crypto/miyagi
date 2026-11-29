# whats-new

**Status:** first pass done, review fix round 1 done (renderer tests), not run in Electron (Nov 29, Michael's side) · **Branch:** `michael/app-whats-new` (stacked on `michael/app-auto-install`) · **Stage port:** 5612 · **Owner after review:** Adrian (UI/UX)
**Do not merge before the Dec 1 interview.** Merge after `michael/app-auto-install`, and after #348 (MIC-94) so the
first entries are news, not install steps.

## Goal (Michael, Nov 28)
A "What's new" log inside the app, and a small card shown once after an update. Plain short lines per version, fed by
the release notes: `scripts/release-notes.sh` writes the `mac` release body (ship-mac.sh --publish), and the update
check reads its plain lines (`manifest.ts cleanNotes`, at most 6: with #348 those are exactly the "What's new" lines).
release-notes.sh stays the one source; this lane does not edit it.

## Data (main: `src/main/features/whatsnew.ts`, new)
- Feeds from `onReleaseRead(fn)` exported by `features/updates.ts` (added in `michael/app-auto-install`): every release
  a check reads, newer or not, plus the staged one.
- `<userData>/whats-new.json`: `{ lastSeen?: string, entries: [{ version, notes: string[], at }] }`, newest first, at
  most 30 entries.
  - Notes equal to the newest entry's notes: the same entry; keep the higher version (hourly builds share notes).
  - New notes and a version above the newest entry: a new entry on top. Older versions are ignored.
- `lastSeen`: the version the learner last saw.
  - Absent and no earlier miyagi data → a fresh install: set it to the current version, no card.
  - Absent but `<userData>/updates.json` exists (a build from before this lane) → an upgrade: the card may show once.
- The card is wanted when current > lastSeen and an entry for a version <= current has notes (the newest such). No
  notes yet (before the first check, 45 s after launch): wait; nothing this run if none arrive.
- Handles: `whatsnew:get` → `{ current, entries, card? }`; `whatsnew:seen` → lastSeen = current. Broadcast
  `feat:whatsnew` on change.
- Offline-safe: nothing new is recorded and the card never shows (the demo Mac); the page still lists saved entries.

## What people see (renderer: `features/whatsnew/`, new)
- **Island card `wn-card`**, priority 44 (the update cards at 45 win), the update card's gating (gate open, no lesson,
  build or pause, quiet 4 s): head (bonsai, miyagi, version) · "What's new in miyagi" · up to 3 lines from the notes ·
  QuietButton See all (opens Settings at What's new) · PrimaryButton Got it. Got it and Esc mark it seen.
- **The page**: Settings, About panel, row "What's new" (caption "What changed in each version.") with View, opening a
  sub-view like `settings/LicensesView.tsx`. Entries newest first: version (mono, label color) and date ("Nov 29"),
  then the lines. The running version says "This version" (no hue). Empty: "Nothing yet. miyagi checks on its own."
- Search keywords: changelog, release notes, news, version.
- Copy: lowercase miyagi, ≤12 words of our own per card (the release lines are the content), one primary, no hue, no
  hex outside theme files, nothing lesson-specific.
- Stage: `web.ts` stand-ins, `?scenario=whatsnew&wn=card|page|empty`, `mock/scenarios/whatsnew.json`; headless shots
  `app/agents/shots/whats-new-*.png`, light and dark.

## Tests (offline)
- log rules: same notes merge to the higher version, new notes add an entry, older ignored, cap 30, bad file → empty;
- lastSeen: fresh install (no card), upgrade from an older build (card once), seen clears it, newer version again;
- card pick: newest entry <= current; none without notes; never in offline-safe;
- a #348-style body (`## What's new`, six lines, `## Install` ...) gives exactly those six lines in the entry;
- the card's gating pure function and copy length; brand grep.

## Core requests
1. `core/surfaces.ts` `SettingsSection` (and `settings/keys.ts` SECTIONS, which must match it): add `'about'`, so
   `openSettings('about')` reaches main's `settings:open`. Then See all can open the sheet on About directly, and the
   `useWhatsNewPage.subscribe` jump in `settings/store.ts` can go. Today main takes only the five core sections, so See
   all goes `whatsnew:seen` → `whatsnew:page` (main broadcasts; only the window at `#/settings` opens the page and the
   sheet switches to About) → `openSettings()`.
2. Delete my data (`features/accountDelete/wipe.ts`, not this lane's): add `whats-new.json` to `USER_DATA_FILES` next
   to `updates.json`. It holds versions and release lines only, no personal data, but with both gone the next launch is a
   clean fresh install (no card).
3. `test/errorCopy.test.ts` CATALOGS (shared): add `renderer/src/features/whatsnew/log.ts` (WN_COPY). This lane's own test
   checks the same words and the brand grep (`test/whatsNew.test.ts`).
4. Seen while shooting, not this lane's: in the browser stage the Settings sheet stays light with `appearance=dark`
   (the same with `?settings=general`, no whats-new involved). The home window's v4 page follows dark.
Review fix round 1 (tests only) adds no core request.
No Help entry outside Settings is needed: the About row and the Settings search (changelog, release notes, news,
version) reach the page.

## Notes (first pass, Nov 29)
**Built**
- Pure rules: `renderer/src/features/whatsnew/log.ts` (`readLog`, `startLog`, `addRelease`, `markSeen`, `cardPick`,
  `viewOf`, `pageEntries`, `shortDate`, `cardActive` / `cardReady`, `WN_COPY`). No Electron, no fs.
- Main: `main/features/whatsnew.ts` (`createWhatsNew(ctx, deps)`, the default export passes the real ones). Feeds from
  `updates/live.ts` `onReleaseRead` (the same function `updates.ts` re-exports; importing live.ts avoids loading
  updates.ts and launch.ts). **`features/updates.ts` is not edited.** Handles `whatsnew:get`, `whatsnew:seen`,
  `whatsnew:page`; broadcasts `feat:whatsnew` on change only (a repeat read every 6 h says nothing).
- Renderer: `index.tsx` (island mode `wn-card`, priority 44), `Card.tsx`, `Page.tsx` (the page and its "‹ About"),
  `store.ts`, `pageOpen.ts` (the page's open state; named so because `page.ts` and `Page.tsx` clash on a
  case-insensitive Mac disk), `web.ts`, and `mock/scenarios/whatsnew.json`.
- Settings (the settings feature's files, kept small): `rows.tsx` a "What's new" row in About's miyagi group (caption
  "What changed in each version.", View, the search keywords); `LicensesView.tsx` About shows the page in place of the
  rows; `Content.tsx` the v4 big header names it and goes back to About; `store.ts` follows See all's jump to About.

**Choices beyond the brief**
- Each entry also keeps `since`, the lowest version that carried its notes (absent = `version`). Hourly builds share
  notes, and the check reads the newest release: on 0.1.5 it may read 0.1.6 with the same notes. With only the higher
  version, the entry is 0.1.6 > current and the card would never show for 0.1.5. With `since`, "an entry for a version
  <= current" means `since <= current`, and the card wants `since > lastSeen` (notes the learner already had are not
  new). The card head and the page never show a version above the one running.
- The page lists only versions this copy has run (`since <= current`). A newer release's notes (staged, or read ahead)
  stay in the log and show once that version runs.
- The same version with other notes (a release body edited without a new build) is ignored, as "older" is.
- See all marks it seen too (it was seen). Seen never lowers `lastSeen` (an older DMG dragged in by hand).
- The card also waits while an update card wants the island (`upd-card`, `upd-ready`), then the 4 s quiet again: one
  card at a time, never two in a row.
- An upgrade from a build before this lane writes no file until something changes, so a run where no notes arrive
  keeps the upgrade state for the next launch. A bad file is an empty log without `lastSeen` (the card may show once).
- Offline-safe also writes no fresh-install file (nothing on disk on the demo Mac). It is read again on every read,
  seen and view, not only at launch (as auto-install's review round 1 did for updates), and the renderer asks main
  again during the card's quiet wait, so a card owed from before never shows once the flag file is made.
- Dates are the day the notes were first read ("Nov 28"; another year adds it).
- About closes the page only on a real leave: See all opens it before About mounts, and StrictMode (dev) runs a new
  component's cleanup once right after it mounts (`useClosesOnLeave` in `pageOpen.ts`).

**Tests** (offline, `env -u ANTHROPIC_API_KEY -u GEMINI_API_KEY node --import tsx --import ./test/setup.mjs --test
--test-force-exit test/whatsNew.test.ts`): 40 tests. Log rules (merge to the higher version with `since`, new entry,
older ignored, cap 30, bad file), lastSeen (fresh install, upgrade once, seen, newer version again, same notes on a
newer build), card pick (newest this copy has run, read-ahead range, none without notes, never offline-safe, 3 lines),
the page and dates, a PR 348 body through `readRelease` (exactly the six lines), the main feature over a temp userData
(file, broadcasts, handles, offline-safe writes nothing, offline-safe turned on while running, the real
`onReleaseRead` feed), the real update check with a
fake fetch feeding the log, the card's gate, words, the brand grep. Review fix round 1 added the renderer side, with
the stores loaded in node over a fake `window.tut` (as `test/calmStore.test.ts` does): Esc is claimed only while the
card is up and then asks `whatsnew:seen`; Got it asks once; See all asks `whatsnew:seen`, `whatsnew:page`,
`settings:open` in that order and clears busy; the `whatsnew:page` broadcast at `#/settings` opens the page, moves the
sheet to About and closes the licenses view, and at `#/overlay` does nothing. Each of these fails if the route string,
the `visible` gate, the invoke order or the jump to About is changed (checked by hand, then put back).
Whole suite (`npm test`, paid keys unset), after fix round 1: 2118 tests, 2118 pass, 0 fail. `npm run typecheck`
passes.

**Not checked** (no Electron run, per the lane rules): the real IPC path of the `whatsnew:page` broadcast (main to the
preload to the Settings window; the renderer side and its `#/settings` guard are now tested in node), the sheet
growing out of the island on About > What's new, the card on a real notch.

Shots: `app/agents/shots/whats-new-*.png` (card, See all → the sheet on What's new, the page, empty, About's row, the
v4 page; light and dark), from `?size=1440x900&scenario=whatsnew&wn=card|page|empty` on port 5612, and
`&wn=page&window=library&page=settings` then About > View for the v4 page.

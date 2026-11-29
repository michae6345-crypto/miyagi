# whats-new

**Status:** claimed (Nov 28, Michael's side) · **Branch:** `michael/app-whats-new` (stacked on `michael/app-auto-install`) · **Stage port:** 5612 · **Owner after review:** Adrian (UI/UX)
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
None expected. If the page needs a Help entry outside Settings, write it here.

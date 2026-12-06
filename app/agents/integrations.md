# integrations

**Status:** pass 1 done (Dec 6), not run in Electron or on a Mac with Excel · **Branch:** `claude/nifty-darwin-cv34j9`

## Goal (founder, Dec 6)
"Start adding integrations with apps." Map how deep each app integration goes, build the highest-value next one, and
make the "soon" apps honest. The map and ranking: `docs/INTEGRATIONS.md`.

## Done
- Engine: Excel / LibreOffice lessons graded on the saved workbook's cells (`server/checks/sheets.py`), workbook checks
  kept in the gate, "Open in Excel" makes the workbook in the lesson folder and opens it (`server/orchestrator/open_in_app.py`).
- App (`features/apps`): `integrationFor(tool)` (state / files / screen); Excel is a supported app (APPS, glyph,
  `main/features/apps.ts` bundle scan); the picker's Soon line says "Lessons run here, checked from your screen only.";
  the plan page's "Checked by" (`plans/catalog.ts checkedBy`) is honest for screen-only apps.

## Touched outside features/apps (no core files)
`plans/catalog.ts` (checkedBy), `main/features/apps.ts` (Excel bundle), tests `appsSidebar`, `lessonCard` (Excel now
supported).

## Pass 2 (Dec 6): verified with real apps, Terminal consent
- Verified against real VS Code, Blender (4.2/4.5/5.3), Excel-saved files, LibreOffice, a Jupyter kernel and zsh;
  9 bugs fixed (docs/INTEGRATIONS.md, "Verified with the real apps").
- Exact Terminal checks: `features/apps/TerminalChecks.tsx` (VS Code page, consent first), `main/features/shellhook.ts`
  (install / remove), stage `?shell=off|on|bash`. Shots: `agents/shots/integrations-terminal-*.png`.

## Core requests
- Settings could link to the Terminal section (one row under Lessons) so the learner finds Turn off there too.
- A lesson whose steps check Terminal.app could offer the same consent at its start (a setup-card action); today it
  is only on the VS Code page.

## Left
- Run an Excel lesson on a Mac (Michael).
- Library's tool filter (`library/parts.tsx FILTER_TOOLS`) still lists Excel as soon: its lessons there are code
  lessons by tool tag, left as is.
- Next integrations, in order: Google Sheets API (after launch), browser Jupyter, Godot, Docker.

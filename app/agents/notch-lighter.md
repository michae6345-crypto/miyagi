# notch-lighter

**Status:** built, typecheck and app tests green (Dec 14), waiting on Adrian's review · **Linear:** MIC-168

Beta tester Eyuel (Nov 28 and Dec 7): the notch's lesson plan gives "text fatigue". "Little text at a time would have
made it much better on my eyes."

## What changed (features/overview)
- `calm.ts ideas(text)`: the step's instructions as short pieces, one idea each. Every sentence and list item stands
  alone; a sentence over 12 words is cut at its commas and semicolons into clauses (never inside `code`, brackets or
  a number like 1,000). A cut clause drops its leading "and" / "then" and reads as its own sentence.
- The hover card shows **one idea at a time**, 15/21 in the island's text ink, with a quiet "1 of 3" pager (chevrons,
  faint, no hue). All ideas share one grid cell, so the card never changes height while paging. A new step starts at 1.
- "All steps" now holds only the plan (one line per step). The full text dump left the fold: the pager reaches it.
- The goal-mismatch note under the title is one line (whole note in the tooltip).
- `shortLine` (the "Before you start" sheet's glance line) is now the first idea, so it no longer cuts mid-sentence
  with "…" unless one clause alone is over 12 words.

## Lesson panel (features/drawer, pass 2)
- The step text under the title shows one sentence per piece (`readable(text, { perIdea: true })`, `Prose perIdea`),
  however short the paragraph. Before, a paragraph split only past 160 characters, two sentences per piece.
- Shots: `shots/notch-lighter-panel-{before,after}-light.png`, `shots/notch-lighter-panel-after-dark.png`.

## See it
`npm run dev:web -- --port 5741 --strictPort`, then `/?scenario=overview&os=mac&size=1440x900&clean`, wait ~9 s and
hover the pill. Press the chevrons under the instruction.

## Shots
`shots/notch-lighter-before.png`, `shots/notch-lighter-after.png`, `shots/notch-lighter-after-next-light.png`.

## Notes
- The island is black in both appearances; light mode changes only what's around it.
- Core requests: none.

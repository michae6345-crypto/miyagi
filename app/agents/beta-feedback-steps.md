# beta-feedback-steps

**Status:** in progress (Dec 6) · **Branch:** `michael/app-beta-feedback-steps` · **Linear:** MIC-155 (MIC-156, MIC-157, MIC-158)

A beta tester's three problems with steps in the lesson panel (`features/drawer/v2`), relayed by Michael on Dec 6.

## Plan

Where things live today:
- The "viewed" step is the engine's current step (`useLesson().stepId`). Back (`action back`) makes the engine start the
  previous step (`server/orchestrator/session.py`, never auto-passed). There is no forward action.
- `view.ts` shows the `passed` view whenever the step on screen is done, so a done step you come back to shows only
  "Step done." (`Passed` in `LessonPanel.tsx`), with "Next step" disabled (it only releases a held pass).
- Back is a 28 px text item at the bottom right of the keys row (`KeysRow.tsx`).

The fix:
1. **Done step keeps its content (MIC-156).** The pass screen shows only for the fresh pass (the held pass). A done step
   you come back to renders the normal step: title, instructions, code with Copy, Help tiles, Explain on a selection.
   A small "Step done" badge with the green check sits at the top right of the step.
2. **Bigger Back (MIC-157).** Back moves from the keys row to the step row under the header, beside the dots: a 32 px
   neutral button with a chevron and the word. Its keycap stays in the tooltip.
3. **Return to where you were (MIC-158).** `nav.ts` remembers the latest step started in this lesson. On an earlier step:
   - the one white primary is "Continue to step N" (jumps to the latest step);
   - a Next button beside Back walks forward one step at a time, never past the latest step.
   Both send the new action `goto_step {text: stepId}` (engine, additive), offered only when `engine.hello.capabilities`
   lists `goto_step`. Without it, the panel keeps today's Check my work.

Contract (additive): action kind `goto_step` in `shared/contracts/events.ts` and `events.py`.

## See it
`npm run dev:web -- --port 5741`, then `/?scenario=step-nav&os=mac&size=1440x900&clean` (VS Code lesson) or
`&lesson=blender` (Blender lesson). Pass the steps, press Back, then Continue.

# Beta feedback test: step navigation (10 minutes)

For Michael's hands-on test on Dec 6. Covers PR #369 (Linear MIC-155: MIC-156, MIC-157, MIC-158).
Use the build that has #369 in it (after it's merged and the ship script ran), or the stage:
`cd app && npm run dev:web -- --port 5741 --strictPort`, then `http://localhost:5741/?scenario=step-nav&os=mac&size=1440x900&clean`
(VS Code lesson) or `?scenario=step-nav-blender&...` (Blender lesson). In the stage, Next and Continue both move one
step forward, because the mock can't read which step was asked for. The real engine goes to the exact step.

Write down anything that feels slow, confusing or wrong, with the step number.

## Setup (1 min)
- [ ] Start any VS Code lesson with at least 4 steps ("Just teach me" is fine). Keep the lesson panel open on the right.

## 1. Back is easy to find and hit (2 min)
- [ ] Back is at the top of the panel, left of the step dots, as a real button with "Back" and a chevron.
- [ ] On step 1 it is dimmed and does nothing.
- [ ] Hover it: the tooltip says "Previous step" with the Back keycap (⌃⌥←).
- [ ] The bottom keys row has only "Esc hide" and "ask miyagi". No second Back down there.
- [ ] ⌃⌥← still goes back, same as the button.

## 2. A done step keeps its content (3 min)
- [ ] Pass steps 1 and 2. Right after each pass you still see the green check screen and "Next step", as before.
- [ ] On step 3, press Back once. Step 2 shows in full: title, instructions, its code with Copy.
- [ ] A small "Step done" badge with the green check sits at the top right of the step.
- [ ] Select a few words of the instructions or code and use Explain on the selection: it answers.
- [ ] Hint, Show me, Diagram (and Watch on a video lesson) all work on this step.
- [ ] Copy copies the code.

## 3. Return to where you were (3 min)
- [ ] Still on step 2 (from step 3): the white button says "Continue to step 3". Press it: you're back on step 3, with
      its normal "Check my work" and no badge.
- [ ] Press Back twice (step 3 to step 1). A "Next" button shows at the top right of the step row.
- [ ] Press Next: step 2. Press Next again: step 3. On step 3, Next is gone (you can't skip ahead).
- [ ] From step 1, press Enter (focus not in a field): it does what the white button says (Continue to step 3).
- [ ] Your work on step 3 is still in the file after the round trip.

## 4. Blender (1 min, if time allows)
- [ ] Start a Blender lesson, pass a step, go Back. The done step shows its instructions and the badge. "Continue to
      step N" brings you back.

## Light and dark
- [ ] Switch Settings > Appearance between Light and Dark once while on a revisited step: the badge, Back and Next
      read well in both.

## Known limits
- After the app restarts mid-lesson, "latest step" starts again from where the lesson resumes.
- A step you skipped and then revisit keeps "Check my work" as the white button; "Continue to step N" sits under it,
  quieter.

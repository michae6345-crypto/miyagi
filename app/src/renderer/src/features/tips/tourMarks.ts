/**
 * Feature: tips. The first-lesson walkthrough: eight short marks over a sample lesson panel (TourLayer.tsx). Pure data.
 * Copy: calm, 12 words or fewer, lowercase miyagi, the same on a Mac and a PC ("top of your screen", never "the
 * notch"). Keys are drawn from the platform (never typed), option names as their pastel chips (same mapping as the
 * real panel).
 *
 * Refined Nov 21 (Adrian: "the walkthrough can be a bit better"): the sample is now the real lesson panel's shape
 * (header with step dots, the step with its code, Check my work, Need help, the keys line), so every mark points at
 * something the learner will really see. The old fifth mark pointed at an End lesson button the real panel doesn't
 * have; it now points at the keys line, where asking lives.
 */
import type { BodyPart, Side } from './tips'

export type TourTarget = 'island' | 'step' | 'steps' | 'check' | 'help' | 'hide' | 'keys'
/** `action: 'voice'`: the card carries a Turn on button for Talk to bon (off until the learner opts in: features/voice-ask). */
export type TourMark = { id: string; title: string; body: BodyPart[]; target: TourTarget; side: Side; action?: 'voice' }

export const TOUR: readonly TourMark[] = [
  // Dec 6 (Michael): bon guides the tour, so the first card is bon saying hello (CoachMark draws bon on tour cards).
  { id: 'pill', title: 'Hi, I’m bon', body: ['I’ll show you around. miyagi waits up here. Point at it anytime.'], target: 'island', side: 'below' },
  // Dec 6 (founder: "make sure this is helpful and comprehensive"): every part of the panel a learner will use, each
  // mark pointing at exactly that part (the dots, the step, the button, the options, the two keys).
  { id: 'step', title: 'Your step', body: ['Read it here. Then do it in your real app.'], target: 'step', side: 'left' },
  { id: 'steps', title: 'One step at a time', body: ['These dots show how far you are.'], target: 'steps', side: 'left' },
  { id: 'check', title: 'Check my work', body: ['Done? Press it. miyagi checks what you really did.'], target: 'check', side: 'left' },
  { id: 'help', title: 'Stuck?', body: [{ option: 'hint' }, ' nudges, ', { option: 'explain' }, ' tells why, ', { option: 'show_me' }, ' shows you.'], target: 'help', side: 'left' },
  { id: 'hide', title: 'Need room?', body: ['Press ', { key: 'dismiss' }, ' to hide this. miyagi keeps watching.'], target: 'hide', side: 'left' },
  // Dec 6 (founder: "make it obvious you can voice chat with bon at any time, or just click on bon and type"): the last two
  // cards are the two ways to talk to bon, anywhere, lesson or not.
  { id: 'ask', title: 'Type to bon', body: ['Click bon up top, or press ', { key: 'launcher' }, ' in any app.'], target: 'keys', side: 'left' },
  { id: 'talk', title: 'Talk to bon', body: ['Hold ', { key: 'ptt' }, ' and ask out loud. Anytime.'], target: 'island', side: 'below', action: 'voice' }
]

/** The sample lesson (never sent anywhere: the walkthrough starts no lesson). */
export const SAMPLE = {
  title: 'Sample lesson',
  total: 3,
  step: 'Print your first line',
  line: 'Say hello from Python.',
  where: 'Type this in a new file',
  code: "print('hello')"
} as const

/** How long a mark waits for its target to show (the sample panel springs in) before the tour skips it. */
export const TARGET_GRACE_MS = 900

export type MarkPlan = { kind: 'show'; index: number } | { kind: 'wait' } | { kind: 'skip'; to: number } | { kind: 'end' }

/**
 * Which mark to draw now. The island is always there (TourLayer falls back to the top centre). Any other target that
 * isn't on screen is waited for TARGET_GRACE_MS, then skipped for the next mark whose target is there; with none left
 * the tour ends, so it never stalls on a mark with nothing to point at.
 */
export function planMark(index: number, present: (t: TourTarget) => boolean, waitedMs: number, marks: readonly TourMark[] = TOUR): MarkPlan {
  const mark = marks[index]
  if (!mark) return { kind: 'end' }
  const there = (t: TourTarget): boolean => t === 'island' || present(t)
  if (there(mark.target)) return { kind: 'show', index }
  if (waitedMs < TARGET_GRACE_MS) return { kind: 'wait' }
  for (let i = index + 1; i < marks.length; i++) if (there(marks[i].target)) return { kind: 'skip', to: i }
  return { kind: 'end' }
}

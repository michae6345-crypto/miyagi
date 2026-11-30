/**
 * Feature: voice-ask. The answer, in the right-side panel (features/explain-select PanelView.tsx: one slot with a
 * highlight's explanation). bon's mark and the title, the learner's question quoted in one line, 1-4 short lines, then
 * Simpler and More. An answer about an earlier step says which step. Interactive parts carry data-hit.
 */
import type { ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { useLesson } from '../../core/lesson'
import { RightPanel, type PanelContent } from '../explain-select/PanelView'
import { usePanelSlot } from '../explain-select/slot'
import { again, closeAnswer, useVoiceAsk, type VoiceAsk } from './store'

const ERROR_LINE: Record<NonNullable<VoiceAsk['error']>, string> = {
  failed: "Couldn't reach Claude just now.",
  cap: "That's a lot of questions. Try again soon.",
  offline: "miyagi isn't connected yet."
}

export function VoiceAskLayer({ layout }: { layout: Layout }): ReactNode {
  const ask = useVoiceAsk((s) => s.ask)
  const mine = usePanelSlot((s) => s.owner === 'voice')
  const stepId = useLesson((s) => s.stepId)
  return <RightPanel layout={layout} content={ask?.shown && mine ? content(ask, stepId) : undefined} />
}

export function content(ask: VoiceAsk, stepId?: string): PanelContent {
  return {
    id: ask.askId,
    hook: 'voice',
    title: ask.title || 'bon',
    quote: ask.question,
    about: ask.stepId && ask.stepTitle && ask.stepId !== stepId ? `About: ${ask.stepTitle}` : undefined,
    pending: ask.pending,
    pendingLabel: 'Thinking',
    lines: ask.lines,
    error: ask.error ? { kind: ask.error, line: ERROR_LINE[ask.error], retry: ask.error === 'failed' ? () => again(ask.style) : undefined } : undefined,
    options: [
      { label: 'Simpler', busy: ask.pending && ask.style === 'simpler', onClick: () => again('simpler') },
      { label: 'More', busy: ask.pending && ask.style === 'more', onClick: () => again('more') }
    ],
    onClose: closeAnswer
  }
}

/** Feature: onboarding. The recovery card's words (Recovery.tsx). Pure: tested in node (test/permissionOneWindow.test.ts). */
import type { Recovery as RecoveryState } from './store'

const NAME = { screen: 'Screen Recording', accessibility: 'Accessibility' } as const

/** The card's title: a first ask (Accessibility, at the lesson's start: MIC-171) or a grant that went away. */
export function recoveryTitle(rec: Pick<RecoveryState, 'kind' | 'why'>): string {
  if (rec.why === 'first') return 'Let miyagi point at buttons'
  if (rec.why === 'update') return 'Check permissions again'
  return `${NAME[rec.kind]} was turned off`
}

export function recoveryBody(rec: Pick<RecoveryState, 'kind' | 'why'>): string {
  if (rec.why === 'first') return 'Turn on Accessibility for miyagi, or keep going without pointing.'
  if (rec.why === 'update') return `macOS stopped seeing ${NAME[rec.kind]} for miyagi. This often happens after an update. Switch miyagi off and on.`
  return 'Turn it back on. The lesson resumes on its own.'
}


/**
 * Feature: onboarding (A3). The setup rows, live: rowsDerive.ts derives them (pure), useRows feeds it the stores.
 * The first run's quick questions (features/onboarding-quiz) can drop the VS Code row: a learner whose answers need no
 * code (Blender, CAD, spreadsheets only) walks no VS Code step and isn't held back by it (forAnswers). It comes back
 * when the answers change, and a companion already connected always shows.
 */
import { useShallow } from 'zustand/react/shallow'
import { useLesson } from '../../core/lesson'
import { useNeedsVsCode } from '../onboarding-quiz/store'
import { osNow } from './device'
import { deriveRows, forAnswers, type Row } from './rowsDerive'
import { useOnboarding } from './store'

export * from './rowsDerive'

/** The rows, live. */
export function useRows(): Row[] {
  const o = useOnboarding(useShallow((s) => ({ perms: s.perms, health: s.health, asked: s.asked, installing: s.installing, opening: s.opening, companionStale: s.companionStale, companionError: s.companionError, cloud: s.cloud, watching: s.recovery?.kind })))
  const l = useLesson(useShallow((s) => ({ connected: s.connected, localEngine: s.localEngine, cloudStatus: s.keyStatus?.cloud })))
  const { watching, ...rest } = o
  // An open recovery card watches its grant (Onb-Permission-Recovery: that row reads Watching).
  const asked = watching && !rest.asked[watching] ? { ...rest.asked, [watching]: 1 } : rest.asked
  const vscode = useNeedsVsCode()
  return forAnswers(deriveRows({ ...rest, ...l, asked, os: osNow() }), vscode)
}

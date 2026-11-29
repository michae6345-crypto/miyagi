/**
 * Feature: onboarding (A3). The setup rows, live: rowsDerive.ts derives them (pure), useRows feeds it the stores.
 */
import { useShallow } from 'zustand/react/shallow'
import { useLesson } from '../../core/lesson'
import { osNow } from './device'
import { deriveRows, type Row } from './rowsDerive'
import { useOnboarding } from './store'

export * from './rowsDerive'

/** The rows, live. */
export function useRows(): Row[] {
  const o = useOnboarding(useShallow((s) => ({ perms: s.perms, health: s.health, asked: s.asked, installing: s.installing, cloud: s.cloud, watching: s.recovery?.kind })))
  const l = useLesson(useShallow((s) => ({ connected: s.connected, localEngine: s.localEngine, cloudStatus: s.keyStatus?.cloud })))
  const { watching, ...rest } = o
  // An open recovery card watches its grant (Onb-Permission-Recovery: that row reads Watching).
  const asked = watching && !rest.asked[watching] ? { ...rest.asked, [watching]: 1 } : rest.asked
  return deriveRows({ ...rest, ...l, asked, os: osNow() })
}

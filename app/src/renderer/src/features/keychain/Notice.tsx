/**
 * Feature: keychain (Linear MIC-186). The home sidebar's quiet line when this run's sign-in could not be saved (Deny
 * on the Keychain prompt): one sentence pair and Try again, which asks the Keychain again and saves the session.
 * Drawn by features/shell/Sidebar.tsx with the update notice. No hue: a white ring, like every other stall.
 * The learner stays signed in for this run whatever happens; this only stops the next launch asking with no reason.
 */
import type { ReactNode } from 'react'
import { color, status, type2 } from '../../core/theme'
import { QuietButton } from '../../core/ui/atoms'
import { KEYCHAIN_COPY } from './copy'
import { retrySave, useKeychain } from './store'

export function KeychainNotice(): ReactNode {
  const refused = useKeychain((s) => s.refused)
  const busy = useKeychain((s) => s.busy)
  const still = useKeychain((s) => s.still)
  if (!refused) return null
  return (
    <div data-keychain-notice role="status" aria-live="polite" className="flex flex-col" style={{ padding: '6px 4px 8px 8px', gap: 8, marginBottom: 4 }}>
      <div className="flex items-start" style={{ gap: 8 }}>
        <svg aria-hidden width={14} height={14} viewBox="0 0 16 16" className="shrink-0" style={{ marginTop: 2 }}>
          <circle cx="8" cy="8" r="6.4" fill="none" stroke={status.notYet} strokeWidth="1.5" />
        </svg>
        <span className="min-w-0 flex-1" style={{ fontSize: type2.sm, lineHeight: '18px', color: color.label }}>
          {still ? KEYCHAIN_COPY.still : KEYCHAIN_COPY.text}
        </span>
      </div>
      <div style={{ paddingLeft: 22 }}>
        <QuietButton label={KEYCHAIN_COPY.retry} busy={busy} onClick={() => void retrySave()} />
      </div>
    </div>
  )
}

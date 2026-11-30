/**
 * Feature: updates. The home window's quiet notice while an update is staged (agents/auto-install.md): one line at
 * the foot of the sidebar, above Settings (features/shell/Sidebar.tsx draws it where the start-up line goes):
 * the bonsai, "Update ready", and a quiet Restart. Never during a lesson (Restart would be refused then), never a hue.
 * The island's ready card is the louder one; this stays until the update goes in.
 */
import type { ReactNode } from 'react'
import { useLesson } from '../../core/lesson'
import { color, copy, type2 } from '../../core/theme'
import { QuietButton } from '../../core/ui/atoms'
import { MiyagiMark } from '../../core/ui/Mark'
import { NOTICE_COPY } from './install'
import { restart, useUpdates } from './store'

export function UpdateNotice(): ReactNode {
  const ready = useUpdates((s) => (s.view?.phase === 'ready' ? s.view.ready : undefined))
  const busy = useUpdates((s) => s.busy === 'restart')
  const lesson = useLesson((s) => !!s.lesson)
  if (!ready || lesson) return null
  return (
    <div data-upd-notice role="status" className="flex items-center" style={{ minHeight: 40, padding: '0 4px 0 8px', gap: 8, marginBottom: 4 }}>
      <MiyagiMark size={14} />
      <span className="min-w-0 flex-1 truncate" title={`${copy.name} ${ready.version}`} style={{ fontSize: type2.sm, color: color.label }}>
        {NOTICE_COPY.text}
      </span>
      <QuietButton label={NOTICE_COPY.restart} busy={busy} onClick={() => void restart()} />
    </div>
  )
}

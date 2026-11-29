/**
 * Feature: updates. Settings > Updates (agents/auto-install.md): the group the About panel (settings/rows.tsx
 * PanelRows) and the v4 General page (settings/v4/Panels.tsx) show in place of the plain "Check for updates" row.
 *
 *   Install updates automatically   a toggle; greyed out with the reason when this copy can't update itself
 *   Check for updates               Check now, and a caption by phase (install.ts updatesLine) with Restart (staged)
 *                                   or Download (the check-only offer) beside it
 *
 * Built from settings/ui's Group and Row, so it follows the sheet's cards and the v4 page's flat rows alike. Every
 * button is quiet: Settings has no primary action.
 */
import type { ReactNode } from 'react'
import { copy } from '../../core/theme'
import { QuietButton, Toggle } from '../../core/ui/atoms'
import { Group, Row } from '../settings/ui'
import { AUTO_COPY, updatesLine } from './install'
import { checkNow, download, restart, setAuto, useUpdates } from './store'

export function UpdatesGroup({ versioned = false }: { /** The v4 General page has no Version row: the check row names the version. */ versioned?: boolean }): ReactNode {
  const view = useUpdates((s) => s.view)
  const busy = useUpdates((s) => s.busy)
  const auto = view?.auto
  const able = !!auto?.able
  const line = updatesLine(view, busy === 'check')
  return (
    <Group label="Updates" title="Updates">
      <div data-setting="auto-update">
        <Row
          tight
          label={AUTO_COPY.label}
          caption={able ? AUTO_COPY.caption : (auto?.why ?? AUTO_COPY.caption)}
          right={<Toggle label={AUTO_COPY.label} on={able && !!auto?.on} disabled={!able || busy === 'auto'} onChange={(v) => void setAuto(v)} />}
        />
      </div>
      <div data-setting="updates">
        <Row
          label={versioned && view?.current ? `${copy.name} ${view.current}` : 'Check for updates'}
          caption={line.caption}
          right={
            <span className="flex shrink-0 items-center gap-[8px]">
              {line.action === 'restart' && <QuietButton label="Restart" busy={busy === 'restart'} onClick={() => void restart()} />}
              {line.action === 'download' && <QuietButton label="Download" busy={busy === 'download'} onClick={() => void download()} />}
              <QuietButton label="Check now" busy={busy === 'check'} disabled={busy === 'restart'} onClick={() => void checkNow()} />
            </span>
          }
        />
      </div>
    </Group>
  )
}

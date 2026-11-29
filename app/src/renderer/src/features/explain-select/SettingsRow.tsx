/**
 * Feature: explain-select. Settings > General: the "Explain what I highlight" switch (off by default). Drawn with the
 * settings feature's own Group / Row, like features/ambient/Settings.tsx.
 */
import type { ReactNode } from 'react'
import { Toggle } from '../../core/ui/atoms'
import { Group, Row } from '../settings/ui'
import { setOn, useExplainSelect } from './store'

export function ExplainSelectSettings(): ReactNode {
  const on = useExplainSelect((s) => s.on)
  return (
    <Group label="Explain what I highlight">
      <div data-settings-explain-select>
        <Row
          tight
          label="Explain what I highlight"
          caption="Select code in VS Code, then press Explain. Works after a step too."
          right={<Toggle label="Explain what I highlight" on={on} onChange={setOn} />}
        />
      </div>
    </Group>
  )
}

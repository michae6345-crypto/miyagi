/**
 * Feature: voice-ask. Settings > General: the "Talk to bon" switch (off by default). Turning it on starts the listener
 * (it asks for the microphone and keyboard access once, right then) and shows the Push to talk rows with the permission
 * lines (features/ptt SettingsRows.tsx). Mac only.
 */
import type { ReactNode } from 'react'
import { bridge } from '../../bridge'
import { usePrefs } from '../../core/prefs'
import { Toggle } from '../../core/ui/atoms'
import { Keycap } from '../../core/ui/Keycap'
import { Group, Row } from '../settings/ui'
import { usePtt } from '../ptt/store'
import { setOn } from './store'

export function VoiceAskSettings(): ReactNode {
  const on = usePtt((s) => s.voiceAsk)
  const chord = usePrefs((s) => s.ptt.chord)
  if (bridge.platform.os !== 'mac') return null
  return (
    <Group label="Talk to bon">
      <div data-settings-voice-ask>
        <Row
          tight
          label="Talk to bon"
          caption={
            <span className="inline-flex flex-wrap items-center gap-[6px]">
              Hold <Keycap k={chord === 'control+option' ? 'ptt_alt' : 'ptt'} size="sm" /> and ask bon. Your words go to Claude.
            </span>
          }
          right={<Toggle label="Talk to bon" on={on} onChange={setOn} />}
        />
      </div>
    </Group>
  )
}

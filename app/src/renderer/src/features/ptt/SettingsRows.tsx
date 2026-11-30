/**
 * Feature: ptt. Settings > General rows for push to talk, drawn into General's own groups (neutral chrome, no hue):
 *
 *   Push to talk   toggle, "Hold to ask. Speech stays on this Mac."
 *   Shortcut       Control + Option (⌃⌥, since Nov 29); its keycap from bridge.platform.keys. A key with it is that shortcut
 *   Microphone / Input monitoring   the state from the helper's perm events. Allow raises the macOS prompt (an explicit
 *                  click: mic, then input); when macOS says denied the way back is the Privacy pane (Open settings).
 *
 * Only on macOS with PTT_ENABLED. The rows read the same PttState main broadcasts (store.ts).
 */
import { Keyboard, Mic } from 'lucide-react'
import type { ReactNode } from 'react'
import { PTT_ENABLED } from '../../../../common/flags'
import { bridge } from '../../bridge'
import { setPrefs, usePrefs } from '../../core/prefs'
import { Keycap } from '../../core/ui/Keycap'
import { QuietButton, StatusGlyph, Toggle } from '../../core/ui/atoms'
import { color, type2 } from '../../core/theme'
import { Group, OnWord, Row } from '../settings/ui'
import { usePtt } from './store'

/** Built in (PTT_ENABLED), or the learner opted in to Talk to bon (features/voice-ask): then the rows show too. */
export const pttAvailable = (voiceAsk = usePtt.getState().voiceAsk): boolean => (PTT_ENABLED || voiceAsk) && bridge.platform.os === 'mac'

type Perm = 'granted' | 'denied' | 'undetermined' | 'unknown'

function PermWord({ state, onAllow, pane }: { state: Perm; onAllow: () => void; pane: 'mic' | 'input' }): ReactNode {
  if (state === 'unknown') return null
  if (state === 'granted') return <OnWord />
  return (
    <span className="flex shrink-0 items-center gap-[12px]">
      <span className="flex items-center gap-[8px] whitespace-nowrap" style={{ fontSize: type2.xs, color: color.text }}>
        <StatusGlyph state="notyet" size={12} />
        Not yet
      </span>
      {/* Input monitoring reads "denied" before it was ever asked, so it keeps Allow beside Open settings; a denied microphone only has the pane. */}
      {/* A microphone that reads denied may be a stale grant from an older install: Allow resets miyagi's row and asks again. */}
      <QuietButton label="Allow" onClick={onAllow} />
      {state === 'denied' && <QuietButton label="Open settings" onClick={() => void bridge.invoke('ptt:open-settings', pane).catch(() => undefined)} />}
    </span>
  )
}

/** The Push to talk group for General (null where it doesn't apply). */
export function PushToTalk(): ReactNode {
  const ptt = usePrefs((s) => s.ptt)
  const perms = usePtt((s) => s.ptt.perms)
  const available = usePtt((s) => s.ptt.available)
  const voiceAsk = usePtt((s) => s.voiceAsk)
  if (!pttAvailable(voiceAsk)) return null
  const allow = (which: 'mic' | 'input' | 'both'): void => void bridge.invoke('ptt:allow', which).catch(() => undefined)
  // Talk to bon (features/voice-ask) needs the keys: while it is on, it is the switch (main listens for the chord
  // whatever prefs.ptt.enabled says), so this toggle is not shown and the shortcut and permission rows stay.
  const keysOn = ptt.enabled || voiceAsk
  return (
    <Group label="Push to talk">
      {!voiceAsk && (
        <Row
          tight
          icon={Mic}
          label="Push to talk"
          caption="Hold to ask. Speech stays on this Mac."
          right={<Toggle label="Push to talk" on={ptt.enabled} onChange={(v) => setPrefs({ ptt: { ...ptt, enabled: v } })} />}
        />
      )}
      {/* One chord since Nov 29: Control+Option (⌃⌥). A key pressed with it (⌃⌥E ...) is that shortcut, not a hold. */}
      {keysOn && <Row icon={Keyboard} label="Shortcut" caption="Hold to talk. With another key, it is that shortcut." right={<Keycap k="ptt" size="sm" />} />}
      {keysOn && !available && perms.input === 'unknown' && (
        // Talk to bon starts the listener when it is turned on (no reopen needed): it says Starting until the helper is up.
        <Row label="Listener" caption={voiceAsk ? 'Starting. If this stays, turn Talk to bon off and on.' : 'Not running. Quit and reopen miyagi to start it.'} right={null} />
      )}
      {keysOn && <Row label="Microphone" caption="To hear your question." right={<PermWord pane="mic" state={perms.mic} onAllow={() => allow(perms.input === 'granted' ? 'mic' : 'both')} />} />}
      {keysOn && <Row label="Input monitoring" caption="To notice the shortcut in any app." right={<PermWord pane="input" state={perms.input} onAllow={() => allow('input')} />} />}
    </Group>
  )
}

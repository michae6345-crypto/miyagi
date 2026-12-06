/**
 * Feature: settings, Apps panel (integrations, Dec 6). The consent step for Terminal.app / iTerm2: "Read Terminal
 * commands" adds one guarded line to the learner's ~/.zshrc (main/features/shellHook.ts) so miyagi sees the commands
 * they run and their exit codes, during lessons only (server/workspace/shell_hook.py). Off by default; turning it off
 * removes the line. Nothing writes the learner's shell config without this toggle.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { bridge, isElectron } from '../../../bridge'
import { Toggle } from '../../../core/ui/atoms'
import { Row } from '../ui'
import { TERMINAL_HOOK } from './facts'

type HookStatus = { on: boolean; files: string[] }

export function TerminalHookRow(): ReactNode {
  const [on, setOn] = useState(false)
  const [note, setNote] = useState<string>()
  useEffect(() => {
    if (!isElectron) return
    bridge
      .invoke('shellHook:status')
      .then((s) => setOn((s as HookStatus | undefined)?.on === true))
      .catch(() => setNote('Not ready yet.'))
  }, [])
  const change = (v: boolean): void => {
    if (!isElectron) return setOn(v)
    bridge
      .invoke('shellHook:set', v)
      .then((s) => {
        setOn((s as HookStatus | undefined)?.on === true)
        setNote(undefined)
      })
      .catch(() => setNote(TERMINAL_HOOK.failed))
  }
  return (
    <div data-app="terminal-hook">
      <Row tight label={TERMINAL_HOOK.label} caption={note ?? TERMINAL_HOOK.caption} right={<Toggle label={TERMINAL_HOOK.label} on={on} onChange={change} />} />
    </div>
  )
}

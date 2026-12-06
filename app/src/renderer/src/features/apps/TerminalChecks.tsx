/**
 * Feature: apps. Exact Terminal checks, on the VS Code app page (Dec 6, integrations; the founder's call: "yes, with a
 * consent screen"). VS Code's own terminal is already checked exactly; this asks before miyagi may do the same for
 * Terminal.app / iTerm2 by adding one line to ~/.zshrc (main/features/shellhook.ts).
 *
 *   off        what it does, in two lines, and Turn on
 *   asking     the consent: exactly what changes and what is noted, then Allow or Not now. Nothing happens before.
 *              The hook's records take VS Code's terminal path in the engine (main.py _shell_loop -> companion_event):
 *              a run in the lesson folder is graded like one in VS Code, and the coach (Claude, through miyagi-cloud)
 *              may get its command when it explains it, so the consent says so. Other folders' runs are not graded.
 *   on         "On" with Turn off (the line comes out of ~/.zshrc)
 *   no zsh     one line: it needs zsh; VS Code's terminal is checked exactly anyway
 *
 * Chrome stays neutral (QuietButton): it is a setting, not the page's one action.
 */
import { Check, SquareTerminal } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { bridge } from '../../bridge'
import { color, radius2, surface, type2 } from '../../core/theme'
import { QuietButton } from '../../core/ui/buttons'
import { meta } from '../plans/ui'
import { viewOf, type ShellStatus } from './model'

export function TerminalChecks(): ReactNode {
  const [st, setSt] = useState<ShellStatus | null | undefined>(undefined)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = (): void => {
    bridge
      .invoke<ShellStatus>('shellhook:status')
      .then((s) => setSt(s && typeof s === 'object' ? s : null))
      .catch(() => setSt(null))
  }
  useEffect(load, [])

  const act = (channel: 'shellhook:install' | 'shellhook:remove'): void => {
    setBusy(true)
    setError(null)
    bridge
      .invoke<{ ok: boolean; error?: string }>(channel)
      .then((r) => {
        if (!r?.ok) setError(r?.error ? `Couldn’t change it: ${r.error}` : 'Couldn’t change it. Try again.')
        setAsking(false)
        load()
      })
      .catch(() => setError('Couldn’t change it. Try again.'))
      .finally(() => setBusy(false))
  }

  const view = viewOf(st, asking)
  if (view === 'loading' || view === 'gone') return null
  const rc = st?.rc ?? '~/.zshrc'

  return (
    <section data-terminal-checks={view} className="flex flex-col" style={{ gap: 12 }}>
      <h2 className="m-0" style={{ fontSize: type2.lg, lineHeight: '24px', fontWeight: 600, color: color.text }}>
        Terminal app
      </h2>
      <div className="flex flex-wrap items-center" style={{ gap: 16, padding: 16, borderRadius: radius2.card, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}` }}>
        <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 36, height: 36, borderRadius: radius2.control, background: surface.well, color: color.text }}>
          {view === 'on' ? <Check size={18} strokeWidth={2.2} /> : <SquareTerminal size={18} strokeWidth={1.7} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 4, minWidth: 220 }}>
          {view === 'off' && (
            <>
              <span style={{ fontSize: type2.md, fontWeight: 600, color: color.text }}>Check Terminal runs exactly</span>
              <span style={meta}>miyagi sees each command and whether it worked.</span>
            </>
          )}
          {view === 'asking' && (
            <>
              <span style={{ fontSize: type2.md, fontWeight: 600, color: color.text }}>Add one line to {rc}?</span>
              <span style={meta}>It notes commands and exit codes, only during a lesson.</span>
              <span style={meta}>Commands in your lesson folder may go to Anthropic for checking.</span>
            </>
          )}
          {view === 'on' && (
            <>
              <span style={{ fontSize: type2.md, fontWeight: 600, color: color.text }}>On: Terminal runs are checked exactly</span>
              <span style={meta}>Only during a lesson. Turning off removes the line from {rc}.</span>
            </>
          )}
          {view === 'unsupported' && (
            <>
              <span style={{ fontSize: type2.md, fontWeight: 600, color: color.text }}>Exact Terminal checks need zsh</span>
              <span style={meta}>Your shell is {st?.shell}. VS Code’s terminal is checked exactly.</span>
            </>
          )}
          {error && (
            <span role="alert" style={{ ...meta, color: color.text }}>
              {error}
            </span>
          )}
        </div>
        <span className="flex shrink-0" style={{ gap: 8 }}>
          {view === 'off' && <QuietButton label="Turn on" onClick={() => setAsking(true)} />}
          {view === 'asking' && (
            <>
              <QuietButton label="Not now" onClick={() => setAsking(false)} disabled={busy} />
              <QuietButton label="Allow" onClick={() => act('shellhook:install')} busy={busy} disabled={busy} />
            </>
          )}
          {view === 'on' && <QuietButton label="Turn off" onClick={() => act('shellhook:remove')} disabled={busy} />}
        </span>
      </div>
    </section>
  )
}

/**
 * The iPad workspace: miyagi's own editor beside the lesson panel (docs/IPAD.md, shape A).
 * Left of the panel: the file, a Run button and what the program printed. The lesson panel (features/drawer) docks on
 * the right exactly as on the Mac, so "Check my work", Hint and Explain are the Mac's own buttons.
 *
 * Chrome stays neutral (BRAND.md): Run is a quiet button, the panel's "Check my work" stays the one primary action.
 * No red for errors: a traceback is just the output, in the label color.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Layout } from '../../../../preload/api'
import { bridge } from '../../bridge'
import { panelRect } from '../../core/dock'
import { color, font } from '../../core/theme'
import { Spinner } from '../../core/ui/atoms'

/** What ipad/src/engine.ts answers to `workspace:run`, and broadcasts as `workspace:output` after Check my work. */
export type RunResult = { stdout: string; stderr: string; exitCode: number; ms: number }

const INSET = 16

export function Workspace({ layout }: { layout: Layout }): ReactNode {
  const panel = panelRect(layout)
  const top = panel.y
  const right = Math.max(INSET, layout.width - panel.x + INSET)
  const [file, setFile] = useState('main.py')
  const [code, setCode] = useState('')
  const [out, setOut] = useState<RunResult | undefined>()
  const [running, setRunning] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bridge
      .invoke<{ file: string; code: string } | undefined>('workspace:open')
      .then((r) => {
        if (!r) return
        setFile(r.file)
        setCode(r.code)
      })
      .catch(() => undefined)
    const offOut = bridge.onFeature('workspace:output', (r) => setOut(r as RunResult))
    // The engine replaces the file (a new lesson): take its text as the learner's own.
    const offSet = bridge.onFeature('workspace:set', (p) => {
      const next = p as { file: string; code: string }
      setFile(next.file)
      setCode(next.code)
    })
    return () => {
      offOut()
      offSet()
    }
  }, [])

  // Every change goes to the engine at once (an in-process call on iPad): the panel's Check my work must grade the
  // file exactly as it is on screen, with no debounce window where it would grade an older copy.
  const edit = (next: string): void => {
    setCode(next)
    void bridge.invoke('workspace:code', { code: next }).catch(() => undefined)
  }

  const run = useCallback(async (): Promise<void> => {
    if (running) return
    setRunning(true)
    try {
      await bridge.invoke('workspace:code', { code: area.current?.value ?? code })
      setOut(await bridge.invoke<RunResult>('workspace:run'))
    } catch {
      setOut({ stdout: '', stderr: 'Python is not ready yet. Try again in a moment.', exitCode: 1, ms: 0 })
    } finally {
      setRunning(false)
    }
  }, [code, running])

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // ⌘↵ runs (a hardware keyboard on the iPad); Tab indents four spaces instead of leaving the field.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void run()
      return
    }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      const t = e.currentTarget
      const { selectionStart: a, selectionEnd: b } = t
      const next = t.value.slice(0, a) + '    ' + t.value.slice(b)
      edit(next)
      requestAnimationFrame(() => t.setSelectionRange(a + 4, a + 4))
    }
  }

  const printed = out ? [out.stdout, out.stderr].filter((s) => s.trim()).join('\n') : ''

  return (
    <div style={{ position: 'absolute', inset: 0, background: 'var(--l-base)', fontFamily: font.ui }}>
      <div
        data-hit
        style={{
          position: 'absolute',
          left: INSET,
          top,
          right,
          bottom: INSET,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--l-raised)',
          border: `1px solid ${color.hairline}`,
          borderRadius: 20,
          overflow: 'hidden'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px 10px 18px', borderBottom: `1px solid ${color.hairline}` }}>
          <span style={{ color: color.label, fontSize: 14, fontFamily: font.mono, flex: 1, minWidth: 0 }}>{file}</span>
          <button
            type="button"
            onClick={() => void run()}
            aria-label="Run the program"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              minHeight: 36,
              padding: '0 16px',
              borderRadius: 10,
              border: `1px solid ${color.hairline}`,
              background: 'transparent',
              color: color.text,
              fontFamily: font.ui,
              fontSize: 15,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {running ? <Spinner size={14} c={color.text} /> : <RunGlyph />}
            {running ? 'Running' : 'Run'}
          </button>
        </div>
        <textarea
          ref={area}
          value={code}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={onKey}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label={`Code in ${file}`}
          style={{
            flex: 1,
            minHeight: 0,
            resize: 'none',
            border: 0,
            outline: 'none',
            padding: '16px 18px',
            background: 'transparent',
            color: color.text,
            fontFamily: font.mono,
            fontSize: 16,
            lineHeight: 1.55,
            tabSize: 4,
            whiteSpace: 'pre',
            overflow: 'auto'
          }}
        />
        <div style={{ borderTop: `1px solid ${color.hairline}`, background: 'var(--l-base)', maxHeight: '38%', minHeight: 96, display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '8px 18px 0', fontSize: 13, color: color.faint }}>Output</div>
          <pre
            aria-live="polite"
            style={{
              margin: 0,
              padding: '6px 18px 14px',
              overflow: 'auto',
              fontFamily: font.mono,
              fontSize: 14,
              lineHeight: 1.5,
              color: out && out.exitCode !== 0 ? color.label : color.text,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere'
            }}
          >
            {out ? printed || 'Ran. Nothing was printed.' : <span style={{ color: color.faint }}>Run your code to see what it prints.</span>}
          </pre>
        </div>
      </div>
    </div>
  )
}

function RunGlyph(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
    </svg>
  )
}

/**
 * Feature: onboarding. What the v4 setup page shows beside and around a guided step (Guided.tsx), pure: no React, no
 * reads, no sends, so test/onboardingV4.test.ts checks it with node --test.
 *
 *   stepRail   the quiet rail's how-to: a label and two or three numbered lines (a name and one line under it), in
 *              miyagi's voice (calm, short, lowercase "miyagi", no em dash, 12 words a line at most). The engine has none.
 *   stepGroup  the live rows a step shows: both macOS grants side by side on either grant step (each with its check
 *              mark, Adrian's ui-next onboard-2), the step's own row otherwise.
 *   waitLabel  the disabled primary of a step that is not yet on and has nothing to click: what it waits on (the
 *              engine started in Terminal, a connection), or undefined when no wait is honest (Move to Applications,
 *              the cloud paused or used up): then the step shows no primary at all, never "Waiting for the engine".
 */
import type { Row } from './rows'

export type RailCopy = { title: string; lines: ReadonlyArray<readonly [name: string, line: string]> }

export function stepRail(row: Pick<Row, 'id' | 'action'> & Partial<Pick<Row, 'word'>>): RailCopy | undefined {
  if (row.id === 'screen')
    return {
      title: 'To turn on Screen Recording',
      lines: [
        ['Press Allow', 'System Settings opens.'],
        ['Switch miyagi on', 'Privacy & Security, then Screen Recording.'],
        ['Restart miyagi', 'macOS turns it on after a restart.']
      ]
    }
  if (row.id === 'accessibility')
    return {
      title: 'To turn on Accessibility',
      lines: [
        ['Open System Settings', 'The button on the left opens it.'],
        ['Switch miyagi on', 'Privacy & Security, then Accessibility.'],
        ['Come back here', 'This turns green by itself.']
      ]
    }
  if (row.id === 'companion')
    return {
      title: 'To connect VS Code',
      lines:
        row.action?.id === 'get-vscode'
          ? [
              ['Get VS Code', 'Install it, then open it once.'],
              ['Come back here', 'miyagi looks for it by itself.']
            ]
          : row.action?.id === 'open-vscode' || row.word === 'Opening VS Code'
          ? [
              ['Open VS Code', 'Click Open if macOS asks.'],
              ['Come back here', 'miyagi adds it by itself.']
            ]
          : [
              ['Install in VS Code', 'One click adds it to VS Code.'],
              ['Come back here', 'This turns green by itself.']
            ]
    }
  return undefined
}

const GRANTS: ReadonlyArray<Row['id']> = ['screen', 'accessibility']

export function stepGroup<R extends Pick<Row, 'id'>>(row: R, steps: readonly R[]): R[] {
  if (GRANTS.includes(row.id)) return steps.filter((s) => GRANTS.includes(s.id))
  return [row]
}

const WAITS: Record<NonNullable<Row['wait']>, string> = { engine: 'Waiting for the engine', connection: 'Waiting for a connection' }

export function waitLabel(row: Pick<Row, 'state' | 'action' | 'wait'>): string | undefined {
  if (row.state !== 'notyet' || row.action) return undefined
  return row.wait ? WAITS[row.wait] : undefined
}

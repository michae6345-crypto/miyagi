/**
 * Feature: drawer (v2). "Fit VS Code beside" (Nov 28; reported by Adrian Nov 15, A12, Eyuel Nov 26 and Nov 28 "it
 * needs to lock", plan #301): once the learner moved, maximized or full-screened VS Code, the lesson panel covered its
 * code, Run button and terminal, and the engine leaves such a window alone for good. This is the learner's way back.
 *
 *   layout.editor (engine)   where the lesson's VS Code window is, and whether it is in macOS full screen
 *   fitOffered(editor, panel) pure: show the button only while that window reaches under the open panel
 *   useFitOffered()          the header's hook: the panel rect from core/dock, the editor from layout.editor
 *   fitBeside()              send layout.fit (only when engine.hello lists it). The engine lays VS Code out beside the
 *                            panel; in full screen it answers with a one-line card instead (never forces an exit)
 */
import { create } from 'zustand'
import { cmd } from '../../../../../common/wire'
import { bridge } from '../../../bridge'
import { onMessage, onUi } from '../../../core/bus'
import { useDock } from '../../../core/dock'
import { isUsableRect, type Rect } from '../../../core/geometry'
import { canSend, useCapability } from '../../../core/lesson'

/** The button's label (<= 4 words). */
export const FIT_LABEL = 'Fit VS Code beside'
/** Overlap smaller than this (points, either way) is a window edge touching the panel, not VS Code under it. */
export const FIT_MIN_OVERLAP = 12

export type EditorLayout = { rect?: Rect; fullscreen?: boolean }

export const useEditorLayout = create<EditorLayout>(() => ({}))

/** Does the lesson's VS Code window reach under the open panel? Pure (screen points, top-left origin). */
export function fitOffered(editor: EditorLayout | undefined, panel: Rect | undefined, panelOpen = true): boolean {
  if (!panelOpen || !editor || !isUsableRect(editor.rect) || !isUsableRect(panel)) return false
  const r = editor.rect
  const w = Math.min(r.x + r.w, panel.x + panel.w) - Math.max(r.x, panel.x)
  const h = Math.min(r.y + r.h, panel.y + panel.h) - Math.max(r.y, panel.y)
  return w >= FIT_MIN_OVERLAP && h >= FIT_MIN_OVERLAP
}

/** The header's hook: true while the button should show. */
export function useFitOffered(): boolean {
  const can = useCapability('layout.fit')
  const editor = useEditorLayout()
  const open = useDock((s) => s.open && !s.collapsed)
  const rect = useDock((s) => s.rect)
  return can && fitOffered(editor, rect, open)
}

/** The learner pressed it: ask the engine to lay VS Code out beside the panel. -> whether it was sent. */
export function fitBeside(): boolean {
  if (!canSend('layout.fit')) return false
  bridge.send(cmd('layout.fit', {}))
  return true
}

onMessage('layout.editor', (p) => {
  useEditorLayout.setState({ rect: isUsableRect(p?.rect) ? p.rect : undefined, fullscreen: !!p?.fullscreen }, true)
})
onMessage('lesson.ended', () => useEditorLayout.setState({}, true))
onUi('reset', () => useEditorLayout.setState({}, true))

/**
 * Feature: workspace (iPad, shape A in docs/IPAD.md). miyagi owns the workspace: a code editor, a Run button and the
 * program's output, to the LEFT of the docked lesson panel. The lesson panel, the island and the cards are the same
 * ones the Mac shows; only the editor is new.
 *
 * It draws nothing on the Mac or Windows: it turns on only when the iPad shell's bridge is present
 * (`window.tut.device === 'ipad'`, set by ipad/src/host.ts), or in the browser stage with `?ipad` for a look.
 * The engine side lives in the iPad shell: `workspace:open`, `workspace:code` and `workspace:run` are feature channels
 * (bridge.invoke), answered by ipad/src/engine.ts. Nothing here is in shared/contracts: the Mac engine never sees them.
 */
import { defineFeature } from '../../core/registry'
import { isIpad } from './ipad'
import { Workspace } from './Workspace'

export default defineFeature({
  id: 'workspace',
  // Under everything else in the overlay (the island is z 50): the editor is the "desktop" the panel docks beside.
  overlayLayers: isIpad() ? [{ id: 'workspace', z: 1, Component: Workspace }] : []
})

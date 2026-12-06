/**
 * Feature: settings, v4 page (Nov 24). The pure half of data.ts (no bridge, so tests import it): the Apps list, the
 * words under each app, the cache size, and the Delete account ask.
 *
 * `APPS` is a LOCAL TYPED PLACEHOLDER until the ui-v4 contract (shared/contracts/UI-V4.md, plans catalog) lands: the
 * apps a plan can use, how miyagi reads each, and how many catalog plans use it (counted from docs/ui-next/catalog on
 * origin/adrian/ui-next, Nov 24). Engine health (vscode, jupyter, any other id it reports) overrides the placeholder
 * status in the panel; only an ok health item says Connected (no item: "Reads exactly" or "Screen only").
 */

import type { DataInventory, PlanToolId } from '../../../../../../../shared/contracts/events'

export type AppGroup = 'Code' | 'Sheets and design' | '3D and CAD' | 'Games' | 'Everything else'
/**
 * connected: read exactly through the editor or the terminal; screen: miyagi looks at the window.
 * No "connect" kind (Nov 25, app-ready-copy): the app has no way to set up an add-on yet, so a Connect button could
 * only ever say it wasn't ready. Blender, FreeCAD, Fusion and Onshape read as Screen only until the engine's health
 * reports their add-on ok, and then the row says Connected like any other.
 */
export type AppHow = 'connected' | 'screen'
export type AppRow = { id: PlanToolId | 'photoshop' | 'video' | 'notion' | 'other'; name: string; group: AppGroup; reads?: string; how: AppHow; plans?: number }

export const APP_GROUPS: readonly AppGroup[] = ['Code', 'Sheets and design', '3D and CAD', 'Games', 'Everything else']

export const APPS: readonly AppRow[] = [
  { id: 'vscode', name: 'VS Code', group: 'Code', reads: 'Reads your files and the terminal.', how: 'connected', plans: 14 },
  { id: 'jupyter', name: 'Jupyter', group: 'Code', reads: 'Reads each cell and its output, here or in the browser.', how: 'connected', plans: 7 },
  { id: 'terminal', name: 'Terminal', group: 'Code', reads: 'Reads commands and exit codes. Terminal.app needs your OK.', how: 'connected', plans: 2 },
  { id: 'docker', name: 'Docker', group: 'Code', reads: 'Reads your containers, images and compose services.', how: 'connected', plans: 1 },
  { id: 'xcode', name: 'Xcode', group: 'Code', reads: 'Reads your project, targets and Swift files.', how: 'connected', plans: 2 },
  { id: 'rstudio', name: 'RStudio', group: 'Code', reads: 'Reads the R scripts and notebooks you save.', how: 'connected', plans: 1 },
  { id: 'arduino', name: 'Arduino IDE', group: 'Code', reads: 'Reads your sketch and whether it builds.', how: 'connected', plans: 1 },
  { id: 'excel', name: 'Excel', group: 'Sheets and design', reads: 'Reads the cells and formulas you save.', how: 'connected', plans: 1 },
  { id: 'sheets', name: 'Google Sheets', group: 'Sheets and design', reads: 'Reads the sheet you link below.', how: 'connected', plans: 1 },
  { id: 'figma', name: 'Figma', group: 'Sheets and design', reads: 'Reads your design through the miyagi plugin.', how: 'connected', plans: 1 },
  { id: 'photoshop', name: 'Photoshop', group: 'Sheets and design', reads: 'Reads the layers you save.', how: 'connected' },
  { id: 'blender', name: 'Blender', group: '3D and CAD', how: 'screen', plans: 3 },
  { id: 'freecad', name: 'FreeCAD', group: '3D and CAD', how: 'screen', plans: 2 },
  { id: 'fusion', name: 'Fusion', group: '3D and CAD', how: 'screen', plans: 1 },
  { id: 'onshape', name: 'Onshape', group: '3D and CAD', reads: 'Reads your features, parts and mates with your keys.', how: 'connected', plans: 1 },
  { id: 'unity', name: 'Unity', group: 'Games', reads: 'Reads the scenes, prefabs and scripts you save.', how: 'connected', plans: 1 },
  { id: 'godot', name: 'Godot', group: 'Games', reads: 'Reads the scenes and scripts you save.', how: 'connected', plans: 1 },
  { id: 'notion', name: 'Notion', group: 'Everything else', reads: 'Reads pages you share with miyagi.', how: 'connected' },
  { id: 'video', name: 'Video editors', group: 'Everything else', reads: 'Shotcut, Kdenlive, OpenShot, Premiere, Final Cut and Resolve timelines you save.', how: 'connected' },
  { id: 'other', name: 'Any other app', group: 'Everything else', reads: 'Lessons still work.', how: 'screen' }
]

/**
 * Apps › Terminal's consent row (TerminalHook.tsx, Dec 6): turning it on adds one line to ~/.zshrc so miyagi reads
 * the commands run in Terminal.app / iTerm2 and their exit codes, during lessons only. ≤ 12 words each.
 */
export const TERMINAL_HOOK = {
  label: 'Read Terminal commands',
  caption: 'Adds one line to ~/.zshrc. Commands logged during lessons only.',
  failed: 'Couldn’t change your shell settings.'
} as const

/**
 * Apps › Connect (Connections.tsx, Dec 6): the learner's opt-in links to cloud apps and the Figma plugin. ≤ 12 words each.
 */
export const CONNECT = {
  group: 'Connect your accounts',
  sheets: 'Share the sheet with Anyone with the link, then paste it.',
  sheetsOn: 'miyagi reads the newest linked sheet.',
  notion: 'Paste an integration secret. Share your lesson pages with it.',
  notionOn: 'Connected. miyagi reads only pages you shared with it.',
  onshape: 'Paste read-only API keys from the Onshape developer portal.',
  onshapeOn: 'Connected. miyagi reads your newest document.',
  figma: 'In Figma: Plugins, Development, Import plugin from manifest.',
  figmaMissing: 'Restart miyagi, then try again.',
  failed: 'Couldn’t save that. Try again.',
  privacy: 'Kept on this Mac. Sent only to that app.'
} as const

/** "Used by 14 plans." */
export const usedBy = (n?: number): string => (n ? `Used by ${n} ${n === 1 ? 'plan' : 'plans'}.` : '')

/** The caption under an app: what it reads, then what uses it. */
export const appCaption = (a: AppRow): string => [a.reads, usedBy(a.plans)].filter(Boolean).join(' ')

/** "212 MB". */
export function size(bytes?: number): string | undefined {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return undefined
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** What Your data shows, from the engine's `data` inventory (ui-v4 contract, data.get) when it answered. */
export type YourData = { cacheBytes?: number; folder: string; lessons?: number; canClearCache?: boolean; canClearHistory?: boolean; fromEngine?: boolean }

/** The contract's inventory to the panel's rows: the lesson folder's path and count, the cache's size and whether the
 * engine can really clear it (canDelete; the app offers Clear only then). */
export function fromInventory(inv: DataInventory): YourData {
  const folder = inv.items.find((i) => i.id === 'lesson_folder')
  const cache = inv.items.find((i) => i.id === 'lesson_cache')
  return {
    folder: folder?.path || '~/miyagi',
    lessons: folder?.count ?? undefined,
    cacheBytes: cache?.bytes ?? undefined,
    canClearCache: !!inv.canDelete?.includes('lesson_cache'),
    canClearHistory: !!inv.canDelete?.includes('progress'),
    fromEngine: true
  }
}

/** Your data's Delete account opens the Privacy panel straight on its two-step confirm. A moment, not a flag: React's
 * strict mode runs a state initializer twice, and a later visit must open plain. */
let deleteAskAt = 0
export const askDelete = (): void => {
  deleteAskAt = Date.now()
}
export const takeDeleteAsk = (): boolean => Date.now() - deleteAskAt < 1500

/** A chord split into its keys (⌥Space -> ⌥ and Space, Alt+Space -> Alt and Space), one cap each, as the mock draws it. */
export function splitKeys(label: string): string[] {
  return label.match(/[⌃⌥⇧⌘]|[^⌃⌥⇧⌘+\s]+/g) ?? []
}

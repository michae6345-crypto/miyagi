/**
 * Feature: apps, browser stage only: stands in for main's apps:installed (main/features/apps.ts).
 *
 *   ?apps=mixed (default)  VS Code, Blender and Excel on this Mac, FreeCAD and Fusion not
 *   ?apps=all | none       every app installed, or none
 *   ?apps=unknown          main can't tell (Windows): the default list falls back to the learner's lessons
 *   ?shell=off (default) | on | bash   main's shellhook:* (exact Terminal checks): not on yet, on, or no zsh
 */
import { isElectron, registerWebHandler } from '../../bridge'

const STAGE: Record<string, Record<string, boolean>> = {
  mixed: { vscode: true, blender: true, freecad: false, fusion: false, excel: true },
  all: { vscode: true, blender: true, freecad: true, fusion: true, excel: true },
  none: { vscode: false, blender: false, freecad: false, fusion: false, excel: false },
  unknown: {}
}

if (!isElectron) {
  const pick = new URLSearchParams(location.search).get('apps') ?? 'mixed'
  registerWebHandler('apps:installed', () => STAGE[pick] ?? STAGE.mixed)
}

if (!isElectron) {
  const pick = new URLSearchParams(location.search).get('shell') ?? 'off'
  const st = { supported: pick !== 'bash', shell: pick === 'bash' ? 'bash' : 'zsh', installed: pick === 'on', rc: '~/.zshrc' }
  registerWebHandler('shellhook:status', () => ({ ...st }))
  registerWebHandler('shellhook:install', () => ((st.installed = st.supported), { ok: st.supported }))
  registerWebHandler('shellhook:remove', () => ((st.installed = false), { ok: true }))
}

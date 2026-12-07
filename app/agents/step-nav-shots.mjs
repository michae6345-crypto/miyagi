// Headless shots for the step navigation fix (app/agents/beta-feedback-steps.md, MIC-155). Headless Chromium only.
// usage:  node app/agents/step-nav-shots.mjs <base url> <out dir>
//   base  the web stage, e.g. http://localhost:5741 (npm run dev:web -- --port 5741 --strictPort)
// For each lesson (VS Code: scenario step-nav, Blender: step-nav-blender) and each theme (light, dark):
//   *-revisited  step 2 after one Back from step 3: its content, the "Step done" badge, Back, Next, "Continue to step 3"
//   *-jumpback   after "Continue to step 3": back on the latest step, its work state, no Next
// Each shot is the lesson panel with a margin, at 2x. Playwright comes from PW_DIR (default ~/miyagi/tools/playwright).
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pw = process.env.PW_DIR ?? join(homedir(), 'miyagi', 'tools', 'playwright')
const { chromium } = await import(pathToFileURL(join(pw, 'node_modules', '@playwright', 'test', 'index.mjs')).href)
const [base, outDir] = process.argv.slice(2)
if (!base || !outDir) throw new Error('usage: node step-nav-shots.mjs <base url> <out dir>')

const b = await chromium.launch({ headless: true })
const lessons = [
  { name: 'vscode', scenario: 'step-nav' },
  { name: 'blender', scenario: 'step-nav-blender' }
]
const report = []

async function panelShot(p, file) {
  await p.waitForTimeout(900)
  const box = await p.locator('[data-part="lesson-panel"]').first().boundingBox()
  if (!box) throw new Error(`no panel for ${file}`)
  const m = 24
  await p.screenshot({ path: `${outDir}/${file}.png`, clip: { x: box.x - m, y: Math.max(0, box.y - m), width: box.width + 2 * m, height: box.height + 2 * m } })
  console.log('shot', file)
}

for (const l of lessons) {
  for (const theme of ['light', 'dark']) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: theme })
    const errs = []
    p.on('pageerror', (e) => errs.push(String(e)))
    const q = new URLSearchParams({ scenario: l.scenario, os: 'mac', size: '1440x900', appearance: theme })
    await p.goto(`${base}/?${q}&clean`, { waitUntil: 'networkidle' })
    await p.evaluate((t) => (document.documentElement.dataset.appearance = t), theme)
    // An app lesson (Blender) starts with the panel collapsed to the pill, out of the app's way: open it as a learner would.
    await p.waitForSelector('[data-part="panel-back"], button[title="Open the lesson panel"]', { timeout: 10_000 })
    await p.waitForTimeout(600)
    if (!(await p.$('[data-part="panel-back"]'))) await p.click('button[title="Open the lesson panel"]')
    await p.waitForSelector('[data-part="panel-back"]', { timeout: 10_000 })
    await p.waitForTimeout(800)
    const state = async () =>
      p.evaluate(() => ({
        step: document.querySelector('[data-part="panel-step-count"]')?.textContent,
        badge: !!document.querySelector('[data-part="panel-done-badge"]'),
        next: getComputedStyle(document.querySelector('[data-part="panel-next"]') ?? document.body).visibility,
        primary: [...document.querySelectorAll('[data-part="lesson-panel"] button')].map((x) => x.textContent?.trim() ?? '').find((t) => /^(Continue|Check)/.test(t)),
        back: (() => {
          const r = document.querySelector('[data-part="panel-back"]')?.getBoundingClientRect()
          return r ? `${Math.round(r.width)}x${Math.round(r.height)}` : undefined
        })()
      }))
    // Back once: step 3 -> step 2 (done)
    await p.click('[data-part="panel-back"]')
    await p.waitForSelector('[data-part="panel-done-badge"]', { timeout: 5000 })
    report.push({ lesson: l.name, theme, at: 'revisited', ...(await state()) })
    await panelShot(p, `step-nav-${l.name}-revisited-${theme}`)
    // Continue: back to step 3
    await p.click('[data-part="panel-continue"] button')
    await p.waitForFunction(() => !document.querySelector('[data-part="panel-done-badge"]'), null, { timeout: 5000 })
    report.push({ lesson: l.name, theme, at: 'jumpback', ...(await state()) })
    await panelShot(p, `step-nav-${l.name}-jumpback-${theme}`)
    if (errs.length) report.push({ lesson: l.name, theme, errors: errs })
    await p.close()
  }
}
console.log(JSON.stringify(report, null, 1))
await b.close()

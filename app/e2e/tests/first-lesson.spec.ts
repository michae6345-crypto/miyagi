/**
 * The first lesson, in the app (browser stage + mock engine, mock/scenarios/first-lesson.json): a saved lesson's
 * Start lesson in the Library -> library.start -> "Before you start" / the setup card -> Start / Open in Blender ->
 * step 1 in the drawer. The scenario's messages are the real engine's, recorded from the engine-level harness
 * (server/orchestrator/tests/test_first_lesson_e2e.py). Behavior only (no screenshots), at one width.
 *
 *   cd app/e2e && npx playwright test tests/first-lesson.spec.ts --project=1280 --trace off
 *   tools/test-first-lesson.sh runs it with the engine layer.
 */
import { expect, test, type Page } from '@playwright/test'

const CALC = 'text-43e26ca1d86c37ed'
const BLENDER = 'e2e-blender-donut'

// A Chromium other than the pinned one (a container with a preinstalled browser): FIRST_LESSON_CHROMIUM=<path>.
if (process.env.FIRST_LESSON_CHROMIUM) test.use({ launchOptions: { executablePath: process.env.FIRST_LESSON_CHROMIUM } })

type Cmd = { type: string; payload: Record<string, unknown> }

/** Commands the app sent to the inline mock (it logs each as `[mock] ← {json}`). */
function sent(page: Page): Cmd[] {
  const out: Cmd[] = []
  page.on('console', (m) => {
    const t = m.text()
    const at = t.indexOf('[mock] ← ')
    if (at < 0) return
    try {
      out.push(JSON.parse(t.slice(at + '[mock] ← '.length)) as Cmd)
    } catch {
      /* not a command */
    }
  })
  return out
}

/** The stage with the scenario's mock inline and the library window on a lesson's page. Real time: the scenario's
 * waits are tens of ms. Offline: only the stage itself is reached. */
async function openLesson(page: Page, id: string): Promise<Cmd[]> {
  const cmds = sent(page)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (r) => r.abort())
  const started = page.waitForEvent('console', { predicate: (m) => m.text().includes('[tut] no engine answered'), timeout: 15_000 })
  await page.goto('/?' + new URLSearchParams({ scenario: 'first-lesson', window: 'library', id, clean: '1' }).toString())
  await started
  return cmds
}

const startCmds = (cmds: Cmd[]): Cmd[] => cmds.filter((c) => c.type === 'library.start')

test.describe('first lesson', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== '1280', 'behavior: one width is enough'))

  test('a saved VS Code lesson: Start lesson, Before you start, Start the lesson, step 1 runs', async ({ page }) => {
    const cmds = await openLesson(page, CALC)
    const start = page.getByRole('button', { name: 'Start lesson' })
    await expect(start).toBeEnabled({ timeout: 5_000 })
    await start.click()
    await expect.poll(() => startCmds(cmds)).toEqual([{ type: 'library.start', payload: { id: CALC } }])
    // lesson.ready with a build / flow: the "Before you start" sheet, then the learner starts step 1
    const go = page.getByRole('button', { name: 'Start the lesson' })
    await expect(go).toBeVisible({ timeout: 5_000 })
    await go.click()
    await expect.poll(() => cmds.filter((c) => c.type === 'action' && c.payload.kind === 'start').length).toBe(1)
    await expect(go).toHaveCount(0)
    await expect(page.getByText('Write an add function').first()).toBeVisible()
    expect(startCmds(cmds)).toHaveLength(1) // one press, one start
  })

  test('a saved Blender lesson: the setup card, Open in Blender, step 1 runs', async ({ page }) => {
    const cmds = await openLesson(page, BLENDER)
    const start = page.getByRole('button', { name: 'Start lesson' })
    await expect(start).toBeEnabled({ timeout: 5_000 })
    await start.click()
    await expect.poll(() => startCmds(cmds)).toEqual([{ type: 'library.start', payload: { id: BLENDER } }])
    await expect(page.getByText('Blender is ready')).toBeVisible({ timeout: 5_000 })
    const open = page.getByRole('button', { name: 'Open in Blender' })
    await open.click()
    await expect.poll(() => cmds.filter((c) => c.type === 'action' && c.payload.kind === 'open_in_app')).toHaveLength(1)
    await expect(page.getByText('Opening donut.blend in Blender')).toBeVisible()
    await expect(page.getByText('Look around').first()).toBeVisible()
  })
})

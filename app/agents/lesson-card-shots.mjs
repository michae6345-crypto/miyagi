// Headless shots for the lesson card lane (app/agents/app-lesson-card.md). Headless Chromium only, never headed.
// usage (from anywhere):  node app/agents/lesson-card-shots.mjs <base url> <out dir> [before|loading]
//   base     the web stage, e.g. http://localhost:5823 (npm run dev:web -- --port 5823 --strictPort)
//   before   only today's inline strip on Intro to C lesson 6 (run on the code before this lane)
//   loading  only the skeleton card (a saved lesson the list doesn't have, its preview still on its way)
//   library  only the card a Library row opens (a saved lesson in progress)
// Playwright comes from PW_DIR (default ~/miyagi/tools/playwright, which has @playwright/test installed).
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pw = process.env.PW_DIR ?? join(homedir(), 'miyagi', 'tools', 'playwright')
const { chromium } = await import(pathToFileURL(join(pw, 'node_modules', '@playwright', 'test', 'index.mjs')).href)
const [base, outDir, mode] = process.argv.slice(2)
if (!base || !outDir) throw new Error('usage: node lesson-card-shots.mjs <base url> <out dir> [before]')

const b = await chromium.launch({ headless: true })
const log = (...a) => console.log(...a)

/** The Library window of the stage, stretched to the viewport (as lesson-menu-v2-shots.mjs). */
async function open({ w, h, theme, scenario, reduced, plan = 'intro-c', page = 'lessons' }) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: reduced ? 'reduce' : 'no-preference' })
  const errs = []
  p.on('pageerror', (e) => errs.push(String(e)))
  const q = new URLSearchParams({ window: 'library', page, size: `${w}x${h}`, appearance: theme })
  if (plan) q.set('plan', plan)
  if (scenario) q.set('scenario', scenario)
  await p.goto(`${base}/?${q}&clean`, { waitUntil: 'networkidle' })
  await p.waitForTimeout(1200)
  await p.evaluate(() => {
    const win = document.querySelector('[data-app-window=library]')
    if (!win) return
    let s = win.parentElement
    while (s && !s.style.transform) s = s.parentElement
    if (s) Object.assign(s.style, { transform: 'none', left: '0px', top: '0px', width: innerWidth + 'px', height: innerHeight + 'px' })
    Object.assign(win.style, { left: '0px', top: '0px', width: innerWidth + 'px', height: innerHeight + 'px', borderRadius: '0px', zIndex: '9999' })
  })
  await p.evaluate((t) => {
    document.documentElement.dataset.appearance = t
  }, theme)
  await p.waitForTimeout(500)
  return { p, errs }
}

const shot = async (p, name) => {
  await p.waitForTimeout(450)
  await p.screenshot({ path: `${outDir}/${name}.png` })
  log('shot', name)
}

const row6 = (p) => p.locator('[role=row][data-plan-lesson="6"]').first()

/** The card's box against the window: centered, inside, nothing clipped. */
async function measure(p, label) {
  const r = await p.evaluate(() => {
    const el = document.querySelector('[data-lesson-card]')
    if (!el) return null
    const b = el.getBoundingClientRect()
    const scroller = el.querySelector('[data-lesson-card-body]')
    const over = [...el.querySelectorAll('*')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible' && n.clientWidth > 0).length
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), vw: innerWidth, vh: innerHeight, bodyScrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : false, over }
  })
  if (!r) return log(label, 'NO CARD')
  const dx = Math.abs(r.x + r.w / 2 - r.vw / 2)
  const dy = Math.abs(r.y + r.h / 2 - r.vh / 2)
  log(label, JSON.stringify(r), 'centered:', dx <= 1 && dy <= 1, 'inside:', r.x >= 0 && r.y >= 0 && r.x + r.w <= r.vw && r.y + r.h <= r.vh)
}

/** A saved lesson the list doesn't have (a Skills link, a click before library.list answers): the skeleton card. */
async function loadingShot() {
  const { p, errs } = await open({ w: 1440, h: 900, theme: 'light', plan: '' })
  await p.evaluate(async () => {
    // The stage's own modules (Vite serves src/renderer at the root): a library:get that never answers keeps the skeleton.
    const { registerWebHandler } = await import('/src/bridge.ts')
    registerWebHandler('library:get', () => new Promise(() => {}))
    const { openLessonCard } = await import('/src/features/lesson-card/store.ts')
    openLessonCard({ kind: 'library', id: 'not_in_the_list' })
  })
  await p.locator('[data-lesson-card=loading]').waitFor({ timeout: 4000 })
  await shot(p, 'lesson-card-loading-light-1440')
  await measure(p, 'loading-light')
  const d = await p.evaluate(() => {
    const el = document.querySelector('[data-lesson-card=loading]')
    const id = el?.getAttribute('aria-labelledby')
    return { role: el?.getAttribute('role'), modal: el?.getAttribute('aria-modal'), busy: el?.getAttribute('aria-busy'), title: id ? document.getElementById(id)?.textContent : null, focus: document.activeElement?.getAttribute('aria-label'), primary: !!el?.querySelector('[data-button=primary]') }
  })
  log('loading dialog:', JSON.stringify(d))
  log('loading', errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
  await p.close()
}

/** A Library row (a saved lesson in progress) opens the same card. */
async function libraryShot() {
  const { p, errs } = await open({ w: 1440, h: 900, theme: 'light', plan: '' })
  const row = p.locator('[role=row][data-lesson="lesson-3f9a21c0"]').first()
  await row.waitFor({ timeout: 8000 })
  await row.click()
  await p.locator('[data-lesson-card]').waitFor({ timeout: 4000 })
  // The stage has no preview for this lesson: library:get gives up after 1.5 s and the step skeleton goes.
  await p.waitForTimeout(1900)
  await shot(p, 'lesson-card-library-light-1440')
  await measure(p, 'library-light')
  const works = await p.evaluate(() => {
    const dt = [...document.querySelectorAll('[data-lesson-card] dt')].find((d) => d.textContent === 'Works in')
    return dt ? { text: dt.nextElementSibling?.textContent, glyph: !!dt.nextElementSibling?.querySelector('svg') } : null
  })
  log('works in:', JSON.stringify(works))
  log('library', errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
  await p.close()
}

try {
  if (mode === 'loading') await loadingShot()
  else if (mode === 'library') await libraryShot()
  else if (mode === 'before') {
    const { p, errs } = await open({ w: 1440, h: 900, theme: 'light' })
    await row6(p).waitFor({ timeout: 8000 })
    await row6(p).click()
    await row6(p).scrollIntoViewIfNeeded()
    await p.evaluate(() => document.querySelector('[data-plan-lesson="6"]')?.scrollIntoView({ block: 'center' }))
    await shot(p, 'lesson-card-before-light-1440')
    log('before', errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
    await p.close()
  } else {
    const sizes = [
      [1280, 900],
      [1440, 900],
      [1728, 1080]
    ]
    for (const theme of ['light', 'dark']) {
      for (const [w, h] of sizes) {
        const { p, errs } = await open({ w, h, theme })
        await row6(p).waitFor({ timeout: 8000 })
        await row6(p).click()
        await p.locator('[data-lesson-card]').waitFor({ timeout: 4000 })
        await shot(p, `lesson-card-${theme}-${w}`)
        await measure(p, `${theme}-${w}`)
        if (theme === 'light' && w === 1440) {
          // Keyboard: Tab cycles inside, Shift+Tab wraps, Esc closes and gives focus back to the row.
          const inside = async () => p.evaluate(() => !!document.activeElement?.closest('[data-lesson-card]'))
          const first = await p.evaluate(() => document.activeElement?.getAttribute('data-button') ?? document.activeElement?.tagName)
          let stayed = true
          for (let i = 0; i < 14; i++) {
            await p.keyboard.press('Tab')
            stayed = stayed && (await inside())
          }
          for (let i = 0; i < 14; i++) {
            await p.keyboard.press('Shift+Tab')
            stayed = stayed && (await inside())
          }
          log('focus on open:', first, '· Tab / Shift+Tab stay inside:', stayed)
          const dialog = await p.evaluate(() => {
            const d = document.querySelector('[data-lesson-card]')
            const id = d?.getAttribute('aria-labelledby')
            return { role: d?.getAttribute('role'), modal: d?.getAttribute('aria-modal'), title: id ? document.getElementById(id)?.textContent : null }
          })
          log('dialog:', JSON.stringify(dialog))
          await p.keyboard.press('Escape')
          await p.waitForTimeout(400)
          const back = await p.evaluate(() => ({ gone: !document.querySelector('[data-lesson-card]'), row: document.activeElement?.getAttribute('data-plan-lesson') }))
          log('Esc closes:', back.gone, '· focus back on row', back.row)
          // Click outside closes; a click inside does not.
          await row6(p).click()
          await p.locator('[data-lesson-card]').waitFor()
          await p.locator('[data-lesson-card] h2').click()
          const kept = await p.evaluate(() => !!document.querySelector('[data-lesson-card]'))
          await p.mouse.click(20, h - 20)
          await p.waitForTimeout(400)
          const closed = await p.evaluate(() => !document.querySelector('[data-lesson-card]'))
          log('click inside keeps it:', kept, '· click outside closes:', closed)
        }
        log(theme, w, errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
        await p.close()
      }
    }
    // In progress (scenario lesson-card): the built lesson's steps, folded, then All steps.
    for (const theme of ['light', 'dark']) {
      const { p, errs } = await open({ w: 1440, h: 900, theme, scenario: 'lesson-card' })
      await row6(p).waitFor({ timeout: 8000 })
      await row6(p).click()
      await p.locator('[data-lesson-card]').waitFor({ timeout: 4000 })
      await p.waitForTimeout(600)
      await shot(p, `lesson-card-progress-${theme}-1440`)
      await measure(p, `progress-${theme}`)
      const all = p.locator('[data-lesson-card-all-steps]')
      if (await all.count()) {
        await all.click()
        await shot(p, `lesson-card-all-steps-${theme}-1440`)
        await measure(p, `all-steps-${theme}`)
      } else log('no All steps toggle')
      log('progress', theme, errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
      await p.close()
    }
    // Reduce Motion: a fade only (the card is never scaled or moved on its way in).
    {
      const { p, errs } = await open({ w: 1440, h: 900, theme: 'light', reduced: true })
      await row6(p).waitFor({ timeout: 8000 })
      await row6(p).click()
      await p.waitForTimeout(40)
      const t = await p.evaluate(() => getComputedStyle(document.querySelector('[data-lesson-card]')).transform)
      log('reduced motion transform mid-enter:', t)
      await shot(p, 'lesson-card-reduced-light-1440')
      log('reduced', errs.length ? 'ERRORS ' + errs.slice(0, 3).join(' | ') : 'no page errors')
      await p.close()
    }
    // For contrast: without Reduce Motion the card is still scaled and lifted 40 ms in.
    {
      const { p } = await open({ w: 1440, h: 900, theme: 'light' })
      await row6(p).waitFor({ timeout: 8000 })
      await row6(p).click()
      await p.waitForTimeout(40)
      const t = await p.evaluate(() => getComputedStyle(document.querySelector('[data-lesson-card]')).transform)
      log('full motion transform mid-enter:', t)
      await p.close()
    }
    await libraryShot()
    // The closed table (no inline strip any more).
    {
      const { p } = await open({ w: 1440, h: 900, theme: 'light' })
      await row6(p).waitFor({ timeout: 8000 })
      await p.evaluate(() => document.querySelector('[data-plan-lesson="6"]')?.scrollIntoView({ block: 'center' }))
      await shot(p, 'lesson-card-closed-light-1440')
      await p.close()
    }
    await loadingShot()
  }
} finally {
  await b.close()
}

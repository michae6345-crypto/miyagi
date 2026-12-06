#!/usr/bin/env node
/**
 * Smoke test of the iPad build in Chromium at an iPad's size (no Xcode, runs on Windows too, with Playwright).
 * Serves ipad/www, loads it, then plays step 1 of the bundled lesson twice: a wrong program ("Not yet"), then the right
 * one (the check passes and step 2 starts). Screenshots land in ipad/shots/ (git-ignored).
 *
 *   npm run build && npm run smoke            SHOTS=0 to skip screenshots
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const ipad = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const www = join(ipad, 'www')
const shots = join(ipad, 'shots')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.zip': 'application/zip', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' }

const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '')
  let file = join(www, path)
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html')
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(readFileSync(file))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const url = `http://127.0.0.1:${server.address().port}/`

const fail = (msg) => {
  console.error(`FAIL ${msg}`)
  process.exitCode = 1
}
const browser = await chromium.launch()
// iPad Air 11" in landscape: 1180 x 820 points.
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
const shot = async (name) => {
  if (process.env.SHOTS === '0') return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

try {
  await page.goto(url)
  const editor = page.getByLabel(/^Code in /)
  await editor.waitFor({ timeout: 15_000 })
  await shot('0-lesson-card')
  // The island's lesson card (the Mac's own), then the docked panel.
  await page.getByRole('button', { name: /start the lesson/i }).click({ timeout: 15_000 })
  await page.getByText('Say hello').first().waitFor({ timeout: 15_000 })
  console.log('ok  the overlay, the lesson panel and the editor are up')
  await shot('1-start')

  const check = page.getByRole('button', { name: /check (my work|again)/i }).first()
  await editor.fill('print("bye")\n')
  await check.click()
  await page.getByText('Not yet').first().waitFor({ timeout: 90_000 })
  console.log('ok  a wrong program gets "Not yet" (Python ran, server/checks judged it)')
  await shot('2-not-yet')

  await editor.fill('print("Hello, tip calculator")\n')
  await check.click()
  await page.getByText('Store the bill').first().waitFor({ timeout: 30_000 })
  console.log('ok  the right program passes step 1 and step 2 starts')
  await shot('3-passed')

  await editor.fill('print("Hello, tip calculator")\nbill = 40\nwhile True:\n    pass\n')
  await page.getByRole('button', { name: 'Run the program' }).click()
  await page.getByText(/Stopped after 10 seconds/).waitFor({ timeout: 30_000 })
  console.log('ok  an endless loop is stopped and the app stays responsive')
} catch (e) {
  await shot('failure').catch(() => undefined)
  fail(e.message.split('\n')[0])
} finally {
  const real = errors.filter((e) => !/favicon|ytimg|Failed to load resource/.test(e))
  if (real.length) fail(`page errors:\n  ${real.join('\n  ')}`)
  await browser.close()
  server.close()
}
if (!process.exitCode) console.log('\nsmoke: all good')

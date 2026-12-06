#!/usr/bin/env node
/**
 * Builds the iPad web bundle into ipad/www (Capacitor's webDir). Runs on any OS (Windows included): no Xcode needed.
 *
 *   1. the SAME renderer as the Mac/Windows app (app/, vite.web.config.ts), built with relative paths
 *   2. the iPad shell (src/host.ts) and the Python worker, bundled with esbuild
 *   3. host.js injected before the renderer's module script, so window.tut exists when the app starts
 *   4. Pyodide's runtime files, and server/checks + server/safety as py-bundle.json (the real checks, unchanged)
 *
 * Needs `npm ci` in app/ and in ipad/ first.
 */
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const ipad = resolve(here, '..')
const repo = resolve(ipad, '..')
const app = join(repo, 'app')
const www = join(ipad, 'www')

const step = (s) => console.log(`\n> ${s}`)

if (!existsSync(join(app, 'node_modules'))) {
  console.error('app/node_modules is missing: run `npm ci` in app/ first (ELECTRON_SKIP_BINARY_DOWNLOAD=1 skips Electron).')
  process.exit(1)
}

step('renderer (app/, vite.web.config.ts)')
rmSync(www, { recursive: true, force: true })
execSync(`npx vite build --config vite.web.config.ts --outDir "${www}" --emptyOutDir --base ./ --logLevel warn`, { cwd: app, stdio: 'inherit' })

step('iPad shell and Python worker (esbuild)')
// platform.ts has a main-process-only dynamic import('node:child_process') that never runs in a web view: external.
const common = { bundle: true, format: 'iife', target: 'safari17', minify: true, sourcemap: false, logLevel: 'warning', external: ['node:*', 'electron'] }
await build({ ...common, entryPoints: [join(ipad, 'src/host.ts')], outfile: join(www, 'ipad-host.js') })
// The worker is an ES module: Pyodide 314 refuses classic workers.
await build({ ...common, format: 'esm', entryPoints: [join(ipad, 'src/python.worker.ts')], outfile: join(www, 'python.worker.js') })

step('inject the shell before the renderer')
const indexPath = join(www, 'index.html')
const html = readFileSync(indexPath, 'utf8')
const tag = '<script type="module"'
if (!html.includes(tag)) throw new Error('index.html: no module script to put the shell in front of')
writeFileSync(
  indexPath,
  html
    .replace(tag, `<script src="./ipad-host.js"></script>\n    ${tag}`)
    // The iPad page fills the screen edge to edge; safe areas are padded by the layout, not the browser.
    .replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"')
)

step('Pyodide runtime')
const pyo = join(ipad, 'node_modules/pyodide')
mkdirSync(join(www, 'pyodide'), { recursive: true })
for (const f of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) cpSync(join(pyo, f), join(www, 'pyodide', f))

step('server/checks + server/safety -> py-bundle.json')
const files = {}
const add = (abs) => {
  const st = statSync(abs)
  if (st.isDirectory()) {
    const name = abs.split(sep).pop()
    if (name === 'tests' || name === '__pycache__') return
    for (const f of readdirSync(abs)) add(join(abs, f))
  } else if (abs.endsWith('.py')) files[relative(repo, abs).split(sep).join('/')] = readFileSync(abs, 'utf8')
}
add(join(repo, 'server/__init__.py'))
add(join(repo, 'server/checks'))
add(join(repo, 'server/safety'))
writeFileSync(join(www, 'py-bundle.json'), JSON.stringify(files))

const size = (dir) => readdirSync(dir).reduce((n, f) => n + (statSync(join(dir, f)).isDirectory() ? size(join(dir, f)) : statSync(join(dir, f)).size), 0)
console.log(`\nipad/www ready: ${(size(www) / 1e6).toFixed(1)} MB, ${Object.keys(files).length} Python files from server/`)

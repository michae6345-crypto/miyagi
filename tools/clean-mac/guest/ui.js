// UI driver for the clean-Mac harness: JavaScript for Automation (osascript -l JavaScript), no extra installs.
//
//   osascript -l JavaScript ui.js click   <process> <name> [timeoutSec]   press a button/link/checkbox by its name
//   osascript -l JavaScript ui.js wait    <process> <text> [timeoutSec]   wait until some element shows this text
//   osascript -l JavaScript ui.js window  <process> [timeoutSec]          wait for the process's first window
//   osascript -l JavaScript ui.js texts   <process>                       every text in its windows, one per line
//   osascript -l JavaScript ui.js dialogs                                 the system agents' open dialogs (JSON)
//   osascript -l JavaScript ui.js agent-click <name> [timeoutSec]         press <name> in whichever system agent shows it
//   osascript -l JavaScript ui.js front-url <browser>                     the URL of the browser's front tab
//
// Prints one JSON line {ok, ...} and exits 0 on success, 1 on a miss or timeout. Needs Accessibility for the process
// that runs it (in the golden VM: sshd-keygen-wrapper and Terminal, granted once by hand, never miyagi).
// Electron shows web buttons to Accessibility as AXButton / AXLink / AXCheckBox whose title or description is the
// label, so names here are the app's own copy (flows/first-run.json).

ObjC.import('stdlib')

const SE = Application('System Events')
// The system processes that draw Gatekeeper, TCC and password dialogs (macOS 26-27; extend as runs find more).
const AGENTS = ['CoreServicesUIAgent', 'UserNotificationCenter', 'universalAccessAuthWarn', 'SecurityAgent', 'System Settings', 'tccd']

function out(o, code) {
  console.log(JSON.stringify(o))
  $.exit(code)
}

function sleep(s) { delay(s) }

function proc(name) {
  try {
    const p = SE.processes.byName(name)
    p.name()
    return p
  } catch (e) { return null }
}

function attr(el, key) {
  try { const v = el[key](); return v == null ? '' : String(v) } catch (e) { return '' }
}

function label(el) {
  return [attr(el, 'name'), attr(el, 'title'), attr(el, 'description'), attr(el, 'value')].filter((s) => s).join(' | ')
}

// Breadth-first walk of one process's windows, at most `limit` elements (Electron trees are deep but small).
function walk(p, visit, limit) {
  let seen = 0
  let queue = []
  try { queue = p.windows().slice() } catch (e) { return }
  while (queue.length && seen < limit) {
    const el = queue.shift()
    seen++
    if (visit(el)) return true
    try { queue.push.apply(queue, el.uiElements()) } catch (e) { /* leaf */ }
  }
  return false
}

const PRESSABLE = ['AXButton', 'AXLink', 'AXCheckBox', 'AXRadioButton', 'AXMenuItem', 'AXPopUpButton']

function findPressable(p, name) {
  let hit = null
  walk(p, (el) => {
    const role = attr(el, 'role')
    if (PRESSABLE.indexOf(role) < 0) return false
    const l = label(el)
    if (l.split(' | ').some((part) => part.trim() === name)) { hit = el; return true }
    return false
  }, 4000)
  return hit
}

function hasText(p, text) {
  return walk(p, (el) => label(el).indexOf(text) >= 0, 4000)
}

function texts(p) {
  const acc = []
  walk(p, (el) => {
    const role = attr(el, 'role')
    const l = label(el)
    if (l && (role === 'AXStaticText' || PRESSABLE.indexOf(role) >= 0 || role === 'AXHeading' || role === 'AXWindow')) acc.push(role + ': ' + l)
    return false
  }, 4000)
  return acc
}

function until(timeout, fn) {
  const end = Date.now() + timeout * 1000
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() > end) return null
    sleep(0.5)
  }
}

function press(el) {
  try { el.actions.byName('AXPress').perform(); return true } catch (e) { /* fall through */ }
  try { el.click(); return true } catch (e) { return false }
}

function run(argv) {
  const cmd = argv[0]
  const t = (i, d) => (argv[i] ? Number(argv[i]) : d)
  if (cmd === 'click') {
    const [, pname, name] = argv
    const started = Date.now()
    const el = until(t(3, 20), () => { const p = proc(pname); return p && findPressable(p, name) })
    if (!el) out({ ok: false, cmd, process: pname, name, error: 'not found' }, 1)
    out({ ok: press(el), cmd, process: pname, name, ms: Date.now() - started }, 0)
  }
  if (cmd === 'wait') {
    const [, pname, text] = argv
    const started = Date.now()
    const ok = until(t(3, 30), () => { const p = proc(pname); return p && hasText(p, text) })
    out({ ok: !!ok, cmd, process: pname, text, ms: Date.now() - started }, ok ? 0 : 1)
  }
  if (cmd === 'window') {
    const [, pname] = argv
    const started = Date.now()
    const ok = until(t(2, 60), () => { const p = proc(pname); try { return p && p.windows().length > 0 } catch (e) { return false } })
    out({ ok: !!ok, cmd, process: pname, ms: Date.now() - started }, ok ? 0 : 1)
  }
  if (cmd === 'texts') {
    const p = proc(argv[1])
    if (!p) out({ ok: false, cmd, process: argv[1], error: 'not running' }, 1)
    out({ ok: true, cmd, process: argv[1], texts: texts(p) }, 0)
  }
  if (cmd === 'dialogs') {
    const found = []
    AGENTS.forEach((a) => {
      const p = proc(a)
      if (!p) return
      let n = 0
      try { n = p.windows().length } catch (e) { n = 0 }
      if (n > 0) found.push({ process: a, windows: n, texts: texts(p) })
    })
    out({ ok: true, cmd, dialogs: found }, 0)
  }
  if (cmd === 'agent-click') {
    const name = argv[1]
    const started = Date.now()
    let where = ''
    const el = until(t(2, 20), () => {
      for (const a of AGENTS) {
        const p = proc(a)
        const e = p && findPressable(p, name)
        if (e) { where = a; return e }
      }
      return null
    })
    if (!el) out({ ok: false, cmd, name, error: 'no agent shows it' }, 1)
    out({ ok: press(el), cmd, name, process: where, ms: Date.now() - started }, 0)
  }
  if (cmd === 'front-url') {
    const b = argv[1]
    try {
      const app = Application(b)
      const url = b === 'Safari' ? app.documents[0].url() : app.windows[0].activeTab.url()
      out({ ok: true, cmd, browser: b, url }, 0)
    } catch (e) { out({ ok: false, cmd, browser: b, error: String(e) }, 1) }
  }
  out({ ok: false, error: 'unknown command: ' + cmd }, 1)
}

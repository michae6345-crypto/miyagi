/**
 * Python on the iPad, off the main thread (docs/IPAD.md: "Checking ... on-device, in Pyodide").
 *
 * Two jobs, one interpreter:
 *   run   the learner's program: writes /lesson/<file>, runs it as __main__, returns stdout / stderr / exit code.
 *   check the step's checks with the REAL server/checks (the same Python the Mac engine runs, copied in at build time
 *         as py-bundle.json). Its regex worker can't spawn a process here, so it runs shape-checked patterns
 *         in-process: the ReDoS shape rules still apply (server/safety/regex_worker.py says so in its header).
 *
 * A program that never ends is the main thread's problem: it terminates this worker after a deadline and starts a
 * new one (python.ts). Messages: {id, op: 'init' | 'run' | 'check', ...} -> {id, ok, result | error}.
 */
/// <reference lib="webworker" />

type PyodideAPI = {
  FS: { mkdirTree(p: string): void; writeFile(p: string, d: string): void }
  setStdout(o: { batched: (s: string) => void }): void
  setStderr(o: { batched: (s: string) => void }): void
  setStdin(o: { stdin: () => string | null }): void
  runPython(code: string, opts?: { globals?: unknown }): unknown
  globals: { set(k: string, v: unknown): void }
}
type LoadPyodide = (o: { indexURL: string }) => Promise<PyodideAPI>

const scope = self as unknown as DedicatedWorkerGlobalScope
let py: PyodideAPI | undefined
let out: string[] = []
let err: string[] = []

async function init(base: string): Promise<void> {
  if (py) return
  // Pyodide 314 runs only in a MODULE worker (python.ts starts this one with type: 'module'; Safari 15+).
  const { loadPyodide } = (await import(/* @vite-ignore */ `${base}pyodide/pyodide.mjs`)) as { loadPyodide: LoadPyodide }
  py = await loadPyodide({ indexURL: `${base}pyodide/` })
  py.setStdout({ batched: (s) => out.push(s) })
  py.setStderr({ batched: (s) => err.push(s) })
  // input() has no keyboard here yet: it reads an empty line instead of hanging the worker.
  py.setStdin({ stdin: () => null })
  const files = (await (await fetch(`${base}py-bundle.json`)).json()) as Record<string, string>
  for (const [path, text] of Object.entries(files)) {
    py.FS.mkdirTree(`/srv/${path.split('/').slice(0, -1).join('/')}`)
    py.FS.writeFile(`/srv/${path}`, text)
  }
  py.FS.mkdirTree('/lesson')
  py.runPython(`
import sys, json, io, traceback, os
sys.path.insert(0, '/srv')
from server.checks import evaluate_step, RunContext, step_passed

def _miyagi_run(path):
    src = open(path).read()
    g = {"__name__": "__main__", "__file__": path}
    try:
        exec(compile(src, os.path.basename(path), "exec"), g)
        return 0
    except SystemExit as e:
        return e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    except BaseException:
        tb = traceback.format_exc().splitlines()
        # Drop this runner's own frame: the learner only needs their file's lines.
        keep = [tb[0]] + [l for i, l in enumerate(tb[1:]) if "_miyagi_run" not in l and not (i == 0 and "<exec>" in l)]
        print("\\n".join(keep), file=sys.stderr)
        return 1

def _miyagi_check(step_json, ctx_json):
    step, c = json.loads(step_json), json.loads(ctx_json)
    ctx = RunContext(workdir="/lesson", command=c.get("command"), running=False, exit_code=c.get("exitCode"),
                     output_tail=c.get("output", []))
    results = evaluate_step(step, ctx)
    return json.dumps({"results": results, "passed": step_passed(results)})
`)
}

function run(file: string, code: string): { stdout: string; stderr: string; exitCode: number; ms: number } {
  if (!py) throw new Error('python not ready')
  const path = `/lesson/${file}`
  py.FS.writeFile(path, code)
  out = []
  err = []
  const t0 = performance.now()
  py.globals.set('_miyagi_path', path)
  const exitCode = Number(py.runPython('_miyagi_run(_miyagi_path)'))
  return { stdout: out.join('\n'), stderr: err.join('\n'), exitCode, ms: Math.round(performance.now() - t0) }
}

function check(file: string, code: string, step: unknown, ctx: unknown): unknown {
  if (!py) throw new Error('python not ready')
  py.FS.writeFile(`/lesson/${file}`, code)
  py.globals.set('_miyagi_step', JSON.stringify(step))
  py.globals.set('_miyagi_ctx', JSON.stringify(ctx))
  return JSON.parse(String(py.runPython('_miyagi_check(_miyagi_step, _miyagi_ctx)')))
}

scope.onmessage = async (e: MessageEvent) => {
  const m = e.data as { id: number; op: string; base?: string; file?: string; code?: string; step?: unknown; ctx?: unknown }
  try {
    let result: unknown
    if (m.op === 'init') result = await init(m.base ?? './')
    else if (m.op === 'run') result = run(m.file!, m.code ?? '')
    else if (m.op === 'check') result = check(m.file!, m.code ?? '', m.step, m.ctx)
    else throw new Error(`unknown op ${m.op}`)
    scope.postMessage({ id: m.id, ok: true, result })
  } catch (x) {
    scope.postMessage({ id: m.id, ok: false, error: x instanceof Error ? x.message : String(x) })
  }
}

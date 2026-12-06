/**
 * The main thread's handle on python.worker.ts. One worker at a time; a run that passes RUN_DEADLINE_MS (an endless
 * loop) terminates it and the next call starts a fresh one, so the app never freezes on the learner's code.
 */
export type RunResult = { stdout: string; stderr: string; exitCode: number; ms: number }
export type CheckResult = { checkId: string; label: string; status: 'pass' | 'fail' | 'pending'; detail?: string }

const RUN_DEADLINE_MS = 10_000
const INIT_DEADLINE_MS = 60_000

export class Python {
  private worker: Worker | undefined
  private ready: Promise<void> | undefined
  private seq = 0
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()

  constructor(private readonly base: string) {}

  /** Starts the interpreter early (Pyodide takes a few seconds the first time). */
  warm(): Promise<void> {
    if (!this.ready) {
      const w = new Worker(`${this.base}python.worker.js`, { type: 'module' })
      w.onmessage = (e: MessageEvent) => {
        const m = e.data as { id: number; ok: boolean; result?: unknown; error?: string }
        const p = this.waiting.get(m.id)
        if (!p) return
        this.waiting.delete(m.id)
        if (m.ok) p.ok(m.result)
        else p.fail(new Error(m.error))
      }
      this.worker = w
      this.ready = this.call<void>('init', { base: this.base }, INIT_DEADLINE_MS).catch((e: Error) => {
        this.reset()
        throw e
      })
    }
    return this.ready
  }

  async run(file: string, code: string): Promise<RunResult> {
    await this.warm()
    try {
      return await this.call<RunResult>('run', { file, code }, RUN_DEADLINE_MS)
    } catch (e) {
      if ((e as Error).message !== 'deadline') throw e
      this.reset()
      return { stdout: '', stderr: `Stopped after ${RUN_DEADLINE_MS / 1000} seconds. Is there a loop that never ends?`, exitCode: 1, ms: RUN_DEADLINE_MS }
    }
  }

  async check(file: string, code: string, step: unknown, ctx: unknown): Promise<{ results: CheckResult[]; passed: boolean }> {
    await this.warm()
    return this.call('check', { file, code, step, ctx }, RUN_DEADLINE_MS)
  }

  private call<T>(op: string, args: Record<string, unknown>, ms: number): Promise<T> {
    const id = ++this.seq
    const w = this.worker!
    return new Promise<T>((ok, fail) => {
      const t = setTimeout(() => {
        this.waiting.delete(id)
        fail(new Error('deadline'))
      }, ms)
      this.waiting.set(id, {
        ok: (v) => (clearTimeout(t), ok(v as T)),
        fail: (e) => (clearTimeout(t), fail(e))
      })
      w.postMessage({ id, op, ...args })
    })
  }

  private reset(): void {
    this.worker?.terminate()
    this.worker = undefined
    this.ready = undefined
    for (const p of this.waiting.values()) p.fail(new Error('restarted'))
    this.waiting.clear()
  }
}

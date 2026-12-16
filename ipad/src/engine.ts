/**
 * The iPad's engine (docs/IPAD.md, shape A): the same shared/contracts/events.ts messages the Mac engine sends, made
 * here in the web view. It runs a bundled lesson, keeps the learner's file, runs it in Python (python.ts) and grades
 * each step with the real server/checks. Hint and Explain come from the lesson's own text for now; model-written
 * help (miyagi-cloud) and building new lessons in the cloud are the next pieces (ipad/README.md, "What's next").
 *
 * The workspace feature (app/src/renderer/src/features/workspace) talks to it through feature channels:
 *   workspace:open -> {file, code}   workspace:code {code}   workspace:run -> RunResult   (broadcast) workspace:output
 */
import type { Incoming, Outgoing } from '../../app/src/common/wire'
import { Python, type RunResult } from './python'

type Check = Record<string, unknown> & { id: string; type: string; label: string }
export type LessonStep = {
  id: string
  title: string
  kind: 'code' | 'run' | 'read'
  what: string
  instructions: string
  where?: string
  code?: string
  then?: string
  estMinutes?: number
  summary?: string
  explain?: { title: string; body: string }
  hints?: string[]
  checks: Check[]
}
export type Lesson = {
  id: string
  title: string
  file: string
  starter: string
  build?: { summary: string; outcome: string; estMinutes?: number }
  steps: LessonStep[]
}

type Emit = (m: Incoming) => void
type Broadcast = (channel: string, payload: unknown) => void

const STORE = 'miyagi.ipad.v1'
const CONTRACT = '2026-11-20'

export class Engine {
  private index = 0
  private code: string
  private hintsShown = new Map<string, number>()
  private lastRun: RunResult | undefined
  private started = false
  private busy = false

  constructor(
    private readonly lesson: Lesson,
    private readonly python: Python,
    private readonly emit: Emit,
    private readonly broadcast: Broadcast
  ) {
    const saved = load()
    this.code = saved?.lessonId === lesson.id ? saved.code : lesson.starter
    this.index = saved?.lessonId === lesson.id ? Math.min(saved.index, lesson.steps.length - 1) : 0
  }

  /** On every (re)connect: hello, the lesson, the step in progress. */
  start(): void {
    const replay = this.started
    this.started = true
    this.send('engine.hello', { version: 'ipad-0.1', contract: CONTRACT, capabilities: [] })
    this.send('status', { state: 'idle' })
    const l = this.lesson
    this.send('lesson.ready', {
      lesson: {
        id: l.id,
        title: l.title,
        sources: [],
        mode: 'lesson',
        builtBy: 'curated',
        complete: true,
        build: l.build,
        outline: {
          count: l.steps.length,
          estMinutes: l.steps.reduce((n, s) => n + (s.estMinutes ?? 0), 0) || undefined,
          steps: l.steps.map((s, i) => ({ index: i, title: s.title, kind: s.kind, what: s.what, estMinutes: s.estMinutes }))
        }
      },
      steps: l.steps.map((s, i) => ({ id: s.id, index: i, title: s.title, kind: s.kind, what: s.what, estMinutes: s.estMinutes, video: null })),
      replay
    })
    // Steps before the saved one were passed in an earlier session.
    for (let i = 0; i < this.index; i++) this.send('step.passed', { stepId: l.steps[i].id, nextStepId: l.steps[i + 1]?.id, already: true })
    this.startStep(replay)
    void this.python.warm().catch(() => this.send('error', { message: 'Python could not start. Close miyagi and open it again.' }))
  }

  /** The app's commands (bridge.send). Anything this engine can't do yet gets a calm card, never silence. */
  receive(m: Outgoing): void {
    if ((globalThis as { __miyagiDebug?: boolean }).__miyagiDebug) console.log("[engine] <-", JSON.stringify(m))
    if (m.type !== 'action') return
    const p = m.payload as { kind: string; text?: string }
    if (p.kind === 'start') return // the lesson card's Start: the step is already running (step.started was sent)
    if (p.kind === 'check_step') void this.checkStep()
    else if (p.kind === 'hint') this.hint()
    else if (p.kind === 'explain') this.explain()
    else if (p.kind === 'show_me') this.showMe()
    else this.card('explain', 'Not on iPad yet', 'This one needs the cloud. It is coming to iPad soon.')
  }

  // ---- feature channels (workspace) --------------------------------------------------------------------------------

  open(): { file: string; code: string } {
    return { file: this.lesson.file, code: this.code }
  }

  setCode(code: string): void {
    this.code = code
    this.save()
  }

  async run(): Promise<RunResult> {
    this.lastRun = await this.python.run(this.lesson.file, this.code)
    return this.lastRun
  }

  // ---- steps -------------------------------------------------------------------------------------------------------

  private get step(): LessonStep {
    return this.lesson.steps[this.index]
  }

  private startStep(replay = false): void {
    const s = this.step
    this.send('step.started', {
      stepId: s.id,
      index: this.index,
      title: s.title,
      instructions: s.instructions,
      kind: s.kind,
      what: s.what,
      code: s.code,
      where: s.where,
      then: s.then,
      estMinutes: s.estMinutes,
      video: null,
      replay
    })
    for (const c of s.checks) this.send('check.updated', { stepId: s.id, checkId: c.id, label: c.label, status: 'pending' })
    this.send('status', { state: 'watching' })
  }

  private async checkStep(): Promise<void> {
    if (this.busy) return
    this.busy = true
    const s = this.step
    try {
      this.send('status', { state: 'thinking', detail: 'Running your code' })
      // Check my work always runs the file as it is now, the way the Mac re-reads the screen and the files.
      const r = await this.run()
      this.broadcast('workspace:output', r)
      this.send('status', { state: 'thinking', detail: 'Checking your work' })
      const output = [r.stdout, r.stderr].join('\n').split('\n').filter((l) => l.length)
      const { results, passed } = await this.python.check(this.lesson.file, this.code, { id: s.id, checks: s.checks }, {
        command: `python ${this.lesson.file}`,
        exitCode: r.exitCode,
        output
      })
      for (const c of results) this.send('check.updated', { stepId: s.id, checkId: c.checkId, label: c.label, status: c.status, detail: c.detail })
      if (passed) return this.pass()
      const failed = results.filter((c) => c.status !== 'pass')
      const body = r.exitCode !== 0 ? 'Your program stopped with an error.\nThe output shows the line.' : notYet(failed[0]?.label)
      this.send('card', {
        stepId: s.id,
        kind: 'step',
        source: 'checks',
        verdict: 'not_done',
        checkIds: failed.map((c) => c.checkId),
        title: 'Not yet',
        body,
        actions: ['hint', 'show_me']
      } as never)
      this.send('status', { state: 'offtrack' })
    } catch (e) {
      console.error('[engine] check failed:', e instanceof Error ? e.message : e)
      this.send('status', { state: 'watching' })
      this.send('error', { message: 'Python is still starting. Try again in a moment.' })
    } finally {
      this.busy = false
    }
  }

  private pass(): void {
    const s = this.step
    const next = this.lesson.steps[this.index + 1]
    this.send('step.passed', { stepId: s.id, nextStepId: next?.id, summary: s.summary, key: `${this.lesson.id}:${s.id}` })
    this.send('status', { state: 'passed' })
    if (!next) {
      this.index = this.lesson.steps.length - 1
      this.save()
      setTimeout(() => this.send('lesson.ended', { lessonId: this.lesson.id, reason: 'completed' }), 900)
      return
    }
    this.index += 1
    this.save()
    setTimeout(() => this.startStep(), 900)
  }

  private hint(): void {
    const s = this.step
    const all = s.hints ?? []
    if (!all.length) return this.card('hint', 'Hint', s.instructions)
    const n = Math.min((this.hintsShown.get(s.id) ?? 0) + 1, all.length)
    this.hintsShown.set(s.id, n)
    this.send('card', { stepId: s.id, kind: 'hint', title: 'Hint', body: all[n - 1], hintStep: { n, of: all.length } } as never)
  }

  private explain(): void {
    const e = this.step.explain
    this.card('explain', e?.title ?? this.step.title, e?.body ?? this.step.what)
  }

  private showMe(): void {
    const s = this.step
    this.card('explain', 'Show me', s.code ? `Type this:\n\`${s.code.split('\n').join('`\n`')}\`` : s.instructions)
  }

  private card(kind: 'explain' | 'hint', title: string, body: string): void {
    this.send('card', { stepId: this.step.id, kind, title, body })
  }

  private send(type: string, payload: unknown): void {
    this.emit({ type, payload } as Incoming)
  }

  private save(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify({ lessonId: this.lesson.id, index: this.index, code: this.code }))
    } catch {
      // private mode or full storage: the lesson still works, it just starts over next launch
    }
  }
}

function notYet(label: string | undefined): string {
  return label ? `Still missing: ${lowerFirst(label)}.\nRun it and look at the output.` : 'Run it and look at the output.'
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1)
}

function load(): { lessonId: string; index: number; code: string } | undefined {
  try {
    const raw = localStorage.getItem(STORE)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

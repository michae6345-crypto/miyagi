#!/usr/bin/env node
// Turn one clean-Mac run's results.jsonl into report.md (and a one-line summary on stdout).
//
//   node tools/clean-mac/report.mjs ~/miyagi/state/clean-mac/<stamp>
//
// Pure part (buildReport) is tested in test/report.test.mjs. No dependencies: runs on any Node 18+.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STAGE_ORDER = ['preflight', 'download', 'verify', 'install', 'first-launch', 'signin-probe', 'onboarding', 'app-signin', 'permissions', 'state']
const MARK = { pass: 'pass', fail: '**FAIL**', skip: 'skip', manual: 'needs a person' }

/** Parse results.jsonl; a broken line becomes a failed row instead of stopping the report. */
export function parseResults(text) {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l)
      } catch {
        return { stage: 'report', id: `line-${i + 1}`, status: 'fail', ms: 0, note: 'unreadable results line' }
      }
    })
}

export function summarize(rows) {
  const count = { pass: 0, fail: 0, skip: 0, manual: 0 }
  for (const r of rows) count[r.status] = (count[r.status] ?? 0) + 1
  const verdict = count.fail > 0 ? 'FAIL' : count.manual > 0 ? 'PASS up to a manual step' : 'PASS'
  return { count, verdict }
}

const secs = (ms) => (ms ? `${(ms / 1000).toFixed(1)} s` : '')
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

/** rows: parsed results; run: run.json (or {}); funnel: funnel-state.json (or null). → markdown */
export function buildReport(rows, run = {}, funnel = null) {
  const { count, verdict } = summarize(rows)
  const out = []
  out.push(`# Clean-Mac first run: ${verdict}`, '')
  out.push(`Run ${run.stamp ?? '?'} on VM ${run.vm ?? '?'} (cloned from ${run.golden ?? '?'}). Build: ${run.dmg ?? '?'}.`)
  out.push(`${count.pass} passed, ${count.fail} failed, ${count.manual} need a person, ${count.skip} skipped.`, '')

  const fails = rows.filter((r) => r.status === 'fail')
  if (fails.length) {
    out.push('## Failures', '')
    for (const r of fails) out.push(`- ${r.stage} / ${r.id}: ${r.note || 'failed'}${r.shot ? ` ([shot](${r.shot}))` : ''}`)
    out.push('')
  }

  const key = (stage, id) => rows.find((r) => r.stage === stage && r.id === id)
  const timings = [
    ['Download', key('download', 'fetch')],
    ['Open to first window', key('first-launch', 'first-window')]
  ].filter(([, r]) => r && r.ms)
  if (timings.length) {
    out.push('## Timings', '')
    for (const [name, r] of timings) out.push(`- ${name}: ${secs(r.ms)}${r.note ? ` (${r.note})` : ''}`)
    out.push('')
  }

  const probes = rows.filter((r) => r.stage === 'signin-probe')
  if (probes.length) {
    out.push('## Sign-in redirect by browser (MIC-184)', '', '| Browser | Result | Time | Note |', '|---|---|---|---|')
    for (const r of probes) out.push(`| ${r.id} | ${MARK[r.status] ?? r.status} | ${secs(r.ms)} | ${cell(r.note)} |`)
    out.push('')
  }

  const perm = rows.filter((r) => r.stage === 'permissions')
  if (perm.length) {
    out.push('## Permission steps as macOS showed them (MIC-193)', '')
    for (const r of perm) out.push(`- ${r.id}: ${MARK[r.status] ?? r.status}${r.note ? `. ${r.note}` : ''}${r.shot ? ` ([shot](${r.shot}))` : ''}`)
    out.push('')
  }

  if (funnel && funnel.at) {
    out.push('## Funnel milestones on this VM', '')
    for (const [name, at] of Object.entries(funnel.at)) out.push(`- ${name}: ${at}`)
    out.push('')
  }

  out.push('## Every step', '', '| Stage | Step | Result | Time | Note |', '|---|---|---|---|---|')
  const order = (s) => {
    const i = STAGE_ORDER.indexOf(s)
    return i < 0 ? STAGE_ORDER.length : i
  }
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => order(a.r.stage) - order(b.r.stage) || a.i - b.i)
  for (const { r } of sorted) {
    const note = r.shot ? `${cell(r.note)} [shot](${r.shot})`.trim() : cell(r.note)
    out.push(`| ${r.stage} | ${r.id} | ${MARK[r.status] ?? r.status} | ${secs(r.ms)} | ${note} |`)
  }
  out.push('')
  return out.join('\n')
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2]
  if (!dir || !existsSync(join(dir, 'results.jsonl'))) {
    console.error('usage: node report.mjs <run folder with results.jsonl>')
    process.exit(3)
  }
  const rows = parseResults(readFileSync(join(dir, 'results.jsonl'), 'utf8'))
  writeFileSync(join(dir, 'report.md'), buildReport(rows, readJson(join(dir, 'run.json')) ?? {}, readJson(join(dir, 'funnel-state.json'))))
  const { count, verdict } = summarize(rows)
  console.log(`${verdict}: ${count.pass} pass, ${count.fail} fail, ${count.manual} manual, ${count.skip} skip`)
  process.exit(count.fail > 0 ? 1 : 0)
}

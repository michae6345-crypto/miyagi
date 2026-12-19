// node --test tools/clean-mac/test/*.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildReport, parseResults, summarize } from '../report.mjs'

const line = (o) => JSON.stringify({ ms: 0, note: '', ...o })

test('a failed line makes the run FAIL and is listed under Failures', () => {
  const rows = parseResults([
    line({ stage: 'verify', id: 'notarized', status: 'pass' }),
    line({ stage: 'signin-probe', id: 'brave', status: 'fail', note: 'blocked', shot: 'shots/004-probe-brave.png' })
  ].join('\n'))
  assert.equal(summarize(rows).verdict, 'FAIL')
  const md = buildReport(rows, { stamp: 's', vm: 'v', golden: 'g', dmg: 'd' })
  assert.match(md, /^# Clean-Mac first run: FAIL/)
  assert.match(md, /- signin-probe \/ brave: blocked \(\[shot\]\(shots\/004-probe-brave.png\)\)/)
  assert.match(md, /\| brave \| \*\*FAIL\*\* \|/)
})

test('a manual stop without failures is a pass up to that step', () => {
  const rows = parseResults([
    line({ stage: 'permissions', id: 'screen-grant', status: 'manual', note: 'needs a person' }),
    line({ stage: 'first-launch', id: 'first-window', status: 'pass', ms: 4200 })
  ].join('\n'))
  const md = buildReport(rows)
  assert.match(md, /PASS up to a manual step/)
  assert.match(md, /Open to first window: 4\.2 s/)
  assert.match(md, /screen-grant: needs a person/)
})

test('an unreadable results line becomes a failure, not a crash', () => {
  const rows = parseResults('{"stage":"preflight","id":"macos","status":"pass","ms":0,"note":""}\n{oops')
  assert.equal(rows.length, 2)
  assert.equal(rows[1].status, 'fail')
})

test('pipes in notes do not break the tables; steps sort by stage order', () => {
  const rows = parseResults([
    line({ stage: 'state', id: 'funnel', status: 'pass' }),
    line({ stage: 'preflight', id: 'macos', status: 'pass', note: 'a | b' })
  ].join('\n'))
  const md = buildReport(rows, {}, { at: { first_launch: '2026-12-19T10:00:00Z' } })
  assert.match(md, /a \\\| b/)
  assert.ok(md.indexOf('| preflight |') < md.indexOf('| state |'))
  assert.match(md, /first_launch: 2026-12-19T10:00:00Z/)
})

test('the first-run flow only uses steps stages.sh knows, with unique ids, and stops at a manual grant', () => {
  const flow = JSON.parse(readFileSync(new URL('../flows/first-run.json', import.meta.url), 'utf8'))
  const known = ['window', 'click', 'agent-click', 'wait', 'activate', 'texts', 'dialogs', 'pane', 'front-url', 'shot', 'manual']
  const stages = readFileSync(new URL('../guest/stages.sh', import.meta.url), 'utf8')
  for (const k of known) assert.ok(stages.includes(`      ${k})`), `stages.sh handles ${k}`)
  const ids = new Set()
  for (const s of flow.steps) {
    assert.ok(known.includes(s.do), `${s.id}: unknown step ${s.do}`)
    assert.ok(!ids.has(s.id), `duplicate id ${s.id}`)
    ids.add(s.id)
    if (s.do === 'click' || s.do === 'agent-click') assert.ok(s.name, `${s.id} needs a name`)
    if (s.do === 'wait') assert.ok(s.text, `${s.id} needs a text`)
  }
  assert.ok(flow.steps.some((s) => s.stage === 'permissions' && s.do === 'manual'))
})

/**
 * Privacy facts: the panel's rows, the copy rules, and that web/privacy.md says the same lines.
 *   cd app && node --import tsx --test src/renderer/src/features/settings/privacy/facts.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { GEMINI_ENABLED } from '../../../../../common/flags'
import { DELETE, FACTS, POLICY_LINE, ROUTE, STAYS } from './facts'

const here = dirname(fileURLToPath(import.meta.url))
const policy = readFileSync(join(here, '../../../../../../../web/privacy.md'), 'utf8')
const words = (s: string): number => s.trim().split(/\s+/).length
/** Built from char codes so this file passes the brand lint it checks for. */
const EM_DASH = String.fromCharCode(0x2014)
const CAPITAL_BRAND = new RegExp(String.fromCharCode(77) + 'iyagi')
const lines = [...FACTS.flatMap((f) => [f.label, f.line, f.where]), ROUTE, POLICY_LINE, ...Object.values(DELETE)]

test('the panel has every source the brief names, once', () => {
  const ids = FACTS.map((f) => f.id)
  for (const id of ['screen', 'code', 'editor', 'account', 'crash', 'usage']) assert.ok(ids.includes(id as never), id)
  assert.equal(new Set(ids).size, ids.length)
})

test('each row says "On this Mac" or where it goes', () => {
  for (const f of FACTS) {
    if (f.leaves) assert.match(f.where, /^To /, f.id)
    else assert.ok(f.where === STAYS || f.where === 'Read on this Mac', f.id)
  }
})

test('Terminal says what its consent says: lesson-folder commands may go to Anthropic (features/apps/TerminalChecks)', () => {
  const t = FACTS.find((f) => f.id === 'terminal')
  assert.ok(t)
  assert.equal(t.leaves, true)
  assert.equal(t.where, 'To Anthropic')
  assert.match(t.line, /lesson-folder commands may go to Anthropic for checking/)
  const consent = readFileSync(join(here, '../../apps/TerminalChecks.tsx'), 'utf8')
  assert.match(consent, /Commands in your lesson folder may go to Anthropic for checking\./)
  for (const f of FACTS) if (f.id !== 'terminal') assert.ok(!/terminal/i.test(f.line), `Terminal has its own row, not ${f.id}`)
})

test('copy: 12 words at most, lowercase miyagi, no em dash, no other editor named', () => {
  for (const s of lines) {
    assert.ok(words(s) <= 12, `too long: ${s}`)
    assert.ok(!CAPITAL_BRAND.test(s), `brand is lowercase: ${s}`)
    assert.ok(!s.includes(EM_DASH), `em dash: ${s}`)
    assert.ok(!/cursor/i.test(s), `no other editor: ${s}`)
  }
})

test('never claims what is not built (5.1 cropping, 5.2 secret redaction, a sent log)', () => {
  for (const s of lines) assert.ok(!/crop|redact|secret|token|log of/i.test(s), s)
})

test('web/privacy.md: a DRAFT, and it says the same lines as the app', () => {
  assert.match(policy.split('\n')[0], /DRAFT/)
  for (const f of FACTS) assert.ok(policy.includes(f.line), `policy is missing: ${f.line}`)
  for (const s of [ROUTE, DELETE.row, DELETE.confirm]) assert.ok(policy.includes(s), `policy is missing: ${s}`)
  // D1 (Claude only at launch): the policy must name Gemini only while the app can send to it.
  for (const s of ['13', 'Anthropic', ...(GEMINI_ENABLED ? ['Gemini'] : []), 'Supabase', 'miyagi-cloud', 'Contact']) assert.ok(policy.includes(s), s)
  assert.ok(!policy.includes(EM_DASH), 'no em dash in the policy')
})

test('web/privacy.md: one table row per panel row, label and line together', () => {
  for (const f of FACTS) assert.ok(policy.includes(`| ${f.label} | ${f.line} |`), `policy table is missing the ${f.id} row`)
})

test('D1: with Gemini off, the panel names Anthropic only (no Google or Gemini row)', () => {
  if (GEMINI_ENABLED) return
  for (const f of FACTS) {
    if (f.id === 'account') continue // Google sign-in is a sign-in provider, not an AI provider
    assert.ok(!/gemini|google/i.test(`${f.line} ${f.where}`), `names Google: ${f.id}`)
  }
  assert.equal(FACTS.find((f) => f.id === 'videos')?.where, 'To Anthropic')
})

test('the account link and telemetry say what the code does (cloudLink.ts, telemetry.ts)', () => {
  const ids = FACTS.map((f) => f.id)
  for (const id of ['link', 'cloud']) assert.ok(ids.includes(id as never), id)
  // cloudLink.ts: POST /v1/link keeps the Supabase user id with the install; sign-out never unlinks.
  assert.match(policy, /keeps your account ID/)
  assert.match(policy, /Signing out does not unlink it/)
  // telemetry.ts: off by default, a crash is only {kind, app_version}, never its text.
  assert.match(FACTS.find((f) => f.id === 'crash')?.line ?? '', /never its text/)
  assert.match(policy, /Off for everyone unless you turn on "Share crash reports and usage"/)
  assert.match(policy, /The error text stays on this Mac/)
})

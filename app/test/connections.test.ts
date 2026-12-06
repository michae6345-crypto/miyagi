/**
 * connections (integrations, Dec 6): the learner's opt-in links to Google Sheets, Notion and Onshape, saved where the
 * engine reads them (server/workspace/connections.py), private to the user, and never handed back to the renderer.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addSheet, miyagiHome, notionTokenOk, parseSheetLink, read, remove, setNotion, setOnshape, status, storePath } from '../src/main/features/connections'
import { CONNECT } from '../src/renderer/src/features/settings/v4/facts'

const dir = (): string => join(mkdtempSync(join(tmpdir(), 'miyagi-conn-')), '.miyagi')
const SHEET = 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'

test('a sheet link is only a Google Sheets URL', () => {
  assert.deepEqual(parseSheetLink(SHEET), { url: SHEET, id: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms', gid: '0' })
  for (const bad of ['https://evil.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74Og', 'http://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74Og', 'hello'])
    assert.equal(parseSheetLink(bad), undefined, bad)
})

test('the engine-shaped file is private, and status never carries a secret', () => {
  const d = dir()
  addSheet(d, SHEET, 1_000_000)
  setNotion(d, 'ntn_' + 'a'.repeat(40))
  const st = setOnshape(d, 'A'.repeat(24), 'b'.repeat(48))
  assert.deepEqual(st, { sheets: [SHEET], notion: true, onshape: true })
  assert.equal(statSync(storePath(d)).mode & 0o777, 0o600)
  assert.equal(statSync(d).mode & 0o777, 0o700)
  const raw = JSON.parse(readFileSync(storePath(d), 'utf8'))
  assert.equal(raw.google_sheets.links[0].id, '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms')
  assert.equal(raw.onshape.secret_key, 'b'.repeat(48))
  assert.doesNotMatch(JSON.stringify(status(d)), /aaaa|bbbb/)
  assert.deepEqual(remove(d, 'notion'), { sheets: [SHEET], notion: false, onshape: true })
  assert.equal(read(d).notion, undefined)
})

test('bad input is refused with a short line', () => {
  const d = dir()
  assert.throws(() => setNotion(d, 'not-a-token'), /ntn_/)
  assert.throws(() => addSheet(d, 'https://example.com'), /Share/)
  assert.ok(notionTokenOk('secret_' + 'x'.repeat(43)))
})

test('the app engine home never moves ~/.miyagi (MIYAGI_DOT_DIR only)', () => {
  assert.equal(miyagiHome({ MIYAGI_HOME: '/Users/me/miyagi/engine' }, '/Users/me'), '/Users/me/.miyagi')
  assert.equal(miyagiHome({ MIYAGI_DOT_DIR: '/tmp/x' }, '/Users/me'), '/tmp/x')
})

test('the Settings copy is short (12 words at most)', () => {
  for (const line of Object.values(CONNECT)) assert.ok(line.split(/\s+/).length <= 12, line)
})

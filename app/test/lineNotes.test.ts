/**
 * line-notes lane (Eyuel, Dec 7): the plain-English note under each line of a step's code. LineNotes renders from the
 * step.started.lineNotes the engine sent; the Settings toggle (Lessons > Explain each line) hides it.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_LOCAL, sanitizeLocal } from '../src/renderer/src/features/settings/local'

// StepBody pulls in the bridge: a stand-in window with a quiet bridge, as test/lessonCard.test.ts does.
const g = globalThis as unknown as Record<string, unknown>
const noop = (): (() => void) => () => {}
const tut = { platform: { os: 'darwin', keys: {}, pillTop: 0 }, onEvent: noop, onStatus: noop, on: noop, onFeature: noop, emit: () => {}, ready: () => {}, send: () => {}, invoke: () => Promise.resolve(null) }
g.window ??= { tut, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) }
;(g as { React?: unknown }).React = React
let LineNoteList: typeof import('../src/renderer/src/features/drawer/v2/StepBody').LineNoteList
let shownLineNotes: typeof import('../src/renderer/src/features/drawer/v2/StepBody').shownLineNotes
before(async () => {
  const m = await import('../src/renderer/src/features/drawer/v2/StepBody')
  LineNoteList = m.LineNoteList
  shownLineNotes = m.shownLineNotes
})

const notes = [
  { line: 'W1 = np.random.randn(1, 4)', note: '`W1`: random weights into 4 hidden units.' },
  { line: 'b1 = np.zeros((1, 4))', note: '`b1`: one bias per unit, starting at zero.' }
]
const html = (n?: typeof notes, on = true): string => renderToStaticMarkup(React.createElement(LineNoteList, { notes: shownLineNotes(on, n) }))

test('each note shows under its code line, in order, with a quiet caption', () => {
  const out = html(notes)
  assert.equal((out.match(/data-line-note/g) ?? []).length, 2)
  assert.ok(out.includes('data-part="panel-line-notes"') && out.includes('What each line does'))
  assert.ok(out.indexOf('W1 = np.random.randn(1, 4)') < out.indexOf('b1 = np.zeros((1, 4))'))
  assert.ok(out.includes('random weights into 4 hidden units'))
})

test('no notes, or the toggle off: nothing is drawn', () => {
  assert.equal(html(undefined), '')
  assert.equal(html([]), '')
  assert.equal(html(notes, false), '') // Settings > Lessons > Explain each line is off
})

test('the preference is on by default and survives sanitizing', () => {
  assert.equal(DEFAULT_LOCAL.lineNotes, true)
  assert.deepEqual(sanitizeLocal({ lineNotes: false }), { lineNotes: false })
  assert.deepEqual(sanitizeLocal({ lineNotes: 'no' }), {})
})

test('the panel passes the engine notes to the code block, and Settings lists the toggle', () => {
  const view = readFileSync(new URL('../src/renderer/src/features/drawer/v2/view.ts', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../src/renderer/src/features/drawer/v2/LessonPanel.tsx', import.meta.url), 'utf8')
  const rows = readFileSync(new URL('../src/renderer/src/features/settings/rows.tsx', import.meta.url), 'utf8')
  assert.match(view, /lineNotes: st\?\.lineNotes/)
  assert.match(panel, /lineNotes=\{s\.lineNotes\}/)
  assert.match(rows, /id: 'line-notes'[\s\S]*stageLocal\(\{ lineNotes: v \}\)/)
})

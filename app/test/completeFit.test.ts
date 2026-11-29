/**
 * The lesson-complete card (features/complete/fit.ts), Michael's Nov 28 live test: the primary read
 * "xt: Learning rate & optimizers (Ada", a "Step done." panel sat beside "Lesson complete", and the header said
 * "8 skills mastered" over two mastered rows.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finishedSurface, fitLabel, fitsChars, labelCandidates, resultLead } from '../src/renderer/src/features/complete/fit'

const LONG = 'Next: Learning rate & optimizers (Adam)'

test('a label that fits stays whole', () => {
  assert.equal(fitLabel('Start next lesson', fitsChars(200)), 'Start next lesson')
  assert.equal(fitLabel(LONG, fitsChars(1000)), LONG)
})

test('the demo label fits the island and panel buttons without clipping', () => {
  // 248 px (island) and 208 px (panel) buttons, 24 px padding each side.
  for (const room of [200, 160]) {
    const s = fitLabel(LONG, fitsChars(room))
    assert.ok(s.length * 7.5 <= room, `${s} fits ${room}`)
    assert.ok(s.startsWith('Next: '), s)
    assert.equal(s, 'Next: Learning rate')
  }
})

test('shortening goes minutes, then the brackets, then after "&", then whole words', () => {
  assert.deepEqual(labelCandidates('Next: Broadcasting rules & shapes (NumPy) · 12 min'), [
    'Next: Broadcasting rules & shapes (NumPy) · 12 min',
    'Next: Broadcasting rules & shapes (NumPy)',
    'Next: Broadcasting rules & shapes',
    'Next: Broadcasting rules',
    'Next: Broadcasting'
  ])
})

test('never cuts mid-word and never drops the last word after "Next:"', () => {
  for (let room = 0; room < 400; room += 7) {
    const s = fitLabel(LONG, fitsChars(room))
    assert.ok(LONG.replace(/[()]/g, '').startsWith(s.replace(/[()]/g, '')), s)
    assert.ok(s.length > 'Next: '.length, s)
    assert.ok(!s.endsWith('…'), s)
  }
})

test('the result caption keeps a count only when the list beside it shows the same skills', () => {
  const t = 'Neural networks · 8 skills mastered'
  assert.equal(resultLead(t, true), 'Neural networks')
  assert.equal(resultLead(t, false), t)
  assert.equal(resultLead('Neural networks · 1 skill mastered', true), 'Neural networks')
  assert.equal(resultLead('A neural net from scratch', true), 'A neural net from scratch')
  assert.equal(resultLead('Lesson complete', false), '')
})

test('one finished state: the panel when it is open, else the island, never both', () => {
  assert.equal(finishedSurface({ card: true, panelOpen: true }), 'panel')
  assert.equal(finishedSurface({ card: true, panelOpen: false }), 'island')
  assert.equal(finishedSurface({ card: false, panelOpen: true }), 'none')
  assert.equal(finishedSurface({ card: false, panelOpen: false }), 'none')
})

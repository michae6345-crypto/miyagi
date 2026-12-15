/** features/overview/calm.ts: the island shows one short line and folds the plan (Eyuel, Nov 29). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { closedHeight, ideas, planRows, SHORT_WORDS, shortLine } from '../src/renderer/src/features/overview/calm'

const words = (s: string): number => s.replace(/…$/, '').split(/\s+/).filter(Boolean).length

describe('shortLine', () => {
  test('empty text: nothing, nothing more', () => {
    assert.deepEqual(shortLine(''), { line: '', more: false })
    assert.deepEqual(shortLine(undefined), { line: '', more: false })
  })

  test('a short sentence is the whole line', () => {
    assert.deepEqual(shortLine('Run the cell.'), { line: 'Run the cell.', more: false })
  })

  test('only the first sentence shows; the rest is "more"', () => {
    assert.deepEqual(shortLine('Make a new cell. Then type the import and run it.'), { line: 'Make a new cell.', more: true })
  })

  test('never more than 12 words, cut on a word with an ellipsis', () => {
    const long = 'Create a function that takes a list of numbers and returns the sum of the squares'
    const r = shortLine(long)
    assert.ok(words(r.line) <= SHORT_WORDS)
    assert.ok(r.line.endsWith('…'))
    assert.equal(r.more, true)
  })

  test('code marks are dropped and a list gives its first item', () => {
    assert.deepEqual(shortLine('Call `print` here.'), { line: 'Call print here.', more: false })
    assert.deepEqual(shortLine('- open the file\n- type the line'), { line: 'open the file', more: true })
  })
})

describe('ideas: one idea per piece (Eyuel, Dec 7, MIC-168)', () => {
  test('a long sentence is cut at its commas into short clauses', () => {
    const t = 'Read input.txt, build a vocabulary of its unique characters, map each one to an integer, and encode the whole text as one long tensor of token ids.'
    assert.deepEqual(ideas(t), [
      'Read input.txt, build a vocabulary of its unique characters.',
      'Map each one to an integer.',
      'Encode the whole text as one long tensor of token ids.'
    ])
    for (const i of ideas(t)) assert.ok(words(i) <= SHORT_WORDS, i)
  })

  test('every sentence and list item is its own idea', () => {
    assert.deepEqual(ideas('Make a new cell. Then type the import and run it.'), ['Make a new cell.', 'Then type the import and run it.'])
    assert.deepEqual(ideas('- open the file\n- type the line'), ['open the file', 'type the line'])
  })

  test('a short sentence stays whole, commas and all', () => {
    assert.deepEqual(ideas('Keys, queries and values.'), ['Keys, queries and values.'])
  })

  test('never cut inside code, brackets or a number', () => {
    const r = ideas('Call `foo(a, b, c)` with three arguments, then print the result and check it equals 1,000 exactly as expected.')
    assert.deepEqual(r, ['Call `foo(a, b, c)` with three arguments.', 'Print the result and check it equals 1,000 exactly as expected.'])
  })

  test('code that starts a clause keeps its case', () => {
    const r = ideas('Scale both image sets to values between zero and one, x_train first and then x_test, before the model sees them.')
    assert.ok(r.every((x) => !/^X_/.test(x)), JSON.stringify(r))
  })

  test('empty text: no ideas', () => {
    assert.deepEqual(ideas(''), [])
    assert.deepEqual(ideas(undefined), [])
  })
})

describe('planRows', () => {
  const steps = [
    { id: 'a', index: 1, title: 'Open the editor' },
    { id: 'b', index: 2, title: 'Type the `import`' },
    { id: 'c', index: 3, title: 'Run it' }
  ]

  test('every step in order, with its state', () => {
    const rows = planRows({ steps, stepId: 'b', passed: ['a'], skipped: [] })
    assert.deepEqual(
      rows.map((r) => [r.title, r.state]),
      [
        ['Open the editor', 'done'],
        ['Type the import', 'current'],
        ['Run it', 'todo']
      ]
    )
  })

  test('a skipped step reads skipped, not done', () => {
    const rows = planRows({ steps, stepId: 'c', passed: ['a', 'b'], skipped: ['b'] })
    assert.equal(rows[1].state, 'skipped')
  })

  test('outline rows fill in the steps still being written, in order', () => {
    const outline = { count: 5, steps: [1, 2, 3, 4, 5].map((index) => ({ index, title: `Outline ${index}` })) }
    const rows = planRows({ steps: steps.slice(0, 2), outline, stepId: 'a', passed: [], skipped: [] })
    assert.deepEqual(
      rows.map((r) => r.title),
      ['Open the editor', 'Type the import', 'Outline 3', 'Outline 4', 'Outline 5']
    )
    assert.deepEqual(
      rows.map((r) => r.state),
      ['current', 'todo', 'todo', 'todo', 'todo']
    )
  })

  test('no steps and no outline: no rows', () => {
    assert.deepEqual(planRows({ steps: [], passed: [], skipped: [] }), [])
  })
})

describe('closedHeight: the hover card is measured closed', () => {
  test('no fold open: the whole height', () => {
    assert.equal(closedHeight(260), 260)
  })

  test('an open fold (and its top margin) is left out', () => {
    assert.equal(closedHeight(520, { height: 250, marginTop: 10 }), 260)
  })

  test('never below zero, a negative margin ignored', () => {
    assert.equal(closedHeight(100, { height: 300, marginTop: 10 }), 0)
    assert.equal(closedHeight(300, { height: 40, marginTop: -5 }), 260)
  })

  test('the card measures with closedHeight and the fold carries data-fold', () => {
    const index = readFileSync(new URL('../src/renderer/src/features/overview/index.tsx', import.meta.url), 'utf8')
    assert.match(index, /setCardHeight\(closedHeight\(/)
    const plan = readFileSync(new URL('../src/renderer/src/features/overview/Plan.tsx', import.meta.url), 'utf8')
    assert.match(plan, /key="fold" data-fold/)
  })
})

describe('island surfaces stay calm', () => {
  const src = (p: string): string => readFileSync(new URL(`../src/renderer/src/features/${p}`, import.meta.url), 'utf8')

  test('the hover step card shows one idea at a time and folds the plan (MIC-168)', () => {
    const lines = src('overview/Lines.tsx')
    assert.match(lines, /ideas\(text\)/)
    assert.match(lines, /data-part="idea-pager"/)
    assert.match(lines, /<AllSteps \/>/)
    assert.doesNotMatch(lines, /FullText/)
  })

  test('the "Before you start" sheet keeps its sections behind "All steps"', () => {
    const sheet = src('before-start/Sheet.tsx')
    const fold = sheet.slice(sheet.indexOf('<AllSteps>'), sheet.indexOf('</AllSteps>'))
    for (const t of ["What you'll build", 'How it works', "You'll need", 'Learn first']) assert.ok(fold.includes(t), t)
    assert.ok(sheet.indexOf('label="Start the lesson"') > sheet.indexOf('</AllSteps>'))
    assert.ok(sheet.indexOf('data-part="learn-first"') > sheet.indexOf('</AllSteps>'))
  })

  test('the fold control is quiet and plain', () => {
    const plan = src('overview/Plan.tsx')
    assert.match(plan, /'All steps'/)
    assert.doesNotMatch(plan, /#[0-9a-fA-F]{3,8}\b/)
  })
})

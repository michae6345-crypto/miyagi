/** features/drawer/readable.ts: lesson text in short pieces, not one long paragraph (Eyuel, Nov 28). */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { readable, sentences } from '../src/renderer/src/features/drawer/readable'

describe('readable lesson text', () => {
  test('empty text gives nothing, a short line stays one paragraph', () => {
    assert.deepEqual(readable(''), [])
    assert.deepEqual(readable(undefined), [])
    assert.deepEqual(readable('Run the cell.'), [{ kind: 'p', text: 'Run the cell.' }])
  })

  test('the engine’s own newlines and blank lines start new paragraphs', () => {
    assert.deepEqual(readable('First part.\n\nSecond part.\nThird part.'), [
      { kind: 'p', text: 'First part.' },
      { kind: 'p', text: 'Second part.' },
      { kind: 'p', text: 'Third part.' }
    ])
  })

  test('list marks become a list, plain or numbered', () => {
    assert.deepEqual(readable('You need:\n- a cell\n- the import\n* a run'), [
      { kind: 'p', text: 'You need:' },
      { kind: 'list', ordered: false, items: [{ text: 'a cell' }, { text: 'the import' }, { text: 'a run' }] }
    ])
    assert.deepEqual(readable('1. Open it\n2) Type it\n3. Run it'), [
      {
        kind: 'list',
        ordered: true,
        items: [
          { n: 1, text: 'Open it' },
          { n: 2, text: 'Type it' },
          { n: 3, text: 'Run it' }
        ]
      }
    ])
  })

  test('a numbered list keeps the engine’s own numbers, never renumbered from 1', () => {
    assert.deepEqual(readable('Next:\n3. Run the cell\n4. Read the output'), [
      { kind: 'p', text: 'Next:' },
      {
        kind: 'list',
        ordered: true,
        items: [
          { n: 3, text: 'Run the cell' },
          { n: 4, text: 'Read the output' }
        ]
      }
    ])
    // A list split by a paragraph carries on with its own numbers too.
    const parts = readable('1. Open it\n\nThen:\n2. Type it')
    assert.deepEqual(parts[2], { kind: 'list', ordered: true, items: [{ n: 2, text: 'Type it' }] })
  })

  test('an indented line continues the item before it', () => {
    assert.deepEqual(readable('- one\n  more of one\n- two'), [{ kind: 'list', ordered: false, items: [{ text: 'one more of one' }, { text: 'two' }] }])
  })

  test('a long paragraph splits every two sentences', () => {
    const long =
      'A tensor is a grid of numbers. Each layer turns one grid into another. The weights decide how. Training nudges the weights a little each step. After many steps the output gets close to the answer.'
    const out = readable(long)
    assert.equal(out.length, 3)
    assert.ok(out.every((b) => b.kind === 'p'))
    assert.equal(out[0].kind === 'p' && out[0].text, 'A tensor is a grid of numbers. Each layer turns one grid into another.')
  })

  test('a short paragraph of several sentences stays whole', () => {
    assert.equal(readable('Type it. Then run it.').length, 1)
  })

  test('sentences never split inside code, after an abbreviation or an initial', () => {
    assert.deepEqual(sentences('Call `x.Shape. Next` here. Then go.'), ['Call `x.Shape. Next` here.', 'Then go.'])
    assert.deepEqual(sentences('Use a list, e.g. Lists or sets. Done.'), ['Use a list, e.g. Lists or sets.', 'Done.'])
    assert.deepEqual(sentences('Ask J. Smith first. Then you.'), ['Ask J. Smith first.', 'Then you.'])
    assert.deepEqual(sentences('Set 3.5 here. Version 2 is next.'), ['Set 3.5 here.', 'Version 2 is next.'])
  })

  test('a lowercase word after a period is not a new sentence (file.py, x.shape)', () => {
    assert.deepEqual(sentences('Open main.py and look. then stop.'), ['Open main.py and look. then stop.'])
  })

  test('Windows line ends are handled', () => {
    assert.equal(readable('One.\r\nTwo.').length, 2)
  })
})

describe('readable perIdea: the lesson panel step text, one sentence per piece (MIC-168)', () => {
  test('a short two-sentence paragraph splits', () => {
    assert.deepEqual(readable('Make a new cell. Then type the import.', { perIdea: true }), [
      { kind: 'p', text: 'Make a new cell.' },
      { kind: 'p', text: 'Then type the import.' }
    ])
  })

  test('without perIdea a short paragraph stays whole', () => {
    assert.deepEqual(readable('Make a new cell. Then type the import.'), [{ kind: 'p', text: 'Make a new cell. Then type the import.' }])
  })

  test('the step intro asks for perIdea', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../src/renderer/src/features/drawer/v2/StepBody.tsx', import.meta.url), 'utf8')
    assert.match(src, /part="panel-instructions" perIdea/)
  })
})

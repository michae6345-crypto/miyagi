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
      { kind: 'list', ordered: false, items: ['a cell', 'the import', 'a run'] }
    ])
    assert.deepEqual(readable('1. Open it\n2) Type it\n3. Run it'), [{ kind: 'list', ordered: true, items: ['Open it', 'Type it', 'Run it'] }])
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

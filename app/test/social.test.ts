/**
 * features/social (docs/SOCIAL.md): what crosses IPC is cleaned and bounded, codes read the way people paste them, the
 * board copy stays calm, and the brand rules hold in the package (no hex colors, no green outside passed, no emoji).
 * Run: node --import tsx --import ./test/setup.mjs --test test/social.test.ts
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  cleanBoard,
  cleanBon,
  cleanFriends,
  cleanMe,
  cleanMessages,
  draftText,
  friendsLine,
  globalLine,
  ordinal,
  readCode,
  resetsIn,
  showCode,
  type Board
} from '../src/renderer/src/features/social/model'

const DIR = join(__dirname, '../src/renderer/src/features/social')

describe('social: cleaning what crosses IPC', () => {
  it('keeps only valid public ids and bounded names', () => {
    const f = cleanFriends({
      friends: [
        { id: 'u_maya000000', name: 'Maya O.', week: 12.4 },
        { id: 'sub-123', name: 'Leak' },
        { id: 'u_leo0000000', name: '' },
        { id: 'u_tom0000000', name: 'x'.repeat(80), week: -3 }
      ],
      incoming: 'nope'
    })
    assert.deepEqual(
      f.friends.map((x) => [x.id, x.name.length, x.week]),
      [
        ['u_maya000000', 7, 12],
        ['u_tom0000000', 24, 0]
      ]
    )
    assert.deepEqual(f.incoming, [])
  })
  it('a teen record never reads as on the global board', () => {
    assert.equal(
      cleanMe({
        id: 'u_sam0000000',
        name: 'Sam',
        code: 'k7qm4zxp',
        global: true,
        band: '13-17'
      })?.global,
      false
    )
    assert.equal(
      cleanMe({
        id: 'u_sam0000000',
        name: 'Sam',
        code: 'k7qm4zxp',
        global: true,
        band: '18+'
      })?.code,
      'K7QM4ZXP'
    )
  })
  it('messages are text, bounded, with a sender of me or them', () => {
    const m = cleanMessages({
      messages: [
        { id: 1, from: 'me', text: 'hi', at: 1 },
        { id: 2, from: 'admin', text: 'x'.repeat(5000), at: 2 },
        { id: 0, text: 'no id' }
      ]
    })
    assert.deepEqual(
      m.map((x) => [x.from, x.text.length]),
      [
        ['me', 2],
        ['them', 1000]
      ]
    )
  })
  it('a board keeps ranks positive or null', () => {
    const b = cleanBoard(
      {
        week: { start: '2026-11-30', end: '2026-12-06' },
        entries: [{ id: 'u_ana0000000', name: 'Ana', rank: 0, reps: 0 }],
        you: { rank: 2, reps: 8, of: 3 }
      },
      'friends'
    )
    assert.equal(b?.entries[0].rank, null)
    assert.deepEqual(b?.you, { rank: 2, reps: 8, of: 3 })
  })
})

describe('social: each person as their bon', () => {
  it('only the colors the app offers, levels 1 to 8, else the bon a new learner starts with', () => {
    assert.deepEqual(cleanBon({ skin: 'lilac', level: 6 }), {
      skin: 'lilac',
      level: 6
    })
    assert.deepEqual(cleanBon({ skin: 'cream-sage', level: 3 }), {
      skin: 'sand',
      level: 3
    }) // stage-only skins aren't offered
    assert.deepEqual(cleanBon({ skin: 'url(evil)', level: 99 }), {
      skin: 'sand',
      level: 8
    })
    assert.deepEqual(cleanBon(undefined), { skin: 'sand', level: 1 })
  })
  it('every person that crosses IPC carries one', () => {
    const f = cleanFriends({
      friends: [
        {
          id: 'u_maya000000',
          name: 'Maya O.',
          week: 3,
          bon: { skin: 'sky', level: 4 }
        }
      ]
    })
    assert.deepEqual(f.friends[0].bon, { skin: 'sky', level: 4 })
  })
})

describe('social: codes', () => {
  it('reads a code, a dashed code or a whole link; refuses look-alike letters', () => {
    assert.equal(readCode(' k7qm-4zxp '), 'K7QM4ZXP')
    assert.equal(readCode('https://example.test/f/K7QM4ZXP'), 'K7QM4ZXP')
    assert.equal(readCode('miyagi://friend/k7qm4zxp'), 'K7QM4ZXP')
    assert.equal(readCode('KAI2XP7M'), '') // I is not in the alphabet
    assert.equal(readCode('K7QM'), '')
    assert.equal(showCode('K7QM4ZXP'), 'K7QM-4ZXP')
  })
  it('a draft drops control and bidi characters and keeps newlines', () => {
    assert.equal(draftText('  a‮b\r\nc\u0000 '), 'ab\nc')
    assert.equal(draftText('x'.repeat(1001)), '')
  })
})

describe('social: calm copy', () => {
  const board = (you: Board['you'], n = 4): Board => ({
    board: 'friends',
    week: { start: '', end: '' },
    entries: Array.from({ length: n }, (_, i) => ({
      id: `u_a${i}00000000`,
      name: 'A',
      initial: 'A',
      rank: i + 1,
      reps: 1,
      you: i === 0
    })),
    you
  })
  it('says where you are, never that you fell behind', () => {
    assert.equal(friendsLine(board({ rank: 2, reps: 8, of: 3 })), 'You passed 8 steps this week. 2nd of 4 on your board.')
    assert.equal(friendsLine(board({ rank: null, reps: 0, of: 3 })), 'Pass a step and you’re on the board.')
    assert.equal(globalLine(board({ rank: 400, reps: 3, of: 2000, top_pct: 20 })), 'You’re in the top 20% this week, with 3 steps.')
    assert.equal(globalLine(board({ rank: 900, reps: 1, of: 1000 })), 'You passed 1 step this week.')
    assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 102].map(ordinal), ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '102nd'])
    for (const line of [friendsLine(board({ rank: 4, reps: 1, of: 4 })), globalLine(board({ rank: 40, reps: 1, of: 41 })), resetsIn(Date.UTC(2026, 11, 2))])
      assert.doesNotMatch(line, /behind|lost|drop|last place|only|fail/i)
  })
})

describe('social: brand lint over the package', () => {
  const files = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && f !== 'web.ts')
  for (const f of files) {
    const src = readFileSync(join(DIR, f), 'utf8')
    it(`${f}: tokens only, no green, no emoji, no innerHTML`, () => {
      // The one exception: the podium's gold, silver and bronze (parts.tsx MEDAL, founder's call Dec 6).
      const rest = src.replace(/^const MEDAL: [\s\S]*?^\]$/m, '')
      assert.doesNotMatch(rest, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
      assert.doesNotMatch(src, /color\.green|brand\.pastel|actionTone|dangerouslySetInnerHTML|innerHTML/)
      assert.doesNotMatch(src, /\p{Extended_Pictographic}/u)
      assert.doesNotMatch(src, /Miyagi(?![A-Z])/) // the product calls itself miyagi
    })
  }
})

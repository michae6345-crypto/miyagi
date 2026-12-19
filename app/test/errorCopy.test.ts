/**
 * Error and failure copy (Michael, Nov 28, before demo test 1): every line a learner reads when something stalls is
 * correct, calm and formatted the same way: sentence case, what happened then what to do, 12 words or fewer, lowercase
 * miyagi, no exclamation marks, and never raw text (an exception's "Error:", a stack frame, "undefined", "null"), an
 * unsupported editor's name or a hex color. Codes and raw reasons live only in Copy details.
 *
 * Two layers: the pure helpers in features/errors/copy.ts (what the pill shows for an engine `error`, the build-failed
 * card's words), and a scan of the message catalogs' string literals and JSX text.
 * Run from app/: node --import tsx --import ./test/setup.mjs --test test/errorCopy.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  actionLabel,
  buildFailedTitle,
  buildReason,
  ERROR_FALLBACK,
  errorLine,
  FAIL_REASON,
  findAnotherLabel,
  LIBRARY_REASON,
  withoutLead
} from '../src/renderer/src/features/errors/copy'

const words = (t: string): number => t.trim().split(/\s+/).filter(Boolean).length

describe('the pill line for an engine error (errorLine)', () => {
  test("the engine's own lines pass through unchanged", () => {
    for (const t of [
      "That's taking too long. Try again.",
      "miyagi can't answer right now. It tries again soon.",
      "Couldn't check this step. miyagi keeps watching.",
      "Couldn't open nn.py. Try again.",
      "miyagi couldn't verify this Mac. Try again in a moment.",
      "miyagi isn't available in your region yet.",
      'Turn on Screen Recording for miyagi in System Settings.',
      'Search failed. Paste a YouTube link instead.'
    ])
      assert.equal(errorLine(t), t)
  })

  test('raw text never reaches the pill: the fallback says what to do instead', () => {
    for (const raw of [
      'Traceback (most recent call last):\n  File "server/orchestrator/session.py", line 12, in go',
      "KeyError: 'step'",
      'TypeError: Cannot read properties of undefined (reading "id")',
      "[Errno 2] No such file or directory: 'python3'",
      'connect ECONNREFUSED 127.0.0.1:8765',
      "Couldn't open /Users/someone/miyagi/nn.py",
      'API 503: overloaded',
      'HTTP 401',
      "{'type': 'error', 'error': {'type': 'overloaded_error'}}",
      'undefined',
      'null',
      '    at Object.<anonymous> (/app/out/main/index.js:12:3)',
      'Open it in Cursor instead.',
      '',
      '   '
    ])
      assert.equal(errorLine(raw), ERROR_FALLBACK, raw)
    for (const v of [undefined, null, 42, { message: 'x' }]) assert.equal(errorLine(v), ERROR_FALLBACK)
  })

  test('one line: an "Error:" prefix goes, the first line stays, the brand is lowercase, no exclamation', () => {
    assert.equal(errorLine("Error: Couldn't open nn.py. Try again."), "Couldn't open nn.py. Try again.")
    assert.equal(errorLine("Couldn't build the rest.\nFinish the steps you have."), "Couldn't build the rest.")
    assert.equal(errorLine('Miyagi is offline!'), 'miyagi is offline.')
    assert.equal(errorLine("  That's   taking too long.  "), "That's taking too long.")
  })

  test('the fallback itself follows the rules', () => {
    assert.ok(words(ERROR_FALLBACK) <= 12 && !/!/.test(ERROR_FALLBACK) && /try again/i.test(ERROR_FALLBACK))
  })
})

describe('the cards', () => {
  test('VS Code closed: the body never repeats the title', () => {
    const t = 'Your place is saved'
    assert.equal(withoutLead('Your place is saved. Reopen nn.py and pick up at Build the model.', t), 'Reopen nn.py and pick up at Build the model.')
    assert.equal(withoutLead('Reopen the notebook and pick up at Build the model.', t), 'Reopen the notebook and pick up at Build the model.')
    assert.equal(withoutLead('Your place is saved.', t), 'Your place is saved.') // nothing after it: kept whole
  })

  test("a blocker's action kind is never a button label", () => {
    assert.equal(actionLabel('open_editor'), undefined) // the engine's editor_closed blocker
    assert.equal(actionLabel('reopen'), undefined)
    assert.equal(actionLabel(undefined), undefined)
    assert.equal(actionLabel('Select Kernel'), 'Select Kernel') // the kernel blocker's label
  })

  test('the build-failed card names what failed and never says it twice', () => {
    assert.equal(buildFailedTitle(undefined), "This video couldn't become a lesson")
    assert.equal(buildFailedTitle('youtube'), "This video couldn't become a lesson")
    assert.equal(buildFailedTitle('library'), "This lesson couldn't start")
    assert.equal(buildFailedTitle('web'), "This lesson couldn't be built")
    assert.equal(findAnotherLabel('youtube'), 'Find another video')
    assert.equal(findAnotherLabel('library'), 'Find another lesson')
    // "Couldn't start this lesson." (the engine's LIBRARY_FAILED) under "This lesson couldn't start": ours instead
    assert.equal(buildReason("Couldn't start this lesson.", 'unknown', 'library'), LIBRARY_REASON)
    assert.equal(buildReason("Couldn't build this lesson.", 'network', 'youtube'), FAIL_REASON.network)
    assert.equal(buildReason('It has no captions to build steps from.', 'no_captions'), 'It has no captions to build steps from.')
    assert.equal(buildReason("KeyError: 'x'", 'too_long'), FAIL_REASON.too_long)
    assert.equal(buildReason(undefined, 'nope'), FAIL_REASON.unknown)
  })
})

// ---- the catalog scan ----------------------------------------------------------------------------------------------

/** Every user-facing message catalog: the errors feature, the pill, and the other places that say something failed. */
const CATALOGS = [
  'renderer/src/features/errors/copy.ts',
  'renderer/src/features/errors/cards.tsx',
  'renderer/src/features/errors/lines.tsx',
  'renderer/src/features/errors/startup.ts',
  'renderer/src/features/errors/gate.ts',
  'renderer/src/features/errors/boot.tsx',
  'renderer/src/features/errors/store.ts',
  'renderer/src/core/lesson.ts',
  'renderer/src/features/pill/index.tsx',
  'renderer/src/features/pill/store.ts',
  'renderer/src/features/library/startWait.ts',  // the Library window's and the dashboard's start copy
  'renderer/src/features/library/menuOptions.ts',
  'renderer/src/features/circle/store.ts',
  'renderer/src/features/updates/Card.tsx',
  'renderer/src/features/onboarding/rowsDerive.ts',
  'renderer/src/features/onboarding/store.ts',
  'renderer/src/features/signincard/notice.ts',
  'renderer/src/features/auth/model.ts',
  'renderer/src/features/drawer/v2/Help.tsx',
  'renderer/src/features/drawer/v2/StepBody.tsx',
  'main/engine.ts',
  'main/localEngine.ts'
]

/** Is the text before `at` a place a regex literal may start (not a division)? */
function regexHere(src: string, at: number): boolean {
  const before = src.slice(Math.max(0, at - 40), at).trimEnd()
  if (!before) return true
  return /[(,=:[!&|?{};+\-*%<>~^]$/.test(before) || /(?:^|[^\w$])(?:return|typeof|case|in|of|void|throw|yield|await)$/.test(before)
}

/** The end of a regex literal starting at `at` (its flags included). */
function skipRegex(src: string, at: number): number {
  let i = at + 1
  let cls = false
  while (i < src.length && src[i] !== '\n') {
    const c = src[i]
    if (c === '\\') i += 2
    else {
      if (c === '[') cls = true
      else if (c === ']') cls = false
      else if (c === '/' && !cls) break
      i++
    }
  }
  i++
  while (i < src.length && /[a-z]/i.test(src[i])) i++
  return i
}

/**
 * The string literals of a TS/TSX source and its JSX text, comments left out. A template's `${copy.name}` reads as
 * "miyagi", any other `${...}` as "X".
 */
function messages(src: string): string[] {
  const out: string[] = []
  let code = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    const d = src[i + 1]
    if (c === '/' && d === '/') {
      const j = src.indexOf('\n', i)
      i = j < 0 ? n : j
      continue
    }
    if (c === '/' && d === '*') {
      const j = src.indexOf('*/', i + 2)
      i = j < 0 ? n : j + 2
      code += ' '
      continue
    }
    if (c === "'" || c === '"') {
      let j = i + 1
      let s = ''
      while (j < n && src[j] !== c && src[j] !== '\n') {
        if (src[j] === '\\') {
          s += src[j + 1] ?? ''
          j += 2
        } else s += src[j++]
      }
      out.push(s)
      code += `${c}${s}${c}`
      i = j + 1
      continue
    }
    if (c === '`') {
      let j = i + 1
      let s = ''
      while (j < n && src[j] !== '`') {
        if (src[j] === '\\') {
          s += src[j + 1] ?? ''
          j += 2
        } else if (src[j] === '$' && src[j + 1] === '{') {
          let depth = 1
          let k = j + 2
          while (k < n && depth > 0) {
            if (src[k] === '{') depth++
            else if (src[k] === '}') depth--
            k++
          }
          s += src.slice(j + 2, k - 1).trim() === 'copy.name' ? 'miyagi' : 'X'
          j = k
        } else s += src[j++]
      }
      out.push(s)
      code += '``'
      i = j + 1
      continue
    }
    if (c === '/' && d !== '>' && regexHere(src, i)) {
      i = skipRegex(src, i)
      code += '/r/'
      continue
    }
    code += c
    i++
  }
  for (const m of code.matchAll(/>\s*([A-Z][^<>{}\n]*?)\s*</g)) out.push(m[1])
  return out
}

/** A sentence or a label a person reads (not a class list, a key, a path or code). */
function prose(t: string): boolean {
  const s = t.trim()
  return /^(?:[A-Z]|miyagi\b)/.test(s) && /\s/.test(s) && /[a-z]/.test(s) && !/[{};=]|=>|\(\)/.test(s)
}

const BANNED: Array<[RegExp, string]> = [
  [/\b(?:Error|Exception)\s*:/, 'a raw "Error:"'],
  [/\bundefined\b/, '"undefined"'],
  [/\bnull\b/, '"null"'],
  [/\bTraceback\b|\bat \S+ \(|\.(?:py|tsx?|m?js)(?::\d+|", line)/, 'a stack frame'],
  [/!/, 'an exclamation mark'],
  [/\bCursor\b/, 'an editor miyagi does not support'],
  [/#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b/, 'a hex color'],
  [/\bMiyagi\b/, 'a capital M (the brand is lowercase)'],
  [/—/, 'an em dash']
]

/** A line that says something failed or stalls: those are held to 12 words (one line, one action). */
const FAILURE = /couldn.t|can.t|didn.t|isn.t|wasn.t|failed|stopped|offline|try again|not responding|no answer|too long|went wrong|not connected/i

describe('the message catalogs', () => {
  const all = CATALOGS.map((f) => ({ f, lines: messages(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')).filter(prose) }))

  test('the scan reads every catalog (and finds the lines this test is about)', () => {
    for (const { f, lines } of all) assert.ok(lines.length > 0, `${f}: no messages found`)
    const flat = all.flatMap((x) => x.lines)
    for (const want of ["Restart didn't work. Quit and reopen miyagi.", "That's taking too long. Try again.", "Couldn't copy", 'No answer from miyagi yet. Try again.'])
      assert.ok(flat.includes(want), want)
  })

  test('no raw text, no exclamation marks, no unsupported editor, no hex, lowercase miyagi, no em dash', () => {
    const bad: string[] = []
    for (const { f, lines } of all)
      for (const t of lines) for (const [re, why] of BANNED) if (re.test(t)) bad.push(`${f}: ${why}: ${JSON.stringify(t)}`)
    assert.deepEqual(bad, [])
  })

  test('every failure line is 12 words or fewer', () => {
    const long: string[] = []
    for (const { f, lines } of all) for (const t of lines) if (FAILURE.test(t) && words(t) > 12) long.push(`${f}: ${words(t)} words: ${JSON.stringify(t)}`)
    assert.deepEqual(long, [])
  })

  test('one wording per thing: the old variants are gone', () => {
    const flat = all.flatMap((x) => x.lines).join('\n')
    for (const old of [
      'That is taking too long', // the engine says "That's taking too long. Try again."
      'No answer from the engine', // "the engine" is not a learner's word: "No answer from miyagi yet"
      'Could not copy', // "Couldn't copy" (boot.tsx said it one way, the cards another)
      'Restart did not work',
      'Start the engine, then try again', // the app starts its own engine: the learner can't
      "Engine didn't start",
      'Install the engine', // a copy without its engine is downloaded again, never installed
      "The engine isn't installed yet",
      'Reconnecting…'
    ])
      assert.ok(!flat.includes(old), old)
  })
})

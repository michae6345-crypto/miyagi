/**
 * What's new (agents/whats-new.md), offline: nothing is fetched, opened or shown. The pure rules (renderer/src/features/
 * whatsnew/log.ts) with plain values, and the main feature (createWhatsNew) over a temp userData with a fake context.
 *
 *   log rules       same notes merge to the higher version, new notes add an entry, older ignored, cap 30, bad file
 *   lastSeen        fresh install (no card), upgrade from an older build (card once), seen clears it, a newer version
 *                   with new notes shows it again, the same notes on a newer build do not
 *   card pick       the newest entry this copy has run; none without notes; never offline-safe
 *   PR 348            a body with "## What's new", six lines, "## Install" ... gives exactly those six lines
 *   main            the file, the broadcasts, the handles, offline-safe, the real onReleaseRead feed from updates
 *   gating, words   the island card's pure gate; copy length; the brand grep over this lane's files
 *   renderer        Got it and Esc mark it seen, See all's invoke order, only the #/settings window opens the page
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, before, beforeEach, describe, test } from 'node:test'
import type { MainContext } from '../src/main/context'
import { createUpdates } from '../src/main/features/updates'
import { emitRelease, type ReleaseNotes } from '../src/main/features/updates/live'
import { createWhatsNew } from '../src/main/features/whatsnew'
import { readRelease, type UpdateView } from '../src/renderer/src/features/updates/manifest'
import {
  addRelease,
  CARD_LINES,
  cardActive,
  cardPick,
  cardReady,
  cleanLines,
  markSeen,
  MAX_ENTRIES,
  pageEntries,
  readLog,
  shortDate,
  startLog,
  viewOf,
  WN_COPY,
  WN_KEYWORDS,
  type WnEntry,
  type WnLog,
  type WnView
} from '../src/renderer/src/features/whatsnew/log'
import { until } from './harness'

const N1 = ['Lessons open faster.', 'Calmer cards.']
const N2 = ['The island lives in the notch.', 'Light mode everywhere.', 'Push to talk.', 'Fewer prompts.']
const N3 = ['Check my work is quicker.']
const T = 1_764_000_000_000
const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length
const entry = (version: string, notes: string[], since?: string, at = T): WnEntry => ({ version, ...(since ? { since } : {}), notes, at })

/** The "mac" release body as scripts/release-notes.sh writes it after PR 348 (MIC-94): "What's new" first, six lines. */
const BODY_348 = [
  "## What's new",
  '- Notarized by Apple, so it opens like any other Mac app.',
  "- No API key to set up. AI help runs on miyagi's cloud.",
  '- Setup turns each permission green as soon as you allow it.',
  '- A Keychain password prompt no longer stops miyagi from opening.',
  '- Check my work reads the code you have, and Continue picks up where you left off.',
  '- End a lesson from the lesson menu or the menu bar.',
  '',
  '## Install',
  "miyagi is a tutor that walks you through a lesson inside the app you're learning.",
  '',
  '1. Download the .dmg below.',
  '2. Open it and drag miyagi to Applications.',
  '',
  '## Known issues',
  "- Intel Macs aren't supported yet.",
  '',
  '## Help',
  'Email support@miyagi.study. Privacy: [miyagi.study/privacy](https://miyagi.study/privacy)',
  '',
  'Version: 0.1.3105',
  'Build 1d453ca0'
].join('\n')
const SIX_348 = [
  'Notarized by Apple, so it opens like any other Mac app.',
  "No API key to set up. AI help runs on miyagi's cloud.",
  'Setup turns each permission green as soon as you allow it.',
  'A Keychain password prompt no longer stops miyagi from opening.',
  'Check my work reads the code you have, and Continue picks up where you left off.',
  'End a lesson from the lesson menu or the menu bar.'
]
const DMG_URL = 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg'
const release348 = (version = '0.1.3105'): Record<string, unknown> => ({
  tag_name: 'mac',
  name: `miyagi ${version}`,
  draft: false,
  prerelease: false,
  body: BODY_348.replace('Version: 0.1.3105', `Version: ${version}`),
  assets: [{ name: 'Miyagi-Mac.dmg', size: 180_000_000, state: 'uploaded', browser_download_url: DMG_URL }]
})

let warns: string[] = []
const warn0 = console.warn
const info0 = console.info
beforeEach(() => {
  warns = []
  console.warn = (...a: unknown[]) => void warns.push(a.map(String).join(' '))
  console.info = () => undefined
})
afterEach(() => {
  console.warn = warn0
  console.info = info0
})

// ---- log rules --------------------------------------------------------------------------------------------------------

describe('log rules', () => {
  const empty: WnLog = { entries: [] }

  test('new notes on a newer version: a new entry on top', () => {
    const a = addRelease(empty, { version: '0.1.5', notes: N1 }, T)!
    assert.deepEqual(a.entries, [entry('0.1.5', N1)])
    const b = addRelease(a, { version: '0.1.6', notes: N2 }, T + 1)!
    assert.deepEqual(b.entries, [entry('0.1.6', N2, undefined, T + 1), entry('0.1.5', N1)])
  })

  test('the same notes on another version: the same entry, the higher version, the lower since', () => {
    const a: WnLog = { entries: [entry('0.1.5', N1)] }
    assert.deepEqual(addRelease(a, { version: '0.1.7', notes: N1 }, T + 9)!.entries, [entry('0.1.7', N1, '0.1.5')], 'the date stays the first one')
    assert.deepEqual(addRelease(a, { version: '0.1.4', notes: N1 }, T)!.entries, [entry('0.1.5', N1, '0.1.4')], 'a lower build with the same notes')
    const ranged: WnLog = { entries: [entry('0.1.7', N1, '0.1.5')] }
    assert.equal(addRelease(ranged, { version: '0.1.6', notes: N1 }, T), undefined, 'inside the range: nothing changes')
    assert.equal(addRelease(a, { version: '0.1.5', notes: N1 }, T), undefined, 'the same release read again (every 6 h)')
  })

  test('older versions with other notes are ignored, and so is the same version with other notes', () => {
    const a: WnLog = { entries: [entry('0.1.6', N2), entry('0.1.5', N1)] }
    assert.equal(addRelease(a, { version: '0.1.5', notes: N3 }, T), undefined)
    assert.equal(addRelease(a, { version: '0.1.6', notes: N3 }, T), undefined)
    assert.equal(addRelease(a, { version: '0.1.5', notes: N1 }, T), undefined, 'only the newest entry merges')
  })

  test('no notes, or a bad version: nothing recorded', () => {
    assert.equal(addRelease(empty, { version: '0.1.5', notes: [] }, T), undefined)
    assert.equal(addRelease(empty, { version: '0.1.5', notes: ['', '  ', 5] }, T), undefined)
    assert.equal(addRelease(empty, { version: '../0.1.5', notes: N1 }, T), undefined)
    assert.equal(addRelease(empty, { version: 7, notes: N1 }, T), undefined)
  })

  test('at most 30 entries: the oldest goes', () => {
    let log: WnLog = empty
    for (let i = 1; i <= 35; i++) log = addRelease(log, { version: `0.1.${i}`, notes: [`Change ${i}.`] }, T + i)!
    assert.equal(log.entries.length, MAX_ENTRIES)
    assert.equal(log.entries[0].version, '0.1.35')
    assert.equal(log.entries.at(-1)!.version, '0.1.6')
  })

  test('lines: strings only, trimmed, nothing empty or too long, at most six', () => {
    assert.deepEqual(cleanLines(['  a  b ', '', 3, 'x'.repeat(201), 'c', 'd', 'e', 'f', 'g', 'h']), ['a b', 'c', 'd', 'e', 'f', 'g'])
    assert.deepEqual(cleanLines('not a list'), [])
  })

  test('a bad file is an empty log; bad entries are dropped', () => {
    for (const raw of [undefined, null, 'text', 7, [], { entries: 'x' }]) assert.deepEqual(readLog(raw), { entries: [] })
    const got = readLog({
      lastSeen: '0.1.4; rm -rf',
      entries: [
        { version: '0.1.6', since: '0.1.5', notes: N2, at: T },
        { version: '0.1.5', since: '0.1.9', notes: N1, at: -1 },
        { version: 'x', notes: N1, at: T },
        { version: '0.1.3', notes: [], at: T },
        'junk'
      ]
    })
    assert.deepEqual(got, { entries: [entry('0.1.6', N2, '0.1.5'), entry('0.1.5', N1, undefined, 0)] }, 'a since above its version is dropped')
    assert.deepEqual(readLog({ lastSeen: '0.1.4', entries: [] }), { lastSeen: '0.1.4', entries: [] })
    // A date past what a JS Date holds would print as an invalid date: it reads as unknown (0).
    assert.equal(readLog({ entries: [{ version: '0.1.6', notes: N1, at: 1e20 }] }).entries[0].at, 0)
  })
})

// ---- lastSeen and the card --------------------------------------------------------------------------------------------

describe('lastSeen', () => {
  test('a fresh install: lastSeen is this version, written, no card', () => {
    assert.deepEqual(startLog(undefined, false, '0.1.5'), { log: { lastSeen: '0.1.5', entries: [] }, write: true })
    const log = addRelease(startLog(undefined, false, '0.1.5').log, { version: '0.1.5', notes: N1 }, T)!
    assert.equal(cardPick(log, '0.1.5'), undefined)
  })

  test('an upgrade from a build before this lane (updates.json, no whats-new.json): the card once', () => {
    const start = startLog(undefined, true, '0.1.6')
    assert.deepEqual(start, { log: { entries: [] }, write: false })
    assert.equal(cardPick(start.log, '0.1.6'), undefined, 'no notes yet: wait')
    const log = addRelease(start.log, { version: '0.1.6', notes: N2 }, T)!
    assert.deepEqual(cardPick(log, '0.1.6'), entry('0.1.6', N2))
    const seen = markSeen(log, '0.1.6')!
    assert.equal(seen.lastSeen, '0.1.6')
    assert.equal(cardPick(seen, '0.1.6'), undefined)
  })

  test('a saved file is kept as it is (one without lastSeen is still the upgrade)', () => {
    const saved: WnLog = { entries: [entry('0.1.5', N1)] }
    assert.deepEqual(startLog(saved, false, '0.1.6'), { log: saved, write: false })
  })

  test('seen, then a newer version with new notes: the card again; the same notes on a newer build: not', () => {
    let log: WnLog = { lastSeen: '0.1.5', entries: [entry('0.1.5', N1)] }
    log = addRelease(log, { version: '0.1.6', notes: N1 }, T)!
    assert.equal(cardPick(log, '0.1.6'), undefined, 'an hourly build with the same notes')
    log = addRelease(log, { version: '0.1.7', notes: N2 }, T)!
    assert.deepEqual(cardPick(log, '0.1.7')?.notes, N2)
    log = markSeen(log, '0.1.7')!
    assert.equal(cardPick(log, '0.1.7'), undefined)
    log = addRelease(log, { version: '0.1.8', notes: N3 }, T)!
    assert.deepEqual(cardPick(log, '0.1.8')?.notes, N3)
  })

  test('seen never lowers it (an older copy installed by hand)', () => {
    assert.equal(markSeen({ lastSeen: '0.1.7', entries: [] }, '0.1.5'), undefined)
    assert.equal(markSeen({ lastSeen: '0.1.7', entries: [] }, '0.1.7'), undefined)
    assert.equal(markSeen({ entries: [] }, '0.1.5')!.lastSeen, '0.1.5')
  })
})

describe('card pick', () => {
  test('the newest entry this copy has run, not one above it', () => {
    const log: WnLog = { lastSeen: '0.1.4', entries: [entry('0.1.7', N3), entry('0.1.6', N2), entry('0.1.5', N1)] }
    assert.deepEqual(cardPick(log, '0.1.6'), entry('0.1.6', N2))
    assert.deepEqual(cardPick(log, '0.1.5'), entry('0.1.5', N1))
    assert.equal(cardPick(log, '0.1.4'), undefined, 'not above lastSeen')
  })

  test('the check read ahead (hourly builds share notes): the range still counts for the version running', () => {
    // On 0.1.4 the check read 0.1.5 (new notes); on 0.1.5 it reads 0.1.6 with the same notes.
    let log: WnLog = { lastSeen: '0.1.4', entries: [entry('0.1.4', N1)] }
    log = addRelease(log, { version: '0.1.5', notes: N2 }, T)!
    log = addRelease(log, { version: '0.1.6', notes: N2 }, T)!
    assert.deepEqual(log.entries[0], entry('0.1.6', N2, '0.1.5'))
    assert.deepEqual(cardPick(log, '0.1.5')?.notes, N2)
    assert.deepEqual(viewOf(log, '0.1.5').card, { version: '0.1.5', notes: N2.slice(0, CARD_LINES) }, 'never a version above the one running')
  })

  test('notes the learner already had are not new', () => {
    const log: WnLog = { lastSeen: '0.1.5', entries: [entry('0.1.7', N1, '0.1.4')] }
    assert.equal(cardPick(log, '0.1.7'), undefined)
  })

  test('none without notes, none with nothing this copy has run, never in offline-safe', () => {
    assert.equal(cardPick({ entries: [] }, '0.1.6'), undefined)
    assert.equal(cardPick({ lastSeen: '0.1.4', entries: [entry('0.1.9', N1)] }, '0.1.6'), undefined)
    const log: WnLog = { lastSeen: '0.1.4', entries: [entry('0.1.6', N2)] }
    assert.ok(cardPick(log, '0.1.6'))
    assert.equal(cardPick(log, '0.1.6', true), undefined)
    assert.equal(viewOf(log, '0.1.6', true).card, undefined)
    assert.equal(viewOf(log, '0.1.6', true).entries.length, 1, 'the page still lists saved entries')
  })

  test('the card shows at most three lines', () => {
    const card = viewOf({ entries: [entry('0.1.6', SIX_348)] }, '0.1.6').card!
    assert.deepEqual(card, { version: '0.1.6', notes: SIX_348.slice(0, 3) })
  })
})

describe('the page', () => {
  test('newest first, only versions this copy has run, the running one says This version', () => {
    const entries = [entry('0.1.9', N3), entry('0.1.7', N2, '0.1.5'), entry('0.1.4', N1, undefined, T - 1)]
    assert.deepEqual(pageEntries(entries, '0.1.6'), [
      { version: '0.1.6', notes: N2, at: T, here: true },
      { version: '0.1.4', notes: N1, at: T - 1, here: false }
    ])
    assert.deepEqual(
      pageEntries(entries, '0.1.9').map((e) => [e.version, e.here]),
      [
        ['0.1.9', true],
        ['0.1.7', false],
        ['0.1.4', false]
      ]
    )
    assert.deepEqual(pageEntries([], '0.1.6'), [])
  })

  test('dates: "Nov 29", another year adds it, unknown is empty', () => {
    const now = new Date(2026, 10, 30, 9).getTime()
    assert.equal(shortDate(new Date(2026, 10, 29, 12).getTime(), now), 'Nov 29')
    assert.equal(shortDate(new Date(2025, 11, 30, 12).getTime(), now), 'Dec 30, 2025')
    assert.equal(shortDate(0, now), '')
  })
})

describe('PR 348: the release body', () => {
  test('"## What\'s new", six lines, "## Install" ...: exactly those six lines in the entry', () => {
    const rel = readRelease(release348(), 'mac', 'arm64')!
    assert.equal(rel.version, '0.1.3105')
    assert.deepEqual(rel.notes, SIX_348)
    const log = addRelease({ entries: [] }, rel, T)!
    assert.deepEqual(log.entries, [entry('0.1.3105', SIX_348)])
  })
})

// ---- the main feature -------------------------------------------------------------------------------------------------

type Main = {
  root: string
  file: string
  ctx: MainContext
  broadcasts: [string, unknown][]
  invoke: (c: string, ...a: unknown[]) => unknown
  fire: (r: ReleaseNotes) => void
  stop: () => void
}

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function tempRoot(files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'miyagi-wn-')))
  roots.push(root)
  for (const [n, t] of Object.entries(files)) writeFileSync(join(root, n), t)
  return root
}

function makeMain(o: { root?: string; version?: string; offline?: boolean | (() => boolean); files?: Record<string, string>; realFeed?: boolean } = {}): Main {
  const root = o.root ?? tempRoot(o.files)
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const broadcasts: [string, unknown][] = []
  const fns = new Set<(r: ReleaseNotes) => void>()
  const ctx = {
    app: { getPath: () => root, getVersion: () => o.version ?? '0.1.6', on: () => undefined },
    broadcast: (c: string, p: unknown) => void broadcasts.push([c, p]),
    handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn)
  } as unknown as MainContext
  const { stop } = createWhatsNew(ctx, {
    offlineSafe: typeof o.offline === 'function' ? o.offline : () => o.offline === true,
    now: () => T,
    ...(o.realFeed
      ? {}
      : {
          onRelease: (fn) => {
            fns.add(fn)
            return () => void fns.delete(fn)
          }
        })
  })
  return {
    root,
    file: join(root, 'whats-new.json'),
    ctx,
    broadcasts,
    invoke: (c, ...a) => {
      const fn = handlers.get(c)
      if (!fn) throw new Error(`no handler ${c}`)
      return fn(...a)
    },
    fire: (r) => {
      for (const fn of fns) fn(r)
    },
    stop
  }
}

const saved = (m: Main): WnLog => JSON.parse(readFileSync(m.file, 'utf8')) as WnLog
const get = (m: Main): WnView => m.invoke('whatsnew:get') as WnView

describe('main: whats-new.json and the handles', () => {
  test('a fresh install writes lastSeen, shows no card, and records what the check reads', () => {
    const m = makeMain({ version: '0.1.5' })
    assert.deepEqual(saved(m), { lastSeen: '0.1.5', entries: [] })
    m.fire({ version: '0.1.5', notes: N1 })
    assert.deepEqual(saved(m).entries, [entry('0.1.5', N1)])
    assert.equal(get(m).card, undefined)
    assert.deepEqual(m.broadcasts.map((b) => b[0]), ['whatsnew'])
    m.fire({ version: '0.1.5', notes: N1 })
    assert.equal(m.broadcasts.length, 1, 'a repeat read changes nothing and says nothing')
  })

  test('across launches: same notes on the next build, no card; new notes, the card once; seen clears it', () => {
    const a = makeMain({ version: '0.1.5' })
    a.fire({ version: '0.1.5', notes: N1 })
    a.fire({ version: '0.1.6', notes: N1 })
    const b = makeMain({ root: a.root, version: '0.1.6' })
    assert.equal(get(b).card, undefined)
    b.fire({ version: '0.1.7', notes: N2 })
    const c = makeMain({ root: a.root, version: '0.1.7' })
    assert.deepEqual(get(c).card, { version: '0.1.7', notes: N2.slice(0, 3) })
    const v = c.invoke('whatsnew:seen') as WnView
    assert.equal(v.card, undefined)
    assert.equal(saved(c).lastSeen, '0.1.7')
    assert.deepEqual(c.broadcasts.at(-1), ['whatsnew', v])
    const d = makeMain({ root: a.root, version: '0.1.7' })
    assert.equal(get(d).card, undefined, 'once')
  })

  test('an upgrade from an older build: no file until something changes, then the card once', () => {
    const m = makeMain({ version: '0.1.6', files: { 'updates.json': '{"checkedAt":1}' } })
    assert.equal(existsSync(m.file), false)
    assert.equal(get(m).card, undefined, 'before the first check: wait')
    const again = makeMain({ root: m.root, version: '0.1.6' })
    assert.equal(get(again).card, undefined, 'nothing arrived last run: still waiting, still an upgrade')
    again.fire({ version: '0.1.6', notes: N2 })
    assert.deepEqual(get(again).card?.notes, N2.slice(0, 3))
    again.invoke('whatsnew:seen')
    assert.equal(get(makeMain({ root: m.root, version: '0.1.6' })).card, undefined)
  })

  test('a bad file is an empty log (the card may show once, as for an upgrade)', () => {
    const m = makeMain({ version: '0.1.6', files: { 'whats-new.json': '{not json' } })
    assert.deepEqual(get(m), { current: '0.1.6', entries: [] })
    m.fire({ version: '0.1.6', notes: N2 })
    assert.ok(get(m).card)
    assert.deepEqual(saved(m).entries, [entry('0.1.6', N2)])
  })

  test('whatsnew:page broadcasts to every window', () => {
    const m = makeMain()
    assert.equal(m.invoke('whatsnew:page'), true)
    assert.deepEqual(m.broadcasts, [['whatsnew:page', {}]])
  })

  test('offline-safe: nothing recorded or written, no card, the page still lists saved entries', () => {
    const log = JSON.stringify({ lastSeen: '0.1.4', entries: [entry('0.1.6', N2)] })
    const m = makeMain({ version: '0.1.6', offline: true, files: { 'whats-new.json': log } })
    const before = statSync(m.file).mtimeMs
    assert.equal(get(m).card, undefined)
    assert.deepEqual(get(m).entries, [entry('0.1.6', N2)])
    m.fire({ version: '0.1.7', notes: N3 })
    m.invoke('whatsnew:seen')
    assert.equal(readFileSync(m.file, 'utf8'), log)
    assert.equal(statSync(m.file).mtimeMs, before)
    assert.deepEqual(m.broadcasts, [])
    const fresh = makeMain({ offline: true })
    assert.equal(existsSync(fresh.file), false, 'a fresh install on the demo Mac writes nothing')
  })

  test('offline-safe turned on while miyagi runs: from then on no card, nothing recorded or written', () => {
    let flag = false
    const log = JSON.stringify({ lastSeen: '0.1.4', entries: [entry('0.1.6', N2)] })
    const m = makeMain({ version: '0.1.6', offline: () => flag, files: { 'whats-new.json': log } })
    assert.ok(get(m).card, 'wanted before')
    flag = true
    assert.equal(get(m).card, undefined, 'the renderer asks again before showing it: no card')
    assert.deepEqual(get(m).entries, [entry('0.1.6', N2)])
    m.fire({ version: '0.1.7', notes: N3 })
    m.invoke('whatsnew:seen')
    assert.equal(readFileSync(m.file, 'utf8'), log)
    assert.deepEqual(m.broadcasts, [])
    flag = false
    assert.ok(get(m).card, 'off again: the card is still owed')
  })

  test('the default feed is updates/live.ts onReleaseRead', () => {
    const m = makeMain({ version: '0.1.6', realFeed: true, files: { 'updates.json': '{}' } })
    emitRelease({ version: '0.1.6', notes: N2 })
    m.stop()
    emitRelease({ version: '0.1.7', notes: N3 })
    assert.deepEqual(saved(m).entries, [entry('0.1.6', N2)], 'stop() unsubscribes')
  })
})

describe('main: fed by the real update check (PR 348 body, fake fetch, nothing installed)', () => {
  test('a check reads the "mac" release; the log gets exactly the six What\'s new lines and the card shows', async () => {
    const root = tempRoot({ 'updates.json': '{"checkedAt":1}' })
    const quits: (() => void)[] = []
    const handlers = new Map<string, (...a: unknown[]) => unknown>()
    const broadcasts: [string, unknown][] = []
    const fetched: string[] = []
    const ctx = {
      app: {
        isPackaged: true,
        getPath: () => root,
        getVersion: () => '0.1.3105',
        whenReady: () => Promise.resolve(),
        on: (ev: string, fn: () => void) => {
          if (ev === 'before-quit') quits.push(fn)
        },
        quit: () => undefined
      },
      engine: { onEvent: () => undefined, onStatus: () => undefined },
      broadcast: (c: string, p: unknown) => void broadcasts.push([c, p]),
      handle: (c: string, fn: (...a: unknown[]) => unknown) => void handlers.set(c, fn)
    } as unknown as MainContext
    const wn = createWhatsNew(ctx, { offlineSafe: () => false, now: () => T })
    createUpdates(ctx, {
      offlineSafe: () => false,
      // A copy outside Applications: check-only, so nothing is downloaded or run.
      execPath: join(root, 'node'),
      home: join(root, 'home'),
      tmpdir: join(root, 'tmp'),
      platform: 'darwin',
      exec: async () => ({ code: 1, stdout: '', stderr: 'not run in tests' }),
      spawn: () => undefined,
      fetch: (async (url: string) => {
        fetched.push(String(url))
        return new Response(JSON.stringify(release348()), { status: 200 })
      }) as unknown as typeof fetch,
      resumeMs: 10_000_000
    })
    try {
      const v = (await handlers.get('updates:check')!()) as UpdateView
      assert.equal(v.phase, 'current')
      assert.deepEqual(fetched, ['https://api.github.com/repos/adrian-erlikhman/miyagi/releases/tags/mac'])
      await until(() => existsSync(join(root, 'whats-new.json')))
      const log = JSON.parse(readFileSync(join(root, 'whats-new.json'), 'utf8')) as WnLog
      assert.deepEqual(log.entries, [entry('0.1.3105', SIX_348)])
      assert.deepEqual((handlers.get('whatsnew:get')!() as WnView).card, { version: '0.1.3105', notes: SIX_348.slice(0, 3) })
    } finally {
      wn.stop()
      for (const q of quits) q()
    }
  })
})

// ---- the island card's gate, words and brand --------------------------------------------------------------------------

describe('the island card', () => {
  const on = { gateOpen: true, want: true, idle: true, updateCard: false, settled: true }
  test('up only with the gate open, wanted, idle, no update card, after the quiet wait', () => {
    assert.equal(cardActive(on), true)
    for (const k of ['gateOpen', 'want', 'idle', 'settled'] as const) assert.equal(cardActive({ ...on, [k]: false }), false, k)
    assert.equal(cardActive({ ...on, updateCard: true }), false, 'the update cards win, one card at a time')
    assert.equal(cardReady({ gateOpen: true, want: true, idle: true, updateCard: false }), true)
    assert.equal(cardReady({ gateOpen: true, want: true, idle: false, updateCard: false }), false)
  })
})

describe('words', () => {
  test('the card: our own words at most 12; every line calm and lowercase', () => {
    assert.ok(words(WN_COPY.title) + words(WN_COPY.seeAll) + words(WN_COPY.gotIt) <= 12)
    for (const l of Object.values(WN_COPY)) {
      assert.ok(words(l) <= 12, l)
      assert.doesNotMatch(l, /\bMiyagi\b/, l)
      assert.doesNotMatch(l, /[!\u2014]/, l)
    }
    assert.equal(WN_COPY.row, "What's new")
    assert.equal(WN_COPY.caption, 'What changed in each version.')
    assert.equal(WN_COPY.empty, 'Nothing yet. miyagi checks on its own.')
    for (const k of ['changelog', 'release', 'notes', 'news', 'version']) assert.ok(WN_KEYWORDS.split(' ').includes(k), k)
  })
})

describe('the brand grep over this lane', () => {
  const FILES = [
    'renderer/src/features/whatsnew/Card.tsx',
    'renderer/src/features/whatsnew/Page.tsx',
    'renderer/src/features/whatsnew/index.tsx',
    'renderer/src/features/whatsnew/log.ts',
    'renderer/src/features/whatsnew/pageOpen.ts',
    'renderer/src/features/whatsnew/store.ts',
    'renderer/src/features/whatsnew/web.ts',
    'main/features/whatsnew.ts'
  ]
  const read = (f: string): string => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
  const strings = (src: string): string[] => [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '')

  test('no hex colors, no Cursor, no raw HTML, no hand-typed keycaps, no em dash', () => {
    for (const f of FILES) {
      const src = read(f)
      assert.doesNotMatch(src, /(?<![\w&])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/, `${f}: a hex color`)
      assert.doesNotMatch(src, /\bCursor\b/, f)
      assert.doesNotMatch(src, /dangerouslySetInnerHTML/, f)
      assert.doesNotMatch(src, /[\u2318\u2325\u2303\u21e7]|\b(?:Cmd|Ctrl|Option)\+/, `${f}: a hand-typed keycap`)
      assert.doesNotMatch(src, /\u2014/, `${f}: an em dash`)
    }
  })

  test('the product is lowercase in every string', () => {
    for (const f of FILES) for (const s of strings(read(f))) assert.doesNotMatch(s, /\bMiyagi\b(?!-(?:Mac|Windows))/, `${f}: ${s}`)
  })

  test('no hue: the card and the page use no status or pastel color, one primary on the card', () => {
    for (const f of ['renderer/src/features/whatsnew/Card.tsx', 'renderer/src/features/whatsnew/Page.tsx']) {
      assert.doesNotMatch(read(f), /\b(?:green|amber|pastel|tone|kindTone|actionTone|status\.)\b/, f)
    }
    assert.equal(read('renderer/src/features/whatsnew/Card.tsx').match(/<PrimaryButton\b/g)?.length, 1)
    assert.equal(read('renderer/src/features/whatsnew/Page.tsx').includes('PrimaryButton'), false, 'Settings has no primary')
  })
})

// ---- the renderer: Esc, See all and the page broadcast ----------------------------------------------------------------

/**
 * The renderer stores in node with a fake window.tut (as test/calmStore.test.ts does), loaded only here so the main
 * tests above never see a window. invoke records each channel; onFeature keeps each handler by channel.
 */
describe('the renderer: Got it, Esc, See all, the page broadcast', () => {
  const g = globalThis as unknown as Record<string, unknown>
  const calls: string[] = []
  const feature = new Map<string, ((p?: unknown) => void)[]>()
  let log: WnLog = { entries: [] }
  const reset = (): void => {
    log = { lastSeen: '0.1.4', entries: [entry('0.1.6', N2)] }
    calls.length = 0
  }
  const answer = (c: string): unknown => {
    if (c === 'whatsnew:get') return viewOf(log, '0.1.6')
    if (c === 'whatsnew:seen') return viewOf((log = markSeen(log, '0.1.6') ?? log), '0.1.6')
    if (c === 'whatsnew:page') return true
    return undefined
  }
  const noop = (): (() => void) => () => undefined
  const tut = {
    platform: { os: 'darwin', keys: {}, pillTop: 0 },
    onEvent: noop,
    onStatus: noop,
    on: noop,
    onFeature: (c: string, fn: (p?: unknown) => void) => {
      feature.set(c, [...(feature.get(c) ?? []), fn])
      return () => undefined
    },
    emit: () => undefined,
    ready: () => undefined,
    send: () => undefined,
    invoke: (c: string) => {
      calls.push(c)
      return Promise.resolve(answer(c))
    }
  }
  const loc = { hash: '#/settings', search: '' }
  const broadcast = (c: string, p: unknown = {}): void => {
    const fns = feature.get(c)
    assert.ok(fns?.length, `nothing listens to ${c}`)
    for (const fn of fns) fn(p)
  }

  type Store = typeof import('../src/renderer/src/features/whatsnew/store')
  let wn: Store
  let bus: typeof import('../src/renderer/src/core/bus')
  let page: typeof import('../src/renderer/src/features/whatsnew/pageOpen')
  let settings: typeof import('../src/renderer/src/features/settings/store')
  let licenses: typeof import('../src/renderer/src/features/settings/licenses')

  before(async () => {
    reset()
    g.window = { tut, addEventListener: () => undefined, removeEventListener: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }
    g.location = loc
    bus = require('../src/renderer/src/core/bus') as typeof bus
    wn = require('../src/renderer/src/features/whatsnew/store') as Store
    page = require('../src/renderer/src/features/whatsnew/pageOpen') as typeof page
    settings = require('../src/renderer/src/features/settings/store') as typeof settings
    licenses = require('../src/renderer/src/features/settings/licenses') as typeof licenses
    await until(() => !!wn.useWhatsNew.getState().view, 1000)
    assert.ok(wn.useWhatsNew.getState().view?.card, 'whatsnew:get at load: the card is wanted')
  })

  beforeEach(() => {
    reset()
    wn.useWhatsNew.setState({ view: viewOf(log, '0.1.6'), visible: false, busy: undefined })
    page.useWhatsNewPage.setState({ open: false })
    loc.hash = '#/settings'
  })

  test('Esc with the card shut: not claimed, nothing asked', () => {
    wn.setVisible(false)
    assert.equal(bus.emitUi('dismiss'), false)
    assert.deepEqual(calls, [])
  })

  test('Esc with the card up: claimed, and it is marked seen (Got it)', async () => {
    wn.setVisible(true)
    assert.equal(bus.emitUi('dismiss'), true)
    assert.deepEqual(calls, ['whatsnew:seen'])
    await until(() => !wn.useWhatsNew.getState().busy, 1000)
    assert.equal(wn.wantsCard(wn.useWhatsNew.getState()), false, 'the answer has no card')
  })

  test('Got it: whatsnew:seen once, a second press while busy asks nothing more', async () => {
    const a = wn.gotIt()
    const b = wn.gotIt()
    await Promise.all([a, b])
    assert.deepEqual(calls, ['whatsnew:seen'])
    assert.equal(wn.useWhatsNew.getState().view?.card, undefined)
  })

  test('See all: seen, then the page broadcast, then Settings; busy clears', async () => {
    const p = wn.seeAll()
    assert.equal(wn.useWhatsNew.getState().busy, 'all')
    await p
    assert.deepEqual(calls, ['whatsnew:seen', 'whatsnew:page', 'settings:open'])
    assert.equal(wn.useWhatsNew.getState().busy, undefined)
    assert.equal(wn.useWhatsNew.getState().view?.card, undefined)
  })

  test('the page broadcast in the #/settings window: the page opens, the sheet goes to About, licenses close', () => {
    settings.useSettings.setState({ section: 'general' })
    licenses.openLicenses()
    const jump = page.useWhatsNewPage.getState().jump
    broadcast('whatsnew:page')
    assert.equal(page.useWhatsNewPage.getState().open, true)
    assert.equal(page.useWhatsNewPage.getState().jump, jump + 1)
    assert.equal(settings.useSettings.getState().section, 'about')
    assert.equal(licenses.useLicenses.getState().open, false)
  })

  test('the same broadcast in any other window (#/overlay): nothing opens, the section stays', () => {
    loc.hash = '#/overlay'
    settings.useSettings.setState({ section: 'general' })
    licenses.openLicenses()
    const jump = page.useWhatsNewPage.getState().jump
    broadcast('whatsnew:page')
    assert.equal(page.useWhatsNewPage.getState().open, false)
    assert.equal(page.useWhatsNewPage.getState().jump, jump)
    assert.equal(settings.useSettings.getState().section, 'general')
    assert.equal(licenses.useLicenses.getState().open, true)
  })
})

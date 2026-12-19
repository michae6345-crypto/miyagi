/** main/singleCopy.ts: one miyagi at a time, and switching to a newer copy that was opened while an older one runs. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { claimSingleCopy, handoff, readCopyInfo, switchCopy } from '../src/main/singleCopy'

const OLD = { version: '0.1.3367', exe: '/Applications/miyagi.app/Contents/MacOS/miyagi' }
const NEW_DMG = { version: '0.1.3400', exe: '/Volumes/miyagi/miyagi.app/Contents/MacOS/miyagi' }
const yes = (): boolean => true

function fakeApp(held: boolean) {
  const calls: { data?: Record<string, unknown> }[] = []
  let exited: number | undefined
  return {
    app: {
      requestSingleInstanceLock: (data?: Record<string, unknown>) => (calls.push({ data }), !held),
      exit: (c?: number) => void (exited = c ?? 0),
      getVersion: () => '0.1.3400'
    },
    calls,
    exited: () => exited
  }
}

describe('claimSingleCopy', () => {
  test('the first copy holds the lock and carries on', () => {
    const f = fakeApp(false)
    assert.equal(claimSingleCopy(f.app, 'darwin', NEW_DMG.exe), true)
    assert.equal(f.exited(), undefined)
    assert.deepEqual(f.calls[0].data, NEW_DMG)
  })
  test('a second copy exits at once and tells the first its version and path', () => {
    const f = fakeApp(true)
    assert.equal(claimSingleCopy(f.app, 'darwin', NEW_DMG.exe), false)
    assert.equal(f.exited(), 0)
    assert.deepEqual(f.calls[0].data, NEW_DMG)
  })
  test('Windows is left to features/windows.ts', () => {
    const f = fakeApp(true)
    assert.equal(claimSingleCopy(f.app, 'win32', 'C:\\miyagi.exe'), true)
    assert.equal(f.calls.length, 0)
  })
})

describe('handoff', () => {
  test('a newer copy elsewhere on disk: switch', () => {
    assert.deepEqual(handoff(OLD, NEW_DMG, yes), { kind: 'switch', other: NEW_DMG })
  })
  test('the same copy again, an older or equal one: raise', () => {
    assert.equal(handoff(OLD, OLD, yes).kind, 'raise')
    assert.equal(handoff(OLD, { ...NEW_DMG, version: '0.1.3367' }, yes).kind, 'raise')
    assert.equal(handoff(OLD, { ...NEW_DMG, version: '0.1.100' }, yes).kind, 'raise')
    assert.equal(handoff(NEW_DMG, { ...OLD, version: '0.1.3400' }, yes).kind, 'raise')
  })
  test('no info (an older copy that sends none), junk, or a path that is gone: raise', () => {
    for (const raw of [undefined, null, {}, 'x', { version: '0.2.0' }, { exe: NEW_DMG.exe }]) assert.equal(handoff(OLD, raw, yes).kind, 'raise')
    assert.equal(handoff(OLD, NEW_DMG, () => false).kind, 'raise')
  })
})

describe('readCopyInfo', () => {
  test('only a packaged Mac app binary path and a plain version', () => {
    assert.deepEqual(readCopyInfo(NEW_DMG), NEW_DMG)
    assert.deepEqual(readCopyInfo({ version: '1.2.3', exe: '/Users/a b/Downloads/miyagi 2.app/Contents/MacOS/miyagi' })?.version, '1.2.3')
    for (const exe of [
      'miyagi.app/Contents/MacOS/miyagi',
      '/bin/sh',
      '/Applications/miyagi.app/Contents/MacOS/../../../../bin/sh',
      '/Applications/miyagi.app/Contents/Resources/run.sh',
      '/Applications/miyagi.app/Contents/MacOS/miyagi\0x',
      'x'.repeat(2000) + '.app/Contents/MacOS/miyagi'
    ])
      assert.equal(readCopyInfo({ version: '9.9.9', exe }), undefined, exe)
    for (const version of ['9.9', 'v9.9.9', '9.9.9-beta.1', '9.9.9; rm -rf', 9]) assert.equal(readCopyInfo({ version, exe: NEW_DMG.exe }), undefined, String(version))
  })
})

describe('wiring', () => {
  const index = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')
  test('index.ts claims the lock at the top of whenReady, before the move prompt and the engine', () => {
    const ready = index.indexOf('app.whenReady()')
    const claim = index.indexOf('claimSingleCopy(app', ready)
    assert.ok(ready > 0 && claim > ready)
    assert.ok(claim < index.indexOf('offerMoveToApplications()', ready), 'before the move prompt')
    assert.ok(claim < index.indexOf('setupLocalEngine(', ready), 'before the engine')
  })
  test('the prompt copy is lowercase-brand and short', () => {
    const w = switchCopy('0.1.1', '0.1.2')
    assert.match(w.detail, /miyagi 0\.1\.2/)
    assert.doesNotMatch(JSON.stringify(w), /Miyagi/)
    assert.ok(w.detail.split(/\s+/).length <= 14)
  })
})

/**
 * Lane C (michael/app-ready-main): the update card reads the "mac" release the way ship-mac.sh --publish leaves it.
 * The notes come from the real scripts/release-notes.sh (bash, prints only); the release object is what the GitHub
 * Releases API answers after `gh release upload mac Miyagi-Mac.dmg` and `gh release edit mac --title "miyagi <v>"`.
 * Nothing is built, uploaded or fetched. Run from app/:
 *   node --import tsx --import ./test/setup.mjs --test --test-force-exit test/shipRelease.test.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { cleanNotes, isNewer, readRelease } from '../src/renderer/src/features/updates/manifest'

const APP = join(__dirname, '..')
const VERSION = (JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { version: string }).version
const BUILD = '1d453ca0'
const DIGEST = 'a'.repeat(64)

const notes = (version = VERSION, build = BUILD): string => execFileSync('bash', [join(APP, 'scripts', 'release-notes.sh'), version, build], { encoding: 'utf8' })

/** The Releases API's answer for tag "mac" after a ship-mac.sh --publish. */
function shipped(body: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: 'mac',
    name: `miyagi ${VERSION}`,
    draft: false,
    prerelease: false,
    body,
    assets: [
      {
        name: 'Miyagi-Mac.dmg',
        state: 'uploaded',
        size: 182_000_000,
        digest: `sha256:${DIGEST}`,
        browser_download_url: 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg'
      },
      {
        name: 'Miyagi-Mac.zip',
        state: 'uploaded',
        browser_download_url: 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.zip'
      }
    ],
    ...over
  }
}

describe('readRelease on ship-mac.sh output', () => {
  test('this build is 0.1.1', () => {
    assert.equal(VERSION, '0.1.1')
  })

  test('the notes say how to install, with the version and build', () => {
    const body = notes()
    assert.match(body, /^2\. Open it and drag miyagi to Applications\.$/m)
    assert.match(body, /Screen Recording and Accessibility/)
    assert.match(body, /support@miyagi\.study/)
    assert.match(body, new RegExp(`^Version: ${VERSION.replace(/\./g, '\\.')}$`, 'm'))
    assert.match(body, new RegExp(`^Build ${BUILD}$`, 'm'))
    assert.ok(!/unzip|right-click|needs internet|Open Anyway|own key/i.test(body), 'none of the old release text')
    assert.ok(!/github\.com\/michae|raw\.githubusercontent/i.test(body), 'no links into the soon-private repo')
    assert.ok(!body.includes(String.fromCharCode(0x2014)), 'no em dash')
    assert.ok(!/M(?=iyagi)/.test(body), 'lowercase miyagi')
  })

  test('the script refuses junk arguments', () => {
    assert.throws(() => notes('0.1.1; rm', BUILD))
    assert.throws(() => notes(VERSION, 'not-a-sha'))
  })

  test('version from the title, the dmg and its digest, notes without version or build lines', () => {
    const r = readRelease(shipped(notes()), 'mac', 'arm64')
    assert.ok(r, 'a release')
    assert.equal(r.version, VERSION)
    assert.equal(r.url, 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg')
    assert.equal(r.file, 'Miyagi-Mac.dmg')
    assert.equal(r.sha256, DIGEST)
    assert.equal(r.size, 182_000_000)
    // The card's "What's new" is exactly the six lines under the heading, nothing from Install.
    assert.deepEqual(r.notes, [
      'Notarized by Apple, so it opens like any other Mac app.',
      "Updates download on their own. Restart when you're ready.",
      'Click a lesson and one card tells you everything about it.',
      'Setup turns each permission green as soon as you allow it.',
      'Check my work reads the code you have, and Continue picks up where you left off.',
      'A Keychain password prompt no longer stops miyagi from opening.'
    ])
    assert.equal(isNewer(r, '0.1.0'), true, '0.1.0 is offered the update')
    assert.equal(isNewer(r, VERSION), false)
  })

  test('the Version line alone is enough when the title was not edited', () => {
    const r = readRelease(shipped(notes(), { name: 'mac' }), 'mac', 'arm64')
    assert.equal(r?.version, VERSION)
  })

  test('cleanNotes drops a Build line but keeps a sentence that starts with Build', () => {
    assert.deepEqual(cleanNotes('Build 1d453ca0\nBuild lessons faster.'), ['Build lessons faster.'])
  })

  test('ship-mac.sh --publish titles the release and writes these notes', () => {
    const sh = readFileSync(join(APP, 'scripts', 'ship-mac.sh'), 'utf8')
    assert.ok(sh.includes('gh release edit "$TAG" --title "miyagi $VERSION" --notes-file "$NOTES" --repo "$REPO"'))
    assert.ok(sh.includes('bash scripts/release-notes.sh "$VERSION" "$BUILD" > "$NOTES"'))
  })
})

/**
 * Release channels (docs/WORKFLOW.md): --channel stable (default) publishes to "mac", the release the update check reads;
 * --channel beta to "mac-beta". Only the option block is run (from `ARCH=` up to `REPO=`), never the build.
 */
describe('ship-mac.sh --channel', () => {
  const sh = readFileSync(join(APP, 'scripts', 'ship-mac.sh'), 'utf8')
  const code = sh
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n')
  const options = code.slice(code.indexOf('ARCH="--arm64"'), code.indexOf('REPO="${MIYAGI_RELEASE_REPO'))
  const parse = (...args: string[]): { out: string; ok: boolean } => {
    try {
      const out = execFileSync('bash', ['-c', `set -euo pipefail\n${options}\necho "$CHANNEL $TAG $PUBLISH $ZIP $ARCH"`, 'ship-mac.sh', ...args], { encoding: 'utf8' })
      return { out: out.trim(), ok: true }
    } catch (e) {
      return { out: String((e as { stdout?: string }).stdout ?? '').trim(), ok: false }
    }
  }

  test('the option block is where the test expects it', () => {
    assert.ok(options.includes('while [ $# -gt 0 ]; do') && options.includes('TAG=mac-beta'), options)
  })

  test('stable is the default and publishes to "mac"', () => {
    assert.deepEqual(parse(), { out: 'stable mac 0 0 --arm64', ok: true })
    assert.deepEqual(parse('--publish', '--zip'), { out: 'stable mac 1 1 --arm64', ok: true })
    assert.deepEqual(parse('--channel', 'stable', '--publish'), { out: 'stable mac 1 0 --arm64', ok: true })
  })

  test('beta publishes to "mac-beta", in either spelling and any order', () => {
    assert.deepEqual(parse('--publish', '--channel', 'beta'), { out: 'beta mac-beta 1 0 --arm64', ok: true })
    assert.deepEqual(parse('--channel=beta', '--universal', '--publish'), { out: 'beta mac-beta 1 0 --universal', ok: true })
  })

  test('a missing or unknown channel stops before anything is built', () => {
    for (const args of [['--channel'], ['--channel', 'nightly'], ['--channel='], ['--publish', '--channel', '--zip']]) {
      const r = parse(...args)
      assert.equal(r.ok, false, args.join(' '))
      assert.match(r.out, /\[ship\] --channel/, args.join(' '))
    }
  })

  test('every gh release call goes to $TAG, and the script never creates a release', () => {
    const calls = code.split('\n').filter((l) => /\bgh release\b/.test(l))
    assert.ok(calls.length >= 4, calls.join('\n'))
    for (const l of calls) assert.match(l, /gh release (view|upload|edit) "\$TAG"/, l)
    assert.ok(!/gh release (create|delete)/.test(code))
  })

  test('--publish checks the release exists before the build starts', () => {
    const check = code.indexOf('gh release view "$TAG"')
    assert.ok(check > 0 && check < code.indexOf('npx electron-vite build'))
  })
})

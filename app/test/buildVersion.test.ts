/**
 * build-version lane: scripts/build-version.sh prints <major>.<minor>.<N> (N = every commit in HEAD's history, or
 * MIYAGI_BUILD_NUMBER), and scripts/ship-mac.sh stamps it into the app and the release title.
 *
 * Every git command here runs in a temp repo under os.tmpdir(), with git cut off from this machine: HOME is the temp
 * dir, no system or global config, no GIT_* variables from the caller (a git hook's GIT_DIR would point at this repo),
 * a ceiling above the temp dir, and no signing. Never against this checkout. Nothing is built, published, installed or
 * fetched; ship-mac.sh is only read as text and checked with bash -n. Run from app/:
 *   node --import tsx --import ./test/setup.mjs --test --test-force-exit test/buildVersion.test.ts
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { compareSemver, findVersion, isNewer, readRelease } from '../src/renderer/src/features/updates/manifest'

const APP = join(__dirname, '..')
const SCRIPT = join(APP, 'scripts', 'build-version.sh')
const SHIP = join(APP, 'scripts', 'ship-mac.sh')

const roots: string[] = []
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

type Box = { root: string; env: NodeJS.ProcessEnv }

/** A clean env: PATH (with this node first) and nothing else from the caller, so no GIT_*, keys or MIYAGI_*. */
function cleanEnv(root: string): NodeJS.ProcessEnv {
  return {
    PATH: [dirname(process.execPath), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    HOME: root,
    LANG: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CEILING_DIRECTORIES: dirname(root),
    GIT_TERMINAL_PROMPT: '0'
  }
}

/** <tmp>/app/scripts/build-version.sh and <tmp>/app/package.json; no git yet. */
function box(version = '0.1.1'): Box {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'miyagi-version-')))
  roots.push(root)
  mkdirSync(join(root, 'app', 'scripts'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'app', 'scripts', 'build-version.sh'))
  setVersion(root, version)
  return { root, env: cleanEnv(root) }
}

function setVersion(root: string, version: unknown): void {
  writeFileSync(join(root, 'app', 'package.json'), `${JSON.stringify({ name: 'miyagi-overlay', version }, null, 2)}\n`)
}

const GIT_ISOLATION = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=/dev/null']

function git(b: Box, cwd: string, ...args: string[]): string {
  assert.ok(cwd.startsWith(b.root), `git runs only inside the temp dir: ${cwd}`)
  return execFileSync('git', [...GIT_ISOLATION, ...args], { cwd, env: b.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** A repo at <tmp> with the app files in the first commit, then `more` empty commits. */
function repo(b: Box, more = 0): void {
  git(b, b.root, 'init', '-q')
  git(b, b.root, 'add', '-A')
  git(b, b.root, 'commit', '-q', '-m', 'init')
  commits(b, b.root, more, 'c')
}

function commits(b: Box, cwd: string, n: number, label: string): void {
  for (let i = 1; i <= n; i++) git(b, cwd, 'commit', '-q', '--allow-empty', '-m', `${label}${i}`)
}

const count = (b: Box, cwd: string, ...flags: string[]): number => Number(git(b, cwd, 'rev-list', '--count', ...flags, 'HEAD').trim())

type Run = { status: number | null; stdout: string; stderr: string }

/** Runs <dir>/app/scripts/build-version.sh from <tmp> itself (the script must cd to its app folder). */
function run(b: Box, extra: Record<string, string> = {}, dir = b.root): Run {
  const r = spawnSync('bash', [join(dir, 'app', 'scripts', 'build-version.sh')], { cwd: b.root, env: { ...b.env, ...extra }, encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

function ok(r: Run, version: string): void {
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, `${version}\n`, 'stdout is the version and nothing else')
  assert.equal(r.stderr, '', 'nothing on stderr when it works')
}

function fails(r: Run, why: RegExp): void {
  assert.notEqual(r.status, 0, `should fail, printed ${JSON.stringify(r.stdout)}`)
  assert.equal(r.stdout, '', 'no version on stdout when it fails')
  assert.match(r.stderr, why)
}

describe('build-version.sh: <major>.<minor>.<commit count>', () => {
  test('linear history: N is the commit count, major.minor from package.json', () => {
    const b = box('0.1.1')
    repo(b, 2)
    assert.equal(count(b, b.root), 3)
    ok(run(b), '0.1.3')
    setVersion(b.root, '2.7.0')
    ok(run(b), '2.7.3')
  })

  test('a merge counts every commit it brings in, not only the first-parent chain', () => {
    const b = box('0.1.1')
    repo(b, 2)
    git(b, b.root, 'checkout', '-q', '-b', 'side')
    commits(b, b.root, 3, 's')
    git(b, b.root, 'checkout', '-q', 'main')
    commits(b, b.root, 1, 'm')
    git(b, b.root, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    assert.equal(count(b, b.root), 8, 'all commits: init, c1, c2, s1-s3, m1, the merge')
    assert.equal(count(b, b.root, '--first-parent'), 5, 'first parent: init, c1, c2, m1, the merge')
    ok(run(b), '0.1.8')
  })

  test('every merge into main makes a newer version', () => {
    const b = box('0.1.1')
    repo(b, 1)
    let last = run(b).stdout.trim()
    for (let i = 1; i <= 3; i++) {
      git(b, b.root, 'checkout', '-q', '-b', `lane${i}`)
      commits(b, b.root, 4, `l${i}-`)
      git(b, b.root, 'checkout', '-q', 'main')
      git(b, b.root, 'merge', '-q', '--no-ff', '-m', `merge lane${i}`, `lane${i}`)
      const now = run(b).stdout.trim()
      assert.ok(compareSemver(now, last) > 0, `${now} is newer than ${last}`)
      last = now
    }
    assert.equal(last, '0.1.17', '2 commits, then 3 lanes of 4 commits and a merge')
  })

  // 0d3d1f9e on main (Nov 25): a local "Merge PR #288" (first-parent count 419) was pushed after a retry merged
  // origin/main into it ("Merge remote-tracking branch 'origin/main' into HEAD"). origin/main was 6051ca9c, count 422;
  // the pushed merge's first parent is the local side, count 420. The push is a fast-forward, so the ruleset lets it in.
  test('a pushed "merge origin/main into HEAD" retry still makes a newer version (the 0d3d1f9e case)', () => {
    const b = box('0.1.1')
    repo(b, 1)
    const local = join(b.root, 'local')
    git(b, b.root, 'clone', '-q', `file://${b.root}`, local)
    // origin/main moves on while the local merge is made on the old main.
    commits(b, b.root, 3, 'o')
    const remote = run(b).stdout.trim()
    assert.equal(remote, '0.1.5')
    git(b, local, 'checkout', '-q', '-b', 'lane')
    commits(b, local, 2, 'l')
    git(b, local, 'checkout', '-q', 'main')
    git(b, local, 'merge', '-q', '--no-ff', '-m', 'Merge PR: lane', 'lane')
    // A push now is not a fast-forward and is refused, so the retry merges origin/main into HEAD, local side first.
    git(b, local, 'fetch', '-q', 'origin')
    assert.throws(() => git(b, local, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD'), 'not a fast-forward yet')
    git(b, local, 'merge', '-q', '-m', "Merge remote-tracking branch 'origin/main' into HEAD", 'origin/main')
    assert.equal(git(b, local, 'rev-parse', 'HEAD^2').trim(), git(b, local, 'rev-parse', 'origin/main').trim(), 'origin/main is the second parent')
    git(b, local, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD') // throws if the push would not fast-forward
    assert.ok(count(b, local, '--first-parent') < count(b, b.root, '--first-parent'), 'the first-parent count drops (4 after 5)')
    // The push lands on main as a fast-forward.
    git(b, b.root, 'fetch', '-q', local, 'main')
    git(b, b.root, 'merge', '-q', '--ff-only', 'FETCH_HEAD')
    const pushed = run(b).stdout.trim()
    assert.equal(run(b, {}, local).stdout.trim(), pushed, 'the clone and main say the same')
    assert.ok(compareSemver(pushed, remote) > 0, `${pushed} is newer than ${remote}, the version at the old remote tip`)
    assert.equal(pushed, '0.1.9', 'init, c1, o1-o3, l1, l2, and the two merges')
  })

  test('a branch build is ahead of main until main merges that commit, then main is above it', () => {
    const b = box('0.1.1')
    repo(b, 2)
    git(b, b.root, 'checkout', '-q', '-b', 'lane')
    commits(b, b.root, 5, 'l')
    const lane = run(b).stdout.trim()
    git(b, b.root, 'checkout', '-q', 'main')
    commits(b, b.root, 1, 'm')
    const before = run(b).stdout.trim()
    assert.ok(compareSemver(lane, before) > 0, `the lane build ${lane} is ahead of main's ${before}`)
    git(b, b.root, 'merge', '-q', '--no-ff', '-m', 'merge lane', 'lane')
    const merged = run(b).stdout.trim()
    assert.ok(compareSemver(merged, lane) > 0, `main ${merged} is above the lane build ${lane} once it merges it`)
  })

  test('stdout is only the version, even from a detached HEAD', () => {
    const b = box('0.1.1')
    repo(b, 3)
    git(b, b.root, 'checkout', '-q', '--detach', 'HEAD~1')
    ok(run(b), '0.1.3')
  })

  test('MIYAGI_BUILD_NUMBER replaces N, with or without git', () => {
    const b = box('0.1.1')
    ok(run(b, { MIYAGI_BUILD_NUMBER: '469' }), '0.1.469')
    repo(b, 2)
    ok(run(b, { MIYAGI_BUILD_NUMBER: '469' }), '0.1.469')
    ok(run(b, { MIYAGI_BUILD_NUMBER: '999999' }), '0.1.999999')
    ok(run(b, { MIYAGI_BUILD_NUMBER: '2' }), '0.1.2')
  })

  test('a bad MIYAGI_BUILD_NUMBER fails (empty, letters, 0, leading 0, 7 digits, signs, spaces)', () => {
    const b = box('0.1.1')
    repo(b, 5)
    for (const n of ['', 'abc', '12a', '0', '00', '012', '1234567', '-1', '+5', '1.2', ' 12', '12 ', '1e3', '0x10']) {
      fails(run(b, { MIYAGI_BUILD_NUMBER: n }), /MIYAGI_BUILD_NUMBER/)
    }
  })

  test('a shallow clone fails without the override, works with it', () => {
    const b = box('0.1.1')
    repo(b, 4)
    const clone = join(b.root, 'shallow')
    git(b, b.root, 'clone', '-q', '--depth', '1', `file://${b.root}`, clone)
    assert.equal(git(b, clone, 'rev-parse', '--is-shallow-repository').trim(), 'true')
    assert.equal(count(b, clone), 1, 'a shallow count is 1')
    fails(run(b, {}, clone), /shallow/)
    ok(run(b, { MIYAGI_BUILD_NUMBER: '470' }, clone), '0.1.470')
    // The full clone counts what the original does.
    const full = join(b.root, 'full')
    git(b, b.root, 'clone', '-q', `file://${b.root}`, full)
    ok(run(b, {}, full), '0.1.5')
  })

  test('no git checkout fails without the override', () => {
    const b = box('0.1.1')
    fails(run(b), /git checkout/)
  })

  test('N must be above package.json patch, so 0.1.N beats the 0.1.1 testers have', () => {
    const b = box('0.1.3')
    repo(b, 2)
    fails(run(b), /isn't above/)
    setVersion(b.root, '0.1.5')
    fails(run(b), /isn't above/)
    fails(run(b, { MIYAGI_BUILD_NUMBER: '5' }), /isn't above/)
    setVersion(b.root, '0.1.2')
    ok(run(b), '0.1.3')
    setVersion(b.root, '0.2.0')
    ok(run(b), '0.2.3')
  })

  test('package.json must carry a plain x.y.z', () => {
    const b = box('0.1.1')
    repo(b, 2)
    for (const v of ['0.1', '0.1.1-beta.1', 'v0.1.1', '01.1.1', 'x', '', 7, null]) {
      setVersion(b.root, v)
      fails(run(b), /package\.json/)
    }
    rmSync(join(b.root, 'app', 'package.json'))
    fails(run(b), /package\.json/)
  })

  test('the version always fits the update parser (SEMVER_RE in manifest.ts)', () => {
    const b = box('0.1.1')
    for (const n of ['2', '469', '3105', '999999']) {
      const v = run(b, { MIYAGI_BUILD_NUMBER: n }).stdout.trim()
      assert.equal(findVersion(v), v, `${v} round-trips`)
    }
  })
})

describe('the update check on a stamped release', () => {
  const DMG = 'https://github.com/adrian-erlikhman/miyagi/releases/download/mac/Miyagi-Mac.dmg'
  const release = (title: string): Record<string, unknown> => ({
    tag_name: 'mac',
    name: title,
    draft: false,
    prerelease: false,
    body: 'Open the DMG and drag miyagi to Applications.',
    assets: [{ name: 'Miyagi-Mac.dmg', state: 'uploaded', size: 182_000_000, browser_download_url: DMG }]
  })

  test('"miyagi 0.1.3105" is newer than 0.1.1 and not newer than itself or a later build', () => {
    const r = readRelease(release('miyagi 0.1.3105'), 'mac', 'arm64')
    assert.ok(r, 'a release')
    assert.equal(r.version, '0.1.3105')
    assert.equal(isNewer(r, '0.1.1'), true, 'testers on 0.1.1 are offered it')
    assert.equal(isNewer(r, '0.1.3104'), true)
    assert.equal(isNewer(r, '0.1.999'), true, '4 digits sort above 3 as numbers, not text')
    assert.equal(isNewer(r, '0.1.3105'), false, 'the build that published it is not')
    assert.equal(isNewer(r, '0.1.3106'), false)
  })

  test('a 0.2 bump sorts above every 0.1.N', () => {
    const r = readRelease(release('miyagi 0.2.3110'), 'mac', 'arm64')
    assert.ok(r)
    assert.equal(isNewer(r, '0.1.999999'), true)
  })

  test('the script output, used as the title, is offered to 0.1.1', () => {
    const b = box('0.1.1')
    const v = run(b, { MIYAGI_BUILD_NUMBER: '469' }).stdout.trim()
    const r = readRelease(release(`miyagi ${v}`), 'mac', 'arm64')
    assert.equal(r?.version, v)
    assert.equal(r && isNewer(r, '0.1.1'), true)
  })
})

describe('ship-mac.sh stamps the version (read as text, never run)', () => {
  const sh = readFileSync(SHIP, 'utf8')
  const code = sh
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n')
  const at = (needle: string): number => {
    const i = code.indexOf(needle)
    assert.ok(i >= 0, `ship-mac.sh has ${needle}`)
    return i
  }

  test('bash -n passes', () => {
    execFileSync('bash', ['-n', SHIP])
    execFileSync('bash', ['-n', SCRIPT])
  })

  test('VERSION comes from build-version.sh once, before the build starts, and is printed', () => {
    const set = at('VERSION="$(bash scripts/build-version.sh)" || {')
    assert.equal(code.match(/^\s*VERSION=/gm)?.length, 1, 'VERSION is set in one place')
    assert.ok(!/require\(['"]\.\/package\.json['"]\)\.version/.test(code), 'not package.json version')
    assert.match(code, /echo "\[ship\] version \$VERSION"/)
    for (const step of ['node scripts/bundle-engine.mjs', 'npx electron-vite build', 'npx electron-builder', 'security find-identity']) {
      assert.ok(set < at(step), `version before ${step}`)
    }
  })

  test('both electron-builder calls carry -c.extraMetadata.version="$VERSION"', () => {
    const calls = code.split('\n').filter((l) => /\bnpx electron-builder\b/.test(l))
    assert.equal(calls.length, 2, calls.join('\n'))
    assert.ok(calls.some((l) => l.includes('--dir')) && calls.some((l) => l.includes('--prepackaged')))
    for (const l of calls) assert.ok(l.includes('-c.extraMetadata.version="$VERSION"'), l)
  })

  test('the built app is checked: Info.plist and app.asar must say $VERSION, else exit 1', () => {
    const plist = at(`PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist"`)
    assert.match(code, /\[ "\$SHOWN" = "\$VERSION" \] \|\| \{ echo "[^"]*"; exit 1; \}/)
    assert.match(code, /require\.resolve\("@electron\/asar"\)/)
    assert.match(code, /\[ "\$PACKED" = "\$VERSION" \] \|\| \{ echo "[^"]*"; exit 1; \}/)
    assert.ok(at('npx electron-builder --mac --dir') < plist, 'after the .app is built')
    assert.ok(plist < at('npx electron-builder --mac dmg'), 'before the dmg')
  })

  test('the comment cites the electron-builder source that carries the version', () => {
    for (const ref of ['packager.js:284', 'macPackager.js:426', 'fileTransformer.js modifyMainPackageJson']) assert.ok(sh.includes(ref), ref)
  })

  test('--publish titles the release with $VERSION and passes it to the notes', () => {
    const publish = code.slice(at('if [ "$PUBLISH" = 1 ]; then\n  BUILD='))
    assert.ok(publish.includes('bash scripts/release-notes.sh "$VERSION" "$BUILD" > "$NOTES"'))
    assert.ok(publish.includes('gh release edit "$TAG" --title "miyagi $VERSION" --notes-file "$NOTES" --repo "$REPO"'))
  })
})

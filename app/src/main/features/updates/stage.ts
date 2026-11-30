/**
 * Auto-install helper: from a downloaded dmg to a verified app in <userData>/updates/<version>/miyagi.app.
 *
 *   dmg-notarized   spctl --assess --type open --context context:primary-signature -v: Notarized Developer ID
 *   dmg-signature   codesign --verify --strict -R=TEAM_DR
 *   mount           hdiutil attach -nobrowse -readonly -noautoopen -mountpoint <tmp>  (hidden: no Finder window)
 *   copy            ditto <mnt>/miyagi.app <dest>/miyagi.app, then hdiutil detach -force, always
 *   app-signature   codesign --verify --deep --strict -R=APP_DR
 *   app-notarized   spctl --assess --type execute -v: Notarized Developer ID (may ask Apple online: we are online)
 *   app-version     plutil -convert json: CFBundleIdentifier is ours, CFBundleShortVersionString is the release's and
 *                   newer than this app
 *   app-engine      Contents/Resources/engine exists
 *
 * The first step that fails is returned by name; the caller deletes the version folder and logs one line. Every
 * child process goes through the injected `exec` (argument arrays, timeouts). The dmg is removed once the app is out.
 */
import { existsSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { APP_DR, APP_NAME, notarized, readInfo, signedOk, stagedInfoOk, TEAM_DR, TIMEOUTS } from '../../../renderer/src/features/updates/install'
import { TOOLS, type Exec } from './exec'

export type StageStep = 'dmg-notarized' | 'dmg-signature' | 'mount' | 'copy' | 'app-signature' | 'app-notarized' | 'app-version' | 'app-engine'
export type StageResult = { ok: true; app: string } | { ok: false; step: StageStep }

/** codesign -R=APP_DR on a bundle (deep for a staged one; plain for the running one, which is big and already ours). */
export async function signedByUs(exec: Exec, bundle: string, deep: boolean): Promise<boolean> {
  const args = ['--verify', ...(deep ? ['--deep'] : []), '--strict', `-R=${APP_DR}`, bundle]
  return signedOk(await exec(TOOLS.codesign, args, { timeout: deep ? TIMEOUTS.codesignDeep : TIMEOUTS.codesign }))
}

/** The checks a staged app must pass, here and again at the next launch. */
export async function checkApp(exec: Exec, app: string, version: string, current: string, notary: boolean): Promise<StageStep | undefined> {
  if (!(await signedByUs(exec, app, true))) return 'app-signature'
  if (notary && !notarized(await exec(TOOLS.spctl, ['--assess', '--type', 'execute', '-v', app], { timeout: TIMEOUTS.spctl }))) return 'app-notarized'
  const info = await exec(TOOLS.plutil, ['-convert', 'json', '-o', '-', join(app, 'Contents', 'Info.plist')], { timeout: TIMEOUTS.plutil })
  if (info.code !== 0 || !stagedInfoOk(readInfo(info.stdout), version, current)) return 'app-version'
  if (!existsSync(join(app, 'Contents', 'Resources', 'engine'))) return 'app-engine'
  return undefined
}

export async function stageApp(o: { exec: Exec; dmg: string; dest: string; tmpdir: string; version: string; current: string }): Promise<StageResult> {
  const { exec, dmg } = o
  if (!notarized(await exec(TOOLS.spctl, ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-v', dmg], { timeout: TIMEOUTS.spctl }))) {
    return { ok: false, step: 'dmg-notarized' }
  }
  if (!signedOk(await exec(TOOLS.codesign, ['--verify', '--strict', `-R=${TEAM_DR}`, dmg], { timeout: TIMEOUTS.codesign }))) return { ok: false, step: 'dmg-signature' }

  const app = join(o.dest, APP_NAME)
  let mnt: string | undefined
  try {
    mnt = mkdtempSync(join(o.tmpdir, 'miyagi-update-'))
  } catch {
    return { ok: false, step: 'mount' }
  }
  let copied = false
  let attached = false
  try {
    const at = await exec(TOOLS.hdiutil, ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, dmg], { timeout: TIMEOUTS.hdiutil })
    attached = at.code === 0
    if (attached) copied = (await exec(TOOLS.ditto, [join(mnt, APP_NAME), app], { timeout: TIMEOUTS.ditto })).code === 0
  } finally {
    // Always: even a failed attach may have left the image half attached.
    await exec(TOOLS.hdiutil, ['detach', '-force', mnt], { timeout: TIMEOUTS.hdiutil })
    try {
      rmdirSync(mnt) // empty once detached; never a recursive delete on a mount point
    } catch {
      /* still mounted, or already gone */
    }
  }
  if (!attached) return { ok: false, step: 'mount' }
  if (!copied || !existsSync(app)) return { ok: false, step: 'copy' }
  rmSync(dmg, { force: true })

  const step = await checkApp(exec, app, o.version, o.current, true)
  return step ? { ok: false, step } : { ok: true, app }
}

/**
 * Auto-install helpers (agents/auto-install.md): the two ways main runs another program. Not a feature file (only
 * features/*.ts are registered), so it can be replaced by fakes in tests.
 *
 *   realExec    execFile with an argument array (never a shell string), a timeout and SAFE_PATH as PATH; it never
 *               throws, a spawn error or a timeout is code -1
 *   realSpawn   the swap helper: detached, no stdio, the environment it is given and nothing else, unref'd
 */
import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { SAFE_PATH, type ExecResult } from '../../../renderer/src/features/updates/install'

export type { ExecResult }
export type Exec = (file: string, args: readonly string[], opts: { timeout: number }) => Promise<ExecResult>
/** A started helper: `onExit` fires once when it ends (while this process still runs). */
export type Helper = { onExit(fn: () => void): void }
export type Spawn = (file: string, args: readonly string[], env: Record<string, string>) => Helper | undefined

export const TOOLS = {
  codesign: '/usr/bin/codesign',
  spctl: '/usr/sbin/spctl',
  hdiutil: '/usr/bin/hdiutil',
  ditto: '/usr/bin/ditto',
  plutil: '/usr/bin/plutil',
  bash: '/bin/bash'
} as const

export const realExec: Exec = (file, args, { timeout }) =>
  new Promise((resolve) => {
    try {
      execFile(
        file,
        [...args],
        { timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8', env: { PATH: SAFE_PATH, HOME: homedir(), LC_ALL: 'C' } },
        (err, stdout, stderr) => {
          const code = !err ? 0 : typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code as number) : -1
          resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
        }
      )
    } catch {
      resolve({ code: -1, stdout: '', stderr: '' })
    }
  })

export const realSpawn: Spawn = (file, args, env) => {
  try {
    const child = spawn(file, [...args], { detached: true, stdio: 'ignore', env })
    child.on('error', (err) => console.warn('[updates] the swap helper did not start:', err.message))
    child.unref()
    return {
      onExit: (fn) => {
        let done = false
        const once = (): void => {
          if (done) return
          done = true
          fn()
        }
        child.once('exit', once)
        child.once('error', once)
      }
    }
  } catch {
    return undefined
  }
}

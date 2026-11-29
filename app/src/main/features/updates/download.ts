/**
 * Auto-install helper: download the official dmg to <dir>/<name>.part, SHA-256 while streaming, then rename it.
 *
 *   capped     a Content-Length or a stream over maxBytes stops at once ('size')
 *   timed      the whole download within timeoutMs, and the caller's signal (quit, auto turned off) aborts it ('aborted')
 *   checked    when the release named a sha256, the file must match it ('hash')
 *   tidy       any failure removes the .part file; the caller removes the version folder
 *
 * `fetch` is injected (tests stream fake bytes). Nothing about the learner is sent: a plain GET, no cookies.
 */
import { createHash } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

export type DownloadStep = 'download' | 'size' | 'hash' | 'aborted'
export type DownloadResult = { ok: true; file: string; bytes: number; sha256: string } | { ok: false; step: DownloadStep }

export type DownloadOptions = {
  url: string
  dir: string
  name: string
  fetch: typeof fetch
  maxBytes: number
  timeoutMs: number
  signal?: AbortSignal
  sha256?: string
  userAgent: string
}

export async function download(o: DownloadOptions): Promise<DownloadResult> {
  const part = join(o.dir, `${o.name}.part`)
  const file = join(o.dir, o.name)
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs)
  // A promise that rejects on abort, raced against every read (a stalled stream must not hang the quit).
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error('aborted'))
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  aborted.catch(() => undefined)
  const why = (): DownloadStep => (o.signal?.aborted ? 'aborted' : 'download')

  let fh: Awaited<ReturnType<typeof open>> | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const fail = async (step: DownloadStep): Promise<DownloadResult> => {
    await reader?.cancel().catch(() => undefined)
    await fh?.close().catch(() => undefined)
    fh = undefined
    await rm(part, { force: true }).catch(() => undefined)
    return { ok: false, step }
  }

  try {
    const res = await Promise.race([
      o.fetch(o.url, { headers: { 'User-Agent': o.userAgent, Accept: 'application/octet-stream' }, credentials: 'omit', redirect: 'follow', signal }),
      aborted
    ])
    if (!res.ok || !res.body) return fail('download')
    const length = Number(res.headers.get('content-length') ?? NaN)
    if (Number.isFinite(length) && length > o.maxBytes) return fail('size')
    fh = await open(part, 'w', 0o600)
    reader = res.body.getReader()
    const hash = createHash('sha256')
    let bytes = 0
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted])
      if (done) break
      if (!value?.byteLength) continue
      bytes += value.byteLength
      if (bytes > o.maxBytes) return fail('size')
      hash.update(value)
      await fh.write(value)
    }
    await fh.close()
    fh = undefined
    const sha256 = hash.digest('hex')
    if (o.sha256 && o.sha256.toLowerCase() !== sha256) return fail('hash')
    await rename(part, file)
    return { ok: true, file, bytes, sha256 }
  } catch {
    return fail(why())
  }
}

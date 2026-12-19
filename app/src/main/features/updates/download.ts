/**
 * Auto-install helper: download the official dmg to <dir>/<name>.part, SHA-256 while streaming, then rename it.
 *
 *   capped     a Content-Length or a stream over maxBytes stops at once ('size')
 *   timed      the whole download within timeoutMs, and the caller's signal (quit, auto turned off) aborts it ('aborted')
 *   unstuck    no bytes for stallMs is a stalled connection: it is dropped and the download goes on from where it was
 *              (MIC-180, Luke Dec 16: GitHub's download servers sometimes stall a connection while the network is fine,
 *              and a fresh connection then finishes in seconds). A connection that ends before its Content-Length, a
 *              network error, a 5xx, 408 or 429 are retried the same way, up to `attempts` connections in all
 *   resumed    a retry asks for `Range: bytes=<have>-`. A 206 whose Content-Range starts at <have> appends; any other
 *              answer (a 200: the server ignored the range) starts the file and the hash over from byte 0
 *   checked    when the release named a sha256, the whole file must match it ('hash'); the hash runs over every byte
 *              written, in order, so a resumed file is checked exactly like a single-connection one
 *   tidy       any failure removes the .part file; the caller removes the version folder
 *
 * `fetch` and `sleep` are injected (tests stream fake bytes and skip the waits). Nothing about the learner is sent: a
 * plain GET, no cookies.
 */
import { createHash, type Hash } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

export type DownloadStep = 'download' | 'size' | 'hash' | 'aborted'
export type DownloadResult = { ok: true; file: string; bytes: number; sha256: string } | { ok: false; step: DownloadStep }

/** No bytes for this long: the connection is stalled. GitHub's CDN sends steadily when it sends at all. */
export const STALL_MS = 30_000
/** Connections per download, the first included. */
export const ATTEMPTS = 5
/** Wait before retry n (1-based); the last value repeats. */
export const RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 20_000]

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
  /** Default STALL_MS. */
  stallMs?: number
  /** Default ATTEMPTS. */
  attempts?: number
  /** Default: a real timer over RETRY_DELAYS_MS. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

/** One connection's outcome: done (the whole file is here), retry (go on from `bytes`), or stop with a step. */
type Leg = { kind: 'done' } | { kind: 'retry' } | { kind: 'stop'; step: DownloadStep }

const RETRY_STATUS = new Set([408, 429])
const retriable = (status: number): boolean => status >= 500 || RETRY_STATUS.has(status)

const realSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const t = setTimeout(done, ms)
    function done(): void {
      clearTimeout(t)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })

/** `bytes 100-199/200` → its first byte, or undefined. */
export function rangeStart(header: string | null): number | undefined {
  const m = /^bytes\s+(\d+)-\d+\/(?:\d+|\*)$/i.exec(header?.trim() ?? '')
  return m ? Number(m[1]) : undefined
}

export async function download(o: DownloadOptions): Promise<DownloadResult> {
  const part = join(o.dir, `${o.name}.part`)
  const file = join(o.dir, o.name)
  const stallMs = o.stallMs ?? STALL_MS
  const attempts = Math.max(1, o.attempts ?? ATTEMPTS)
  const sleep = o.sleep ?? realSleep
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs)
  // A promise that rejects on abort, raced against every await (a stalled stream must not hang the quit).
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error('aborted'))
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  aborted.catch(() => undefined)
  const why = (): DownloadStep => (o.signal?.aborted ? 'aborted' : 'download')

  let fh: Awaited<ReturnType<typeof open>> | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let hash: Hash = createHash('sha256')
  let bytes = 0
  /** The whole file's size, once a server said it (Content-Length of a 200, or the total of a Content-Range). */
  let total: number | undefined

  const dropReader = async (): Promise<void> => {
    const r = reader
    reader = undefined
    await r?.cancel().catch(() => undefined)
  }
  const fail = async (step: DownloadStep): Promise<DownloadResult> => {
    await dropReader()
    await fh?.close().catch(() => undefined)
    fh = undefined
    await rm(part, { force: true }).catch(() => undefined)
    return { ok: false, step }
  }
  /** Back to byte 0: an empty .part and a fresh hash. */
  const restart = async (): Promise<void> => {
    await fh?.close().catch(() => undefined)
    fh = await open(part, 'w', 0o600)
    hash = createHash('sha256')
    bytes = 0
  }

  /** The next read, or 'stall' when nothing comes for stallMs. */
  const readOrStall = async (r: ReadableStreamDefaultReader<Uint8Array>): Promise<Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']>> | 'stall'> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stall = new Promise<'stall'>((resolve) => {
      timer = setTimeout(() => resolve('stall'), stallMs)
    })
    try {
      return await Promise.race([r.read(), stall, aborted])
    } finally {
      clearTimeout(timer)
    }
  }

  async function leg(): Promise<Leg> {
    const headers: Record<string, string> = { 'User-Agent': o.userAgent, Accept: 'application/octet-stream' }
    if (bytes > 0) headers.Range = `bytes=${bytes}-`
    let res: Response
    try {
      // The answer's headers have stallMs too: a server that takes the request and never answers is a stall.
      let timer: ReturnType<typeof setTimeout> | undefined
      const stall = new Promise<'stall'>((resolve) => {
        timer = setTimeout(() => resolve('stall'), stallMs)
      })
      const got = await Promise.race([o.fetch(o.url, { headers, credentials: 'omit', redirect: 'follow', signal }), stall, aborted]).finally(() =>
        clearTimeout(timer)
      )
      if (got === 'stall') return { kind: 'retry' }
      res = got
    } catch {
      if (signal.aborted) throw new Error('aborted')
      return { kind: 'retry' }
    }
    if (bytes > 0 && res.status === 416 && total !== undefined && bytes === total) {
      await res.body?.cancel().catch(() => undefined)
      return { kind: 'done' }
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined)
      return retriable(res.status) ? { kind: 'retry' } : { kind: 'stop', step: 'download' }
    }
    const length = Number(res.headers.get('content-length') ?? NaN)
    if (res.status === 206 && bytes > 0 && rangeStart(res.headers.get('content-range')) === bytes) {
      const t = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? NaN)
      if (Number.isFinite(t)) total = t
    } else {
      // A whole file (or a range we can't line up): from the start.
      await restart()
      total = Number.isFinite(length) ? length : undefined
    }
    if (total !== undefined && total > o.maxBytes) return { kind: 'stop', step: 'size' }
    reader = res.body.getReader()
    for (;;) {
      const got = await readOrStall(reader)
      if (got === 'stall') {
        await dropReader()
        return { kind: 'retry' }
      }
      if (got.done) break
      const value = got.value
      if (!value?.byteLength) continue
      if (bytes + value.byteLength > o.maxBytes) return { kind: 'stop', step: 'size' }
      hash.update(value)
      await fh!.write(value)
      bytes += value.byteLength
    }
    reader = undefined
    // Ended before the size the server gave: the connection was cut. Go on from here.
    if (total !== undefined && bytes < total) return { kind: 'retry' }
    return { kind: 'done' }
  }

  try {
    fh = await open(part, 'w', 0o600)
    let done = false
    for (let n = 1; n <= attempts && !done; n++) {
      if (n > 1) {
        await Promise.race([sleep(RETRY_DELAYS_MS[Math.min(n - 2, RETRY_DELAYS_MS.length - 1)], signal), aborted])
        console.warn(`[updates] download: connection ${n - 1} stalled or dropped at ${bytes} bytes; trying again`)
      }
      // A connection failing by throwing (a dropped socket mid-read) is a retry too, unless we were aborted.
      let r: Leg
      try {
        r = await leg()
      } catch {
        if (signal.aborted) return fail(why())
        await dropReader()
        r = { kind: 'retry' }
      }
      if (r.kind === 'stop') return fail(r.step)
      done = r.kind === 'done'
    }
    if (!done) return fail('download')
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

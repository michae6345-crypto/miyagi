/**
 * Main-process feature: connections (integrations, Dec 6; docs/INTEGRATIONS.md). The learner's OPT-IN links to cloud
 * apps, so miyagi's checks can read their work there: a Google Sheet shared "Anyone with the link", a Notion internal
 * integration's secret, Onshape API keys. Settings › Apps (features/settings/v4/Connections.tsx) adds and removes them.
 *
 * Stored where the engine reads them (server/workspace/connections.py): ~/.miyagi/connections.json, mode 0600 in a
 * 0700 folder (MIYAGI_DOT_DIR overrides ~/.miyagi). Plain JSON, not safeStorage: the engine (Python) must read it, as it
 * reads ~/.miyagi/engine-tokens. Secrets never go back to the renderer: status says only what is connected.
 *
 * Handles (renderer → main):
 *   connections:status          → ConnStatus
 *   connections:sheet (url)     → ConnStatus   adds a sheet link (a docs.google.com/spreadsheets/d/<id> URL only)
 *   connections:notion (token)  → ConnStatus
 *   connections:onshape ({accessKey, secretKey}) → ConnStatus
 *   connections:remove (service) → ConnStatus  "google_sheets" | "notion" | "onshape"
 *   connections:figma-plugin    → boolean      shows ~/.miyagi/figma-plugin/manifest.json in Finder (the engine puts it there)
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineMainFeature } from '../context'

export type Service = 'google_sheets' | 'notion' | 'onshape'
export type ConnStatus = { sheets: string[]; notion: boolean; onshape: boolean }
type Store = {
  google_sheets?: { links: Array<{ url: string; id: string; gid: string; added: number }> }
  notion?: { token: string }
  onshape?: { access_key: string; secret_key: string }
}

const SHEET = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:\/[^?#\s]*)?(?:\?[^#\s]*)?(?:#gid=(\d+))?$/
const MAX_LINKS = 10

export const miyagiHome = (env = process.env, home = homedir()): string => env.MIYAGI_DOT_DIR || join(home, '.miyagi')
export const storePath = (dir: string): string => join(dir, 'connections.json')

/** {url, id, gid} for a Google Sheets link, else undefined (anything else is refused). */
export function parseSheetLink(raw: string): { url: string; id: string; gid: string } | undefined {
  const m = SHEET.exec(raw.trim())
  return m ? { url: m[0], id: m[1], gid: m[2] ?? '' } : undefined
}

/** A Notion internal integration secret (ntn_… or the older secret_…). */
export const notionTokenOk = (t: string): boolean => /^(ntn_|secret_)[A-Za-z0-9]{20,120}$/.test(t.trim())
/** Onshape API keys: letters and digits, the sizes the dev portal gives. */
export const onshapeKeyOk = (k: string): boolean => /^[A-Za-z0-9]{16,80}$/.test(k.trim())

export function read(dir: string): Store {
  try {
    const data = JSON.parse(readFileSync(storePath(dir), 'utf8')) as unknown
    return data && typeof data === 'object' ? (data as Store) : {}
  } catch {
    return {}
  }
}

function write(dir: string, store: Store): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = storePath(dir)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(store, null, 1), { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

export function status(dir: string): ConnStatus {
  const s = read(dir)
  return { sheets: (s.google_sheets?.links ?? []).map((l) => l.url), notion: !!s.notion?.token, onshape: !!s.onshape?.access_key }
}

/** Throws a short message the row shows when the input is not what the service gives. */
export function addSheet(dir: string, url: string, now = Date.now()): ConnStatus {
  const link = parseSheetLink(url)
  if (!link) throw new Error('Paste the sheet’s link from the Share button.')
  const s = read(dir)
  const links = (s.google_sheets?.links ?? []).filter((l) => l.id !== link.id)
  links.push({ ...link, added: Math.floor(now / 1000) })
  s.google_sheets = { links: links.slice(-MAX_LINKS) }
  write(dir, s)
  return status(dir)
}

export function setNotion(dir: string, token: string): ConnStatus {
  if (!notionTokenOk(token)) throw new Error('Paste the integration’s secret (it starts with ntn_).')
  const s = read(dir)
  s.notion = { token: token.trim() }
  write(dir, s)
  return status(dir)
}

export function setOnshape(dir: string, accessKey: string, secretKey: string): ConnStatus {
  if (!onshapeKeyOk(accessKey) || !onshapeKeyOk(secretKey)) throw new Error('Paste both keys from the Onshape developer portal.')
  const s = read(dir)
  s.onshape = { access_key: accessKey.trim(), secret_key: secretKey.trim() }
  write(dir, s)
  return status(dir)
}

export function remove(dir: string, service: string): ConnStatus {
  if (service !== 'google_sheets' && service !== 'notion' && service !== 'onshape') return status(dir)
  const s = read(dir)
  delete s[service]
  write(dir, s)
  return status(dir)
}

export default defineMainFeature({
  id: 'connections',
  setup(ctx) {
    const dir = (): string => miyagiHome()
    ctx.handle('connections:status', () => status(dir()))
    ctx.handle('connections:sheet', (url: unknown) => addSheet(dir(), String(url ?? '')))
    ctx.handle('connections:notion', (token: unknown) => setNotion(dir(), String(token ?? '')))
    ctx.handle('connections:onshape', (keys: unknown) => {
      const k = (keys ?? {}) as { accessKey?: unknown; secretKey?: unknown }
      return setOnshape(dir(), String(k.accessKey ?? ''), String(k.secretKey ?? ''))
    })
    ctx.handle('connections:remove', (service: unknown) => remove(dir(), String(service ?? '')))
    ctx.handle('connections:figma-plugin', async () => {
      const manifest = join(dir(), 'figma-plugin', 'manifest.json')
      if (!existsSync(manifest)) return false
      const { shell } = await import('electron')
      shell.showItemInFolder(manifest)
      return true
    })
  }
})

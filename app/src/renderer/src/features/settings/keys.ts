/**
 * Feature: settings. The key names and the (always empty) view of them, shared by main (src/main/features/settings.ts)
 * and the renderer. Pure TS: no DOM, no Electron, no React.
 *
 * Your own key is gone (Michael, Nov 29): every model call goes through miyagi-cloud. The app no longer stores, shows or
 * sends a provider key. config.keys still carries every name (empty), because the contract's ConfigKeys lists them and
 * the install token rides along in the same command (main/engine.ts); server/config.py ignores a provider key anyway.
 */
import type { KeyState } from '../../../../../../shared/contracts/events'

/** The provider names config.keys / config.status still carry (shared/contracts/events.ts), always empty from the app. */
export const KEY_NAMES = ['anthropic', 'gemini', 'elevenlabs'] as const
export type KeyName = (typeof KEY_NAMES)[number]

export type KeyStatus = Record<KeyName, KeyState>

export type KeyInfo = { set: boolean; last4?: string }
/** What settings:get answers. `keys` is always all unset now; `secure` says whether this Mac has secure storage. */
export type KeysView = { keys: Record<KeyName, KeyInfo>; secure: boolean; status?: KeyStatus; error?: string }

/** Every name unset. */
export function emptyView(): Record<KeyName, KeyInfo> {
  const out = {} as Record<KeyName, KeyInfo>
  for (const k of KEY_NAMES) out[k] = { set: false }
  return out
}

/**
 * The config.keys payload: every name in KEY_NAMES, always ''. The engine's set_app_keys drops a name that is missing
 * or empty, so this clears any key an older build sent this engine. The install token is added by main/engine.ts.
 */
export function fullPayload(): Record<KeyName, string> {
  const out = {} as Record<KeyName, string>
  for (const k of KEY_NAMES) out[k] = ''
  return out
}

/** The sidebar's sections (core/surfaces SettingsSection), in order. Here so main can check `settings:open {section}`.
 * 'account' stays (core's SettingsSection names it): Your own key is gone, and Content shows General for it. */
export const SECTIONS = ['general', 'permissions', 'privacy', 'account', 'shortcuts'] as const
export type Section = (typeof SECTIONS)[number]
export const isSection = (s: unknown): s is Section => typeof s === 'string' && (SECTIONS as readonly string[]).includes(s)

/** settings:about: what the sidebar footer shows. */
export type AboutView = { version?: string }

/** settings:delete (Privacy › Delete my data): what was erased on this Mac. */
/** signIn: false when a sign-in file (auth.bin, login.json, cloud-link.json) could not be removed. */
export type DeleteResult = { ok: boolean; keys: KeysView; signIn?: boolean }

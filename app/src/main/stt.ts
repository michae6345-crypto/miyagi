/**
 * Speech to text, pluggable (Nov 28, talk to bon). Pure: no electron, no I/O, tested offline (test/voiceAskStt.test.ts).
 *
 * Today there is ONE provider, on-device: the miyagi-listen helper holds the mic and turns speech into text on the Mac
 * (SpeechAnalyzer, SFSpeechRecognizer on older macOS). Free, private, no network: the default, and the only one this
 * build can pick. Whatever the provider, the rest of push to talk sees the same thing: the helper's own events
 * (pttProtocol.ts HelperEvent: ptt, listening, partial, final, cancelled, error) for one hold id, so common/pttState.ts,
 * features/ptt and features/voice-ask never change when a provider is added.
 *
 * A cloud provider (Deepgram, through miyagi-cloud; the plan is cloud/STT-RELAY.md on claude/eng-proxy-stt-plan) plugs in here:
 *   - the helper keeps the key tap and the mic, but streams audio instead of transcribing (helperMode 'audio': 16 kHz
 *     mono PCM16 frames for that hold id, a separate output, never in ptt.log);
 *   - main opens one WebSocket per hold to miyagi-cloud (/v1/stt/stream, the install token, never a Deepgram key: the key
 *     stays on Render), sends the frames, and turns the cloud's lines into HelperEvents with cloudLine() below;
 *   - it is listed only when this build allows it (CLOUD_STT), the cloud says STT is on, and the learner chose it in
 *     Settings (it says that audio then leaves the Mac). Any failure falls back to on-device for the next hold.
 * None of that is built: cloud-deepgram is never available in this build (no flag, no endpoint, no paid call).
 */
import type { HelperEvent } from './pttProtocol'

export type SttProviderId = 'on-device' | 'cloud-deepgram'

export type SttProvider = {
  id: SttProviderId
  /** Settings words (calm, short). */
  label: string
  /** Audio leaves the Mac (the Settings line and the consent must say so). */
  leavesMac: boolean
  /** Billed per minute (miyagi-cloud's caps apply). */
  paid: boolean
  /** What the helper does during a hold: transcribe it (on-device), or stream its audio out (a cloud provider). */
  helperMode: 'transcribe' | 'audio'
}

/** What decides whether a provider can be used right now. */
export type SttEnv = {
  /** Built with a cloud provider allowed (a build flag; false in this build). */
  cloudBuild: boolean
  /** miyagi-cloud's /healthz says its STT relay is configured (a key on Render, the route on). */
  cloudReady: boolean
  /** The engine link to miyagi-cloud has an install token. */
  token: boolean
}

export const ON_DEVICE: SttProvider = { id: 'on-device', label: 'On this Mac', leavesMac: false, paid: false, helperMode: 'transcribe' }
export const CLOUD_DEEPGRAM: SttProvider = { id: 'cloud-deepgram', label: 'miyagi cloud', leavesMac: true, paid: true, helperMode: 'audio' }
export const STT_PROVIDERS: readonly SttProvider[] = [ON_DEVICE, CLOUD_DEEPGRAM]

/** This build never allows a cloud provider (no endpoint exists yet). */
export const CLOUD_STT_BUILD = false

export function available(p: SttProvider, env: SttEnv): boolean {
  if (p.id === 'on-device') return true
  return env.cloudBuild && env.cloudReady && env.token
}

/** The learner's choice when it can be used, else on-device. Unknown ids are on-device. */
export function pickStt(pref: unknown, env: SttEnv): SttProvider {
  const want = STT_PROVIDERS.find((p) => p.id === pref)
  return want && available(want, env) ? want : ON_DEVICE
}

/** The providers Settings may offer. */
export const offered = (env: SttEnv): SttProvider[] => STT_PROVIDERS.filter((p) => available(p, env))

/**
 * One line from miyagi-cloud's STT relay (the planned /v1/stt/stream; cloud/STT-RELAY.md) -> the helper event it stands for,
 * for hold `id`. The cloud speaks miyagi's own small protocol, never the vendor's, so a vendor swap changes only the
 * cloud: {type: "partial" | "final", text} | {type: "error", code: "quota" | "auth" | "paused" | "unavailable"}. Text is
 * cut like the helper's (MAX_TEXT). Anything else is dropped (untrusted input).
 */
export function cloudLine(id: string, line: string): HelperEvent | undefined {
  if (typeof line !== 'string' || line.length > 16_384) return undefined
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!o || typeof o !== 'object') return undefined
  const r = o as { type?: unknown; text?: unknown; code?: unknown }
  const text = typeof r.text === 'string' ? r.text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000) : undefined
  if ((r.type === 'partial' || r.type === 'final') && text !== undefined) return { type: r.type, id, text }
  // A refused or broken relay: this hold ends quietly with nothing sent (the next hold falls back to on-device).
  if (r.type === 'error') return { type: 'cancelled', id, reason: 'disabled' }
  return undefined
}

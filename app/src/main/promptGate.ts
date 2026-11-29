/**
 * Main: each macOS permission prompt at most ONCE per launch (Nov 28, the nag). No electron import (tested offline:
 * test/permissionNag.test.ts, test/permissionCheckoff.test.ts).
 *
 * Accessibility too (Nov 28 checkoff): isTrustedAccessibilityClient(true) shows its dialog on every call while miyagi is
 * off, and the renderer opens the pane on the same click, so each press of "Open System Settings" showed a dialog AND
 * the pane. The one call per launch is what lists miyagi in the pane; after it, the pane alone is the way back.
 *
 * macOS shows "miyagi would like to record this computer's screen" on every capture attempted without the grant, and
 * this process keeps reading "not granted" (getMediaAccessStatus, CGPreflightScreenCaptureAccess) until it restarts,
 * even after the learner switched miyagi on. So onboarding:prompt('screen') used to attempt a capture again on every
 * click of Allow after the grant, and each one showed the prompt again. Now:
 *   - granted here     → no request, nothing captured
 *   - first ask        → the one request of this launch (the capture that makes macOS list and ask)
 *   - any later ask    → nothing; the windows offer "Quit and reopen miyagi to finish" instead (permissions.ts
 *                        treats an asked kind with no fresh answer as waiting for a restart)
 */
export type PromptKind = 'screen' | 'accessibility'
/** granted: nothing to ask. asked: the one request of this launch went out. waiting: asked before, only a restart helps. */
export type PromptOutcome = 'granted' | 'asked' | 'waiting'

export type PromptGate = {
  ask(kind: PromptKind): Promise<PromptOutcome>
  /** Was this kind's one request of this launch used? */
  asked(kind: PromptKind): boolean
}

export function createPromptGate(deps: {
  /** Never prompts: getMediaAccessStatus / isTrustedAccessibilityClient(false). Throws or false = not granted. */
  granted: (kind: PromptKind) => boolean
  /** The prompt itself (a 1x1 capture / isTrustedAccessibilityClient(true)). Called at most once per kind. */
  request: (kind: PromptKind) => unknown
}): PromptGate {
  const used = new Set<PromptKind>()
  const isGranted = (k: PromptKind): boolean => {
    try {
      return deps.granted(k) === true
    } catch {
      return false
    }
  }
  return {
    async ask(kind) {
      if (isGranted(kind)) return 'granted'
      // One request per kind per launch. The pane (opened by the same click) is the way back after a dismissed dialog.
      if (used.has(kind)) return 'waiting'
      used.add(kind)
      try {
        await deps.request(kind)
      } catch {
        /* the prompt is the point; a refusal is fine */
      }
      return 'asked'
    },
    asked: (kind) => used.has(kind)
  }
}

/** This launch's gate, shared by onboarding:prompt and permissions.ts (set up by onboarding.ts). */
let shared: PromptGate | undefined
export function setPromptGate(g: PromptGate): void {
  shared = g
}
export function askedThisLaunch(kind: PromptKind): boolean {
  return !!shared?.asked(kind)
}

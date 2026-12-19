/** A preload stub that records what the onboarding store asks main and sends the engine (test/companionRecovery.test.ts). */
export const answers: Record<string, (arg?: unknown) => unknown> = {}
export const invoked: string[] = []
export const sent: unknown[] = []
export const features: Record<string, (p: unknown) => void> = {}
const g = globalThis as Record<string, unknown>
g.location = { hash: '#/onboarding' }
g.window = {
  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  tut: {
    platform: { os: 'mac', keys: {} },
    invoke: async (ch: string, arg?: unknown) => (invoked.push(ch), answers[ch]?.(arg)),
    send: (m: unknown) => void sent.push(m),
    on: () => () => undefined,
    onFeature: (ch: string, fn: (p: unknown) => void) => ((features[ch] = fn), () => undefined)
  }
}

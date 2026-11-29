/** A bare window with a preload bridge, for tests that import renderer modules whose imports read `window.tut`. */
const g = globalThis as Record<string, unknown>
if (!g.window) {
  g.window = {
    tut: {
      platform: { os: 'mac', keys: {} },
      invoke: async () => undefined,
      send: () => undefined,
      on: () => () => undefined,
      onFeature: () => () => undefined
    }
  }
}
export {}

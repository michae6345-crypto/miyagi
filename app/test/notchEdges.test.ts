// Notch and island edge cases across Mac screen setups, with mocked geometry only (no Electron, no helper run): Macs with
// and without a notch at their default and scaled modes, the menu bar shown, auto-hidden or in a full-screen Space,
// the notch helper missing, a laptop with an external display (beside it, set as main, rearranged, swapped), a scaled
// mode change, sleep and wake, the lid closed. Asserts the island's place, top and size, and that nothing lands off the
// display, under the menu bar or behind the notch. Sizes are points as NSScreen and Electron report them; the notch and
// menu bar figures for scaled modes are representative, not measured (a live check on each Mac is listed in the PR).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { FAKE_NOTCH_WIDTH, HIDDEN_MENU_BAR, islandAnchor, islandFacts, MAX_MENU_BAR, type IslandPlace, type NotchLayout, type ScreenInfo } from '../src/common/notch'
import { startNotch } from '../src/main/notch'
import { EAR_W, islandBottomAt, islandTopAt, notchSize, PEEK } from '../src/renderer/src/core/notchGeometry'
import { pill } from '../src/renderer/src/core/theme'
import { actualPlace, islandCaption, islandPlaces, MOVING_CAPTION, NO_NOTCH_CAPTION, NO_NOTCH_MAIN_CAPTION } from '../src/renderer/src/features/settings/islandPlace'

type Mac = { name: string; w: number; h: number; menu: number; notch?: { w: number; h: number } }

const MACS: Mac[] = [
  { name: 'MacBook Pro 14, default', w: 1512, h: 982, menu: 38, notch: { w: 190, h: 32 } },
  { name: 'MacBook Pro 14, More Space', w: 1800, h: 1169, menu: 44, notch: { w: 226, h: 38 } },
  { name: 'MacBook Pro 14, Larger Text', w: 1147, h: 745, menu: 29, notch: { w: 144, h: 24 } },
  { name: 'MacBook Pro 16, default', w: 1728, h: 1117, menu: 38, notch: { w: 190, h: 32 } },
  { name: 'MacBook Air 13 (notch), default', w: 1470, h: 956, menu: 37, notch: { w: 186, h: 32 } },
  { name: 'MacBook Air 13 (notch), Larger Text', w: 1024, h: 665, menu: 26, notch: { w: 130, h: 23 } },
  { name: 'MacBook Neo (no notch)', w: 1408, h: 881, menu: 24 },
  { name: 'Intel MacBook Pro 13 (no notch)', w: 1440, h: 900, menu: 24 },
  { name: 'older MacBook Air, Larger Text (no notch)', w: 1024, h: 640, menu: 24 },
  { name: '27-inch external', w: 2560, h: 1440, menu: 25 },
  { name: '1080p external at 1x', w: 1920, h: 1080, menu: 25 }
]

/** Electron's display: `band` is the work area's top inset (the menu bar; 0 while it hides itself or in full screen). */
const disp = (id: number, m: Mac, band: number, x = 0, y = 0) => ({ id, bounds: { x, y, width: m.w, height: m.h }, workArea: { x, y: y + band, width: m.w, height: m.h - band } })
/** The helper's entry: safeAreaInsets.top and the two auxiliary top areas beside the camera housing. */
const info = (id: number, m: Mac): ScreenInfo => {
  const aux = m.notch ? (m.w - m.notch.w) / 2 : null
  return { id, frame: { x: 0, y: 0, w: m.w, h: m.h }, visible: { x: 0, y: 0, w: m.w, h: m.h - m.menu }, safeTop: m.notch?.h ?? 0, auxLeft: aux, auxRight: aux, scale: 2, builtin: !m.name.includes('external') }
}

/** Menu bar shown, hiding itself, or a full-screen Space (VS Code full screen): the work area starts at 0 in both. */
const BARS = [
  { name: 'menu bar shown', band: (m: Mac) => m.menu },
  { name: 'menu bar auto-hides', band: () => 0 },
  { name: 'full-screen Space', band: () => 0 }
] as const
const PREFS: (IslandPlace | undefined)[] = [undefined, 'notch', 'below']
/** Every island card width in the app (errors, cards, progress, notch home), and a pill row. */
const CARD_WIDTHS = [296, 336, 352, 440, pill.maxCardWidth, 560]

describe('one Mac, every mode: the island is in the notch or hangs from the menu bar, never under it or off screen', () => {
  for (const m of MACS)
    for (const bar of BARS)
      for (const pref of PREFS)
        test(`${m.name}, ${bar.name}, pref ${pref ?? 'default'}`, () => {
          const d = disp(1, m, bar.band(m))
          const a = islandAnchor(d, { mac: true, known: true, info: info(1, m), pref, menuBar: true })
          assert.equal(a.notch.hasNotch, !!m.notch, 'a notch only where there is one')
          if (m.notch && pref !== 'below') {
            assert.equal(a.place, 'notch')
            assert.equal(a.top, 0)
            assert.equal(a.notch.height, m.notch.h)
            assert.ok(a.notch.width >= m.notch.w, 'the island covers the hardware notch')
            assert.ok(a.notch.x >= 0 && a.notch.x + a.notch.width <= m.w, 'inside the display')
            assert.ok(Math.abs(a.notch.x + a.notch.width / 2 - m.w / 2) < 0.5, 'centred on the camera housing')
            return
          }
          assert.equal(a.place, 'below')
          assert.ok(a.top >= (m.notch?.h ?? 0), `top ${a.top}: never behind the notch`)
          if (bar.band(m) > 0) assert.equal(a.top, m.menu, 'flush with the menu bar, not under it, not floating below')
          else assert.equal(a.top, m.notch ? m.notch.h : HIDDEN_MENU_BAR, 'under where the hidden menu bar slides in')
          assert.ok(a.top <= MAX_MENU_BAR, 'never mid-screen')
          assert.ok(a.top + pill.height <= m.h, 'the pill is on screen')
          if (!m.notch) assert.equal(a.notch.width, FAKE_NOTCH_WIDTH, 'a notchless display only has the placeholder, never drawn')
        })
})

describe('surfaces grown from the notch stay on the display, cover the notch, and start under it', () => {
  for (const m of MACS.filter((x) => x.notch)) {
    const a = islandAnchor(disp(1, m, m.menu), { mac: true, known: true, info: info(1, m) })
    const n: NotchLayout = { ...a.notch, place: a.place }
    const fits = (s: { w: number; h: number }, what: string): void => {
      const x = (m.w - s.w) / 2
      assert.ok(x >= 0 && x + s.w <= m.w, `${what} ${s.w} wide fits ${m.w}`)
      assert.ok(s.h <= m.h, `${what} ${s.h} tall fits ${m.h}`)
      assert.ok(s.w >= n.width, `${what} is at least the notch wide`)
      assert.ok(s.h >= n.height, `${what} is at least the notch tall`)
    }
    test(`${m.name}: rest, ears, peek and every card width`, () => {
      assert.equal(islandTopAt({ notch: n }, 999), 0, 'the island top is the display top in the notch')
      assert.equal(islandBottomAt({ notch: n }, 999), m.notch!.h, 'content starts at the notch bottom, never behind it')
      fits(notchSize(n, 'pill', 'rest', undefined, undefined), 'rest')
      assert.deepEqual(notchSize(n, 'pill', 'ears', undefined, undefined), { w: n.width + 2 * EAR_W, h: n.height })
      const peek = notchSize(n, 'pill', 'drop', undefined, { w: 240, h: 22 })
      fits(peek, 'peek')
      assert.ok(peek.w >= PEEK.w)
      for (const w of CARD_WIDTHS) {
        const card = notchSize(n, 'card', 'drop', w, { w, h: 320 })
        fits(card, `card ${w}`)
        assert.equal(card.h, n.height + 320, 'a card grows down from the notch, its content below it')
      }
    })
  }
})

describe('the notch helper never answers (Intel helper missing, macOS 12, a crash): top-anchored, never a notch', () => {
  for (const m of MACS)
    for (const bar of BARS)
      test(`${m.name}, ${bar.name}`, () => {
        const a = islandAnchor(disp(1, m, bar.band(m)), { mac: true, known: false, pref: 'notch', menuBar: true })
        assert.equal(a.place, 'below')
        assert.equal(a.notch.hasNotch, false)
        if (bar.band(m) > 0) assert.equal(a.top, m.menu, 'flush with the menu bar from the work area alone')
        // A hidden menu bar with no helper read gives no band at all: HIDDEN_MENU_BAR. On a notched Mac that is inside
        // the notch band (24 < 32): the one case left for a live check (PR notes). The cache covers it once any read worked.
        else assert.ok(a.top >= HIDDEN_MENU_BAR, 'under where a plain menu bar slides in')
        assert.ok(a.top <= MAX_MENU_BAR && a.top + pill.height <= m.h, 'top-anchored and on screen')
      })
  test('Settings then offers both places and never says "Moving miyagi…" for good', () => {
    const island = islandFacts({ hasNotch: false, known: false, place: 'below' }, true)
    assert.deepEqual(islandPlaces(island, 'notch').options.map((o) => o.value), ['notch', 'below'])
    const actual = actualPlace(island, 'below', 'notch')
    assert.equal(islandCaption(island, { pref: 'notch', actual, moving: false, saved: false }), 'miyagi is below the menu bar now.')
  })
})

// Two displays: the island lives on the primary (main/index.ts displayNow), each display keeps its own notch facts.
const MBP = MACS[0]
const EXT = MACS[9]

function service(reads: (ScreenInfo[] | null)[]) {
  const s = { changes: 0, reads: 0 }
  const svc = startNotch({ helperBin: '/nonexistent', mac: true, onChange: () => s.changes++, read: async () => reads[Math.min(s.reads++, reads.length - 1)], isOther: async () => false, pollMs: 1_000_000, debounceMs: 5, retryMs: 2 })
  return { s, svc }
}
const tick = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('laptop and external display', () => {
  test('laptop main, external beside it: the notch on the laptop, the external below its own menu bar', async () => {
    const { svc } = service([[info(1, MBP), info(2, EXT)]])
    try {
      await tick()
      const lap = svc.layoutFor(disp(1, MBP, MBP.menu), 'notch')
      assert.deepEqual([lap.place, lap.hasNotch, lap.known], ['notch', true, true])
      const ext = svc.layoutFor(disp(2, EXT, EXT.menu, MBP.w), 'notch')
      assert.deepEqual([ext.place, ext.hasNotch, ext.known], ['below', false, true])
      assert.equal(ext.x, (EXT.w - FAKE_NOTCH_WIDTH) / 2, 'display-local: centred on the external, not offset by its x')
      assert.equal(svc.belowTopFor(disp(2, EXT, EXT.menu, MBP.w)), EXT.menu)
    } finally {
      svc.stop()
    }
  })

  test('external set as main (laptop open beside it): below on the external; Settings offers only below and says which display', async () => {
    const { svc } = service([[info(2, EXT), info(1, MBP)]])
    try {
      await tick()
      const main = disp(2, EXT, EXT.menu)
      const lap = disp(1, MBP, MBP.menu, -MBP.w, 200)
      const isl = svc.layoutFor(main, 'notch')
      assert.equal(isl.place, 'below')
      assert.equal(svc.belowTopFor(main), EXT.menu)
      // A home window on the notched laptop, the island on the external main display.
      const fromLaptop = islandFacts(isl, false)
      assert.equal(svc.layoutFor(lap, 'notch').place, 'notch', "the laptop's own layout says notch")
      assert.deepEqual(islandPlaces(fromLaptop, 'notch').options.map((o) => o.value), ['below'])
      assert.equal(islandCaption(fromLaptop, { pref: 'notch', actual: actualPlace(fromLaptop, 'notch', 'notch'), moving: false, saved: false }), NO_NOTCH_MAIN_CAPTION)
      // The Settings sheet over the island itself (same display): "this display".
      assert.equal(islandCaption(islandFacts(isl, true), { pref: 'notch', actual: 'below', moving: false, saved: false }), NO_NOTCH_CAPTION)
    } finally {
      svc.stop()
    }
  })

  test('laptop main, Settings on the notchless external: the caption follows the island (in the notch), not its own display', async () => {
    const { svc } = service([[info(1, MBP), info(2, EXT)]])
    try {
      await tick()
      const isl = svc.layoutFor(disp(1, MBP, MBP.menu), 'notch')
      const own = svc.layoutFor(disp(2, EXT, EXT.menu, MBP.w), 'notch')
      const island = islandFacts(isl, false)
      assert.deepEqual(islandPlaces(island, 'notch').options.map((o) => o.value), ['notch', 'below'])
      const actual = actualPlace(island, own.place, 'notch')
      assert.equal(actual, 'notch')
      assert.equal(islandCaption(island, { pref: 'notch', actual, moving: false, saved: false }), 'miyagi is in the notch now.')
      assert.notEqual(islandCaption(island, { pref: 'notch', actual, moving: true, saved: false }), MOVING_CAPTION)
    } finally {
      svc.stop()
    }
  })

  test('arrangement change (external moved above, laptop shifted): same ids and sizes, the notch stays, display-local', async () => {
    const { svc } = service([[info(1, MBP), info(2, EXT)]])
    try {
      await tick()
      const before = svc.layoutFor(disp(1, MBP, MBP.menu), 'notch')
      const after = svc.layoutFor(disp(1, MBP, MBP.menu, 300, 0), 'notch')
      assert.deepEqual(after, before)
      assert.equal(svc.layoutFor(disp(2, EXT, EXT.menu, -400, -EXT.h), 'notch').place, 'below')
    } finally {
      svc.stop()
    }
  })

  test('an id handed to another display (a swap, a recycled id) never lends it the notch', async () => {
    const { svc } = service([[info(1, MBP), info(2, EXT)]])
    try {
      await tick()
      const swapped = svc.layoutFor(disp(1, EXT, EXT.menu), 'notch')
      assert.deepEqual([swapped.place, swapped.hasNotch, swapped.known], ['below', false, false])
    } finally {
      svc.stop()
    }
  })

  test('lid closed (external only), then opened: the laptop is forgotten, then back in the notch after the read', async () => {
    const reads: (ScreenInfo[] | null)[] = [[info(1, MBP), info(2, EXT)], [info(2, EXT)], [info(1, MBP), info(2, EXT)]]
    const { s, svc } = service(reads)
    try {
      await tick()
      svc.refresh()
      await tick()
      assert.equal(svc.layoutFor(disp(1, MBP, MBP.menu), 'notch').place, 'below', 'gone from the read: no stale notch')
      svc.refresh()
      await tick()
      assert.equal(svc.layoutFor(disp(1, MBP, MBP.menu), 'notch').place, 'notch')
      assert.ok(s.changes >= 3)
    } finally {
      svc.stop()
    }
  })
})

describe('changes while a lesson runs', () => {
  test('sleep and wake: reads that fail after wake keep the last good notch, and nothing is re-sent', async () => {
    const { s, svc } = service([[info(1, MBP)], null])
    try {
      await tick()
      const changes = s.changes
      svc.refresh() // resume, unlock, display events
      await tick()
      assert.equal(s.changes, changes)
      assert.equal(svc.layoutFor(disp(1, MBP, MBP.menu), 'notch').place, 'notch')
    } finally {
      svc.stop()
    }
  })

  test('a scaled mode change: never the old notch width on the new mode; below until the read, then the new notch', async () => {
    const more = MACS[1]
    const { svc } = service([[info(1, MBP)], [info(1, more)]])
    try {
      await tick()
      const d = disp(1, more, more.menu)
      const mid = svc.layoutFor(d, 'notch')
      assert.equal(mid.place, 'below', 'the cached 1512-wide entry does not fit an 1800-wide display')
      assert.equal(svc.belowTopFor(d), more.menu, 'and the pill hangs from the new menu bar meanwhile')
      svc.refresh()
      await tick()
      const now = svc.layoutFor(d, 'notch')
      assert.equal(now.place, 'notch')
      assert.equal(now.width, more.notch!.w + 4)
      assert.equal(now.height, more.notch!.h)
    } finally {
      svc.stop()
    }
  })

  test('VS Code goes full screen (work area from 0): the notch place and geometry do not move', async () => {
    const { svc } = service([[info(1, MBP)]])
    try {
      await tick()
      const shown = svc.layoutFor(disp(1, MBP, MBP.menu), 'notch')
      const full = svc.layoutFor(disp(1, MBP, 0), 'notch')
      assert.deepEqual(full, shown)
      assert.equal(svc.belowTopFor(disp(1, MBP, 0)), MBP.notch!.h, 'below: under the notch band, not behind it')
    } finally {
      svc.stop()
    }
  })

  test('Stage Manager or the Dock on the left (the work area starts right of 0): the island stays centred on the display', async () => {
    const { svc } = service([[info(1, MBP)]])
    try {
      await tick()
      const d = { ...disp(1, MBP, MBP.menu), workArea: { x: 80, y: MBP.menu, width: MBP.w - 80, height: MBP.h - MBP.menu } }
      const l = svc.layoutFor(d, 'notch')
      assert.equal(l.place, 'notch')
      assert.ok(Math.abs(l.x + l.width / 2 - MBP.w / 2) < 0.5)
    } finally {
      svc.stop()
    }
  })
})

describe('Settings caption: "Moving miyagi…" only while a pick is on its way', () => {
  const notchIsland = islandFacts({ hasNotch: true, known: true, place: 'notch' }, true)
  test('a pick into the notch: Moving while main moves it, then Saved', () => {
    const moving = { hasNotch: true, known: true, place: 'below' as const, here: true }
    assert.equal(islandCaption(moving, { pref: 'notch', actual: 'below', moving: true, saved: true }), MOVING_CAPTION)
    assert.equal(islandCaption(notchIsland, { pref: 'notch', actual: 'notch', moving: false, saved: true }), 'Saved. miyagi is in the notch now.')
  })
  test('a pick main could not follow: after the wait it says where miyagi really is', () => {
    assert.equal(islandCaption(undefined, { pref: 'notch', actual: 'below', moving: false, saved: false }), 'miyagi is below the menu bar now.')
  })
  test('the island place comes from the island display first, then this window, then the pref', () => {
    assert.equal(actualPlace({ hasNotch: true, known: true, place: 'notch' }, 'below', 'notch'), 'notch')
    assert.equal(actualPlace({ hasNotch: true, known: true }, 'below', 'notch'), 'below', 'an older main without place: this window')
    assert.equal(actualPlace(undefined, undefined, 'below'), 'below')
  })
  test('every caption is calm and short (12 words at most)', () => {
    for (const c of [NO_NOTCH_CAPTION, NO_NOTCH_MAIN_CAPTION, MOVING_CAPTION, 'Saved. miyagi is below the menu bar now.']) assert.ok(c.split(/\s+/).length <= 12, c)
  })
  test('islandFacts: no service yet is a guess (not known), and carries no place', () => {
    assert.deepEqual(islandFacts(undefined, true), { hasNotch: false, known: false, here: true })
  })
})

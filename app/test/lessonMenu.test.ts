/**
 * The lesson "..." menu (features/library/menuOptions.ts, menuNav.ts, menuUndo.ts): which rows each card shows for each
 * capability set, the payloads, keyboard navigation and type-to-filter, the submenu API, placement, and the Undo flow.
 * Pure logic: no DOM, no bridge. Run: node --import tsx --import ./test/setup.mjs --test test/lessonMenu.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  capsFrom,
  CONFIRM_MIN_MS,
  labelFor,
  lessonLink,
  MENU_CAP_TYPES,
  MARK_ROW,
  MENU_COPY,
  menuItems,
  menuOptions,
  needsTwoTaps,
  resetPayload,
  SECTION,
  tapOutcome,
  TWO_TAP,
  videoUrl,
  windowAfter,
  type MenuCaps,
  type MenuItem,
  type MenuTarget
} from '../src/renderer/src/features/library/menuOptions'
import { canFilter, FILTER_MIN_ROWS, hover, navKey, openState, placeMenu, placeSub, typeahead, visibleItems, type NavState } from '../src/renderer/src/features/library/menuNav'
import { afterUndo, canUndo, lineToast, removedToast, UNDO_MS } from '../src/renderer/src/features/library/menuUndo'
import { V2_COMMANDS } from '../src/common/wire'

const ALL: MenuCaps = { start: true, reset: true, remove: true, restore: true, openFolder: true, mark: true }
const NONE: MenuCaps = { start: false, reset: false, remove: false, restore: false, openFolder: false, mark: false }
const YT = 'https://www.youtube.com/watch?v=AXXnSzmpyoI'
const card = (t: Partial<MenuTarget>): MenuTarget => ({ title: 'A lesson', where: 'library', ...t })

describe('lesson menu rows by card kind', () => {
  it('a Library card from a video: every row, in sections, Remove last', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', sourceUrl: YT }), ALL), ['open', 'reset', 'folder', 'video', 'copy', 'remove'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', sourceUrl: YT, where: 'detail' }), ALL), ['open', 'reset', 'folder', 'video', 'copy', 'remove'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', sourceUrl: YT, where: 'home' }), ALL), ['open', 'reset', 'folder', 'video', 'copy', 'remove'])
  })

  it('a lesson known to be fresh has nothing to restart; begun or finished ones do', () => {
    assert.ok(!menuOptions(card({ libraryId: 'abc_1', started: false }), ALL).includes('reset'))
    assert.ok(menuOptions(card({ libraryId: 'abc_1', started: true }), ALL).includes('reset'))
    assert.ok(menuOptions(card({ libraryId: 'abc_1', started: false, done: true }), ALL).includes('reset'))
    assert.ok(menuOptions(card({ lessonId: 'lesson-x', running: true, started: false, where: 'lesson' }), ALL).includes('reset'))
  })

  it('Mark as done / not done is hidden until after Dec 1, on every card, whatever the engine lists', () => {
    assert.equal(MARK_ROW, false)
    for (const t of [{ started: true }, { started: false }, { started: true, done: true }, {}]) {
      for (const where of ['library', 'detail', 'home', 'progress'] as const) {
        assert.ok(!menuOptions(card({ libraryId: 'abc_1', where, ...t }), ALL).includes('mark'), where)
      }
    }
    assert.ok(!menuOptions(card({ lessonId: 'lesson-x', where: 'progress' }), { ...NONE, mark: true }).includes('mark'))
    assert.equal(labelFor('mark', card({ started: true, done: true })), 'Mark as not done') // ready for its return
  })

  it('a text lesson has no video row and no link row', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), ALL), ['open', 'reset', 'folder', 'remove'])
  })

  it('a lesson from a web page copies its link but has no video', () => {
    const o = menuOptions(card({ libraryId: 'abc_1', sourceUrl: 'https://example.com/guide' }), ALL)
    assert.ok(o.includes('copy') && !o.includes('video'))
  })

  it('Progress never removes: removing belongs to the Library and Home', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', where: 'progress' }), ALL), ['open', 'reset', 'folder'])
  })

  it('the running lesson: Restart, Change, End, the folder and its links; never Open, Mark or Remove', () => {
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', running: true, where: 'lesson', sourceUrl: YT }), ALL), ['reset', 'change', 'end', 'folder', 'video', 'copy'])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', lessonId: 'lesson-x', running: true, where: 'home' }), ALL), ['reset', 'change', 'end', 'folder'])
    for (const where of ['library', 'detail', 'home', 'progress'] as const) {
      const o = menuOptions(card({ libraryId: 'abc_1', where }), ALL)
      assert.ok(!o.includes('end') && !o.includes('change'), where)
    }
  })

  it('a row whose command the engine does not list is hidden; Change and End need none', () => {
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), NONE), [])
    assert.deepEqual(menuOptions(card({ libraryId: 'abc_1', sourceUrl: YT }), NONE), ['video', 'copy'])
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', running: true, where: 'lesson' }), NONE), ['change', 'end'])
    const each: Array<[keyof MenuCaps, string]> = [['start', 'open'], ['reset', 'reset'], ['openFolder', 'folder'], ['remove', 'remove']]
    for (const [cap, row] of each) {
      assert.deepEqual(menuOptions(card({ libraryId: 'abc_1' }), { ...NONE, [cap]: true }), [row], cap)
      assert.ok(!menuOptions(card({ libraryId: 'abc_1' }), { ...ALL, [cap]: false }).includes(row as never), cap)
    }
  })

  it('a lesson known only by its engine id: no Open, no Remove (they need a library id)', () => {
    assert.deepEqual(menuOptions(card({ lessonId: 'lesson-x', where: 'progress' }), ALL), ['reset', 'folder'])
  })

  it('never offers a lesson it cannot name, nor a link it cannot check', () => {
    assert.deepEqual(menuOptions(card({ libraryId: '../etc' }), ALL), [])
    assert.deepEqual(menuOptions(card({}), ALL), [])
    assert.deepEqual(menuOptions(card({ sourceUrl: 'javascript:alert(1)' }), ALL), [])
    assert.equal(videoUrl({ sourceUrl: 'https://www.youtube.com/redirect?v=AXXnSzmpyoI&q=https://evil.example' }), YT)
    assert.equal(videoUrl({ sourceUrl: 'http://www.youtube.com/watch?v=AXXnSzmpyoI' }), undefined)
    assert.equal(lessonLink({ sourceUrl: 'https://user:pw@example.com/' }), undefined)
  })

  it('labels follow the card: Continue or Open lesson, Mark as done or not done', () => {
    assert.equal(labelFor('open', card({ started: true })), 'Continue')
    assert.equal(labelFor('open', card({})), 'Open lesson')
    assert.equal(labelFor('mark', card({ done: true })), 'Mark as not done')
    assert.equal(labelFor('mark', card({})), 'Mark as done')
    assert.equal(labelFor('reset', card({})), 'Restart from step 1')
    assert.equal(labelFor('reset', card({}), true), 'Start over from step 1?')
  })

  it('items carry sections (thin dividers between them), icons, and a quiet last row', () => {
    const items = menuItems(card({ libraryId: 'abc_1', sourceUrl: YT }), ALL)
    assert.deepEqual(items.map((i) => i.section), [1, 1, 3, 3, 3, 5])
    assert.ok(items.every((i) => i.icon), 'an icon per row')
    assert.deepEqual(items.filter((i) => i.quiet).map((i) => i.id), ['remove'])
    assert.equal(items.at(-1)!.id, 'remove')
    assert.equal(SECTION.change, 2)
    // no row invents a keycap: a key appears only where a real shortcut exists
    assert.ok(items.every((i) => i.key === undefined))
  })
})

describe('two-tap rows', () => {
  const T0 = 1_000_000
  it('Restart and End arm on the first tap and act on the second; the rest act at once', () => {
    for (const o of ['end', 'reset'] as const) {
      assert.equal(tapOutcome(o, undefined, 0, T0, 1), 'arm', o)
      assert.equal(tapOutcome(o, o, T0, T0 + 1000, 1), 'confirm', o)
    }
    for (const o of ['change', 'open', 'folder', 'video', 'copy', 'mark'] as const) assert.equal(tapOutcome(o, undefined, 0, T0, 1), 'run', o)
  })

  it('Remove is one tap when an Undo can follow, two when it cannot', () => {
    assert.equal(needsTwoTaps('remove', { restore: true }), false)
    assert.equal(needsTwoTaps('remove', { restore: false }), true)
    assert.equal(tapOutcome('remove', undefined, 0, T0, 1, needsTwoTaps('remove', { restore: true })), 'run')
    assert.equal(tapOutcome('remove', undefined, 0, T0, 1, needsTwoTaps('remove', { restore: false })), 'arm')
  })

  it('one double-click is not two decisions: it arms, never ends', () => {
    assert.equal(tapOutcome('end', undefined, 0, T0, 1), 'arm')
    assert.equal(tapOutcome('end', 'end', T0, T0 + 80, 2), 'ignore')
    assert.equal(tapOutcome('end', undefined, 0, T0, 2), 'ignore')
    assert.equal(tapOutcome('end', 'end', T0, T0 + CONFIRM_MIN_MS - 1, 0), 'ignore')
    assert.equal(tapOutcome('end', 'end', T0, T0 + CONFIRM_MIN_MS, 0), 'confirm')
  })

  it('another row armed does not confirm this one: the tap arms it instead', () => {
    assert.equal(tapOutcome('end', 'reset', T0, T0 + 1000, 1), 'arm')
    assert.ok(TWO_TAP.has('end') && !TWO_TAP.has('change'))
  })
})

describe('in-lesson restart (G3)', () => {
  it('Restart from step 1 never opens the Library or home; only Change lesson does', () => {
    assert.equal(windowAfter('reset'), 'none')
    for (const o of ['open', 'end', 'folder', 'video', 'copy', 'remove'] as const) assert.equal(windowAfter(o), 'none', o)
    assert.equal(windowAfter('change'), 'library')
  })

  it('menuModel opens a window only through Change lesson (no openLibrary after a reset)', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'features', 'library', 'menuModel.ts'), 'utf8')
    const calls = src.split('\n').filter((l) => /\b(openLibrary|openPage|openWindow|showWindow)\(/.test(l) && !/^\s*(\*|\/\/)/.test(l))
    assert.deepEqual(calls.map((l) => l.trim()), ["if (windowAfter('change') === 'library') void openLibrary()"])
    const reset = src.slice(src.indexOf('export async function resetLesson'), src.indexOf('export async function removeLesson'))
    assert.ok(!reset.includes('openLibrary') && !reset.includes('library:open') && reset.includes('handBackAfterCheck'))
  })
})

describe('payloads', () => {
  it('carries the ids it has, and only valid ones', () => {
    assert.deepEqual(resetPayload(card({ libraryId: 'abc_1' })), { id: 'abc_1' })
    assert.deepEqual(resetPayload(card({ lessonId: 'lesson-x' })), { lessonId: 'lesson-x' })
    assert.deepEqual(resetPayload(card({ libraryId: 'abc_1', lessonId: 'lesson-x' })), { id: 'abc_1', lessonId: 'lesson-x' })
    assert.deepEqual(resetPayload(card({ libraryId: 'a/b', lessonId: 'lesson-x' })), { lessonId: 'lesson-x' })
    assert.equal(resetPayload(card({ libraryId: 'a b' })), undefined)
    assert.equal(resetPayload(card({ lessonId: 'x'.repeat(201) })), undefined)
  })
})

// ---- keyboard ---------------------------------------------------------------------------------------------------------

const rows = (ids: string[], disabled: string[] = []): MenuItem[] => ids.map((id, i) => ({ id, label: id, section: i < 2 ? 1 : 2, ...(disabled.includes(id) ? { disabled: true } : {}) }))
const press = (s: NavState, items: MenuItem[], ...keys: string[]): { state: NavState; effects: string[] } => {
  const effects: string[] = []
  for (const k of keys) {
    const r = navKey(s, items, k)
    s = r.state
    if (r.effect.kind === 'activate') effects.push(`activate:${r.effect.path.join('/')}`)
    if (r.effect.kind === 'close') effects.push(`close:${r.effect.refocus}`)
  }
  return { state: s, effects }
}

describe('menu keyboard', () => {
  const items = rows(['Continue', 'Restart', 'Folder', 'Copy'], ['Restart'])

  it('opens on the first enabled row', () => {
    assert.equal(openState(rows(['a', 'b'], ['a'])).active, 1)
    assert.equal(openState(items).active, 0)
  })

  it('arrows skip disabled rows and wrap', () => {
    const s = openState(items)
    assert.equal(press(s, items, 'ArrowDown').state.active, 2) // Restart is disabled
    assert.equal(press(s, items, 'ArrowDown', 'ArrowDown').state.active, 3)
    assert.equal(press(s, items, 'ArrowDown', 'ArrowDown', 'ArrowDown').state.active, 0) // wraps
    assert.equal(press(s, items, 'ArrowUp').state.active, 3)
    assert.equal(press({ ...s, active: 2 }, items, 'ArrowUp').state.active, 0)
  })

  it('Home and End go to the first and last enabled rows', () => {
    const tail = rows(['a', 'b', 'c'], ['c'])
    assert.equal(press({ active: 1, filter: '' }, tail, 'End').state.active, 1)
    assert.equal(press({ active: 1, filter: '' }, tail, 'Home').state.active, 0)
  })

  it('Enter and Space activate the highlighted row; a disabled one never runs', () => {
    assert.deepEqual(press({ active: 2, filter: '' }, items, 'Enter').effects, ['activate:Folder'])
    assert.deepEqual(press({ active: 3, filter: '' }, items, ' ').effects, ['activate:Copy'])
    assert.deepEqual(press({ active: 1, filter: '' }, items, 'Enter').effects, [])
  })

  it('Esc closes and hands focus back to the trigger; Tab closes without it', () => {
    assert.deepEqual(press(openState(items), items, 'Escape').effects, ['close:true'])
    assert.deepEqual(press(openState(items), items, 'Tab').effects, ['close:false'])
  })

  it('a letter jumps to the next row that starts with it (short menus)', () => {
    assert.ok(!canFilter(items))
    assert.equal(press(openState(items), items, 'c').state.active, 3)
    assert.equal(press(openState(items), items, 'f').state.active, 2)
    assert.equal(press(openState(items), items, 'r').state.active, 0) // Restart is disabled: stays
    assert.equal(typeahead(items, 3, 'c'), 0)
  })

  it('the mouse moves the highlight, never onto a disabled row', () => {
    const s = openState(items)
    assert.equal(hover(s, items, 'Copy').active, 3)
    assert.equal(hover(s, items, 'Restart'), s)
  })
})

describe('type-to-filter', () => {
  const many = ['Continue', 'Restart from step 1', 'Open lesson folder in VS Code', 'Show source video', 'Copy lesson link', 'Mark as done', 'Remove from library'].map((label, i) => ({ id: `r${i}`, label, section: i }))

  it('a menu with more than ~7 rows filters as you type', () => {
    assert.equal(many.length, FILTER_MIN_ROWS)
    assert.ok(canFilter(many))
    const { state } = press(openState(many), many, 'l', 'e', 's', 's')
    assert.equal(state.filter, 'less')
    assert.deepEqual(visibleItems(many, state.filter).map((r) => r.label), ['Open lesson folder in VS Code', 'Copy lesson link'])
    assert.equal(state.active, 0)
  })

  it('Backspace edits the filter; Space types a space while one is on; Enter runs the match', () => {
    let s = press(openState(many), many, 'v', 'i', 'd', 'x').state
    assert.deepEqual(visibleItems(many, s.filter), [])
    s = press(s, many, 'Backspace').state
    assert.equal(s.filter, 'vid')
    assert.deepEqual(press(s, many, 'Enter').effects, ['activate:r3'])
    assert.equal(press(press(openState(many), many, 'm').state, many, ' ').state.filter, 'm ')
  })

  it('arrows move within the filtered rows', () => {
    const s = press(openState(many), many, 'o').state // every row with an "o"
    const shown = visibleItems(many, s.filter)
    assert.ok(shown.length > 2)
    assert.equal(press(s, many, 'ArrowDown').state.active, 1)
  })
})

describe('submenu API (Add to playlist lands later: a fake one here)', () => {
  const fake: MenuItem = {
    id: 'playlist',
    label: 'Add to playlist',
    section: 4,
    icon: 'list',
    sub: [
      { id: 'pl-a', label: 'Morning', section: 1 },
      { id: 'pl-b', label: 'Weekend', section: 1, disabled: true },
      { id: 'pl-c', label: 'New playlist', section: 2 }
    ]
  }

  it('extra rows sit in section 4, before the quiet Remove row', () => {
    const items = menuItems(card({ libraryId: 'abc_1' }), ALL, undefined, [fake])
    assert.deepEqual(items.map((i) => i.id), ['open', 'reset', 'folder', 'playlist', 'remove'])
    assert.equal(items.find((i) => i.id === 'playlist')!.section, 4)
  })

  it('Right opens it, arrows move inside it (skipping disabled), Enter runs [parent, row], Left / Esc close it', () => {
    const items = menuItems(card({ libraryId: 'abc_1' }), ALL, undefined, [fake])
    const at = items.findIndex((i) => i.id === 'playlist')
    let s: NavState = { active: at, filter: '' }
    s = press(s, items, 'ArrowRight').state
    assert.deepEqual(s.sub, { parent: 'playlist', active: 0 })
    s = press(s, items, 'ArrowDown').state
    assert.equal(s.sub!.active, 2) // Weekend is disabled
    assert.deepEqual(press(s, items, 'Enter').effects, ['activate:playlist/pl-c'])
    assert.equal(press(s, items, 'ArrowLeft').state.sub, undefined)
    const esc = press(s, items, 'Escape')
    assert.equal(esc.state.sub, undefined)
    assert.deepEqual(esc.effects, []) // Esc closes the submenu first, not the menu
    assert.equal(esc.state.active, at) // focus back on its row
  })

  it('Enter on a submenu row opens it instead of running it; Right on a plain row does nothing', () => {
    const items = menuItems(card({ libraryId: 'abc_1' }), ALL, undefined, [fake])
    const at = items.findIndex((i) => i.id === 'playlist')
    assert.equal(press({ active: at, filter: '' }, items, 'Enter').state.sub?.parent, 'playlist')
    assert.equal(press({ active: 0, filter: '' }, items, 'ArrowRight').state.sub, undefined)
  })

  it('hovering another top row closes the open submenu', () => {
    const items = menuItems(card({ libraryId: 'abc_1' }), ALL, undefined, [fake])
    const at = items.findIndex((i) => i.id === 'playlist')
    const s: NavState = { active: at, filter: '', sub: { parent: 'playlist', active: 0 } }
    assert.equal(hover(s, items, 'open').sub, undefined)
    assert.deepEqual(hover(s, items, 'playlist').sub, s.sub)
    assert.equal(hover(s, items, 'pl-c', true).sub!.active, 2)
  })
})

describe('placement', () => {
  const view = { w: 800, h: 600 }
  const size = { w: 248, h: 220 }

  it('under the trigger, lined up with its edge', () => {
    assert.deepEqual(placeMenu({ x: 500, y: 100, w: 28, h: 28 }, size, view, 'right'), { x: 280, y: 132 })
    assert.deepEqual(placeMenu({ x: 100, y: 100, w: 28, h: 28 }, size, view, 'left'), { x: 100, y: 132 })
  })

  it('above the trigger when there is no room below', () => {
    assert.equal(placeMenu({ x: 500, y: 500, w: 28, h: 28 }, size, view).y, 500 - 4 - 220)
  })

  it('at the pointer, flipped and kept inside the window', () => {
    assert.deepEqual(placeMenu({ x: 300, y: 200 }, size, view), { x: 300, y: 200 })
    assert.deepEqual(placeMenu({ x: 700, y: 500 }, size, view), { x: 700 - 248, y: 500 - 220 })
    const p = placeMenu({ x: 5, y: 590 }, { w: 248, h: 590 }, view)
    assert.ok(p.x >= 8 && p.y >= 8 && p.y + 590 <= view.h || p.y === 8)
  })

  it('a submenu goes right of its row, left at the window edge', () => {
    assert.equal(placeSub({ x: 100, y: 100, w: 248, h: 30 }, { w: 220, h: 100 }, view).x, 350)
    assert.equal(placeSub({ x: 500, y: 100, w: 248, h: 30 }, { w: 220, h: 100 }, view).x, 500 - 2 - 220)
  })
})

describe('Undo after Remove', () => {
  const T0 = 2_000_000

  it('offers Undo only when the engine can restore, for UNDO_MS', () => {
    const t = removedToast('abc_1', true, T0)
    assert.equal(t.text, MENU_COPY.removed)
    assert.ok(canUndo(t, T0 + 1))
    assert.ok(canUndo(t, T0 + UNDO_MS - 1))
    assert.ok(!canUndo(t, T0 + UNDO_MS))
    assert.ok(!canUndo(removedToast('abc_1', false, T0), T0 + 1))
    assert.ok(!canUndo(undefined, T0))
  })

  it('a pressed Undo cannot be pressed again; its answer becomes a plain line', () => {
    const t = removedToast('abc_1', true, T0)
    assert.ok(!canUndo({ ...t, busy: true }, T0 + 1))
    assert.equal(afterUndo('ok', T0).text, MENU_COPY.restored)
    assert.equal(afterUndo('error', T0).text, MENU_COPY.failed)
    assert.equal(afterUndo('timeout', T0).text, MENU_COPY.slow)
    assert.equal(afterUndo('ok', T0).undo, undefined)
    assert.ok(lineToast('x', T0).seq > t.seq)
  })
})

describe('menu caps, commands and copy', () => {
  it('takes either main’s library:caps or the window’s engine.hello', () => {
    assert.deepEqual(capsFrom({ reset: true }, () => false), { ...NONE, reset: true })
    assert.deepEqual(capsFrom({}, (t) => t === 'library.remove' || t === 'library.mark'), { ...NONE, remove: true, mark: true })
  })

  it('every command the menu sends is a gated v2 command', () => {
    const v2 = new Set<string>(V2_COMMANDS)
    for (const t of MENU_CAP_TYPES) assert.ok(v2.has(t), t)
    for (const t of ['library.restore', 'library.open_folder', 'library.mark']) assert.ok(MENU_CAP_TYPES.includes(t), t)
  })

  it('copy is calm: short, no em dashes, lowercase brand', () => {
    for (const line of Object.values(MENU_COPY)) {
      assert.ok(!line.includes(String.fromCharCode(0x2014)), line)
      assert.ok(line.split(/\s+/).length <= 12, line)
      assert.ok(!/Miyagi/.test(line), line)
    }
  })

  it('the menu keeps to theme tokens, keycaps from Keycap, and opens links only through open:external', () => {
    const dir = join(__dirname, '..', 'src', 'renderer', 'src', 'features', 'library')
    for (const f of ['LessonMenu.tsx', 'MenuToast.tsx', 'menuModel.ts', 'menuNav.ts', 'menuUndo.ts', 'menuOptions.ts']) {
      const src = readFileSync(join(dir, f), 'utf8')
      assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src.replace(/data-[a-z-]+|\[data-[^\]]+\]/g, '')), `${f}: no hex colors`)
      assert.ok(!src.includes('openExternal'), `${f}: no openExternal`)
      assert.ok(!src.includes('dangerously' + 'SetInnerHTML'), f)
      assert.ok(!src.includes('\u2325') && !src.includes('Alt' + '+'), `${f}: no hand-typed keycaps`)
    }
  })
})

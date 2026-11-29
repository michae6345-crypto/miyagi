/**
 * Feature: library. The lesson "..." menu (Nov 28; v2 the same day, in the style of Linear's issue menu), one component
 * for every lesson card: Library rows and the preview, Home's continue card, Progress's Continue, and the lesson
 * panel's header. Rows and gating: menuOptions.ts; actions: menuModel.ts; keyboard and filter: menuNav.ts.
 *
 * Opens on a click of the "..." trigger, under it, and on a right-click (contextmenu) of its card (an ancestor marked
 * data-lesson-menu-card), at the pointer; always kept inside the window. Sections with thin dividers, a line icon per
 * row, a keycap only where a real shortcut exists (<Keycap>, from bridge.platform.keys), a chevron for a submenu, the
 * destructive row last and quiet (neutral, never red). More than menuNav.FILTER_MIN_ROWS rows: typing filters them.
 * Restart and End lesson are two taps (the first arms the row's question, the second acts; it disarms after ARM_MS, and
 * one double-click never does both). Opens in ~120 ms (opacity and a small scale, transform and opacity only; reduced
 * motion: the fade alone). Every interactive part carries data-hit (the overlay's click-through).
 *
 * In an app window the popover is a portal on document.body (position: fixed, so no card's overflow clips it); in the
 * lesson panel (the click-through overlay) it stays in the panel's tree so overlay.bounds still sees it.
 * Nothing runs while the menu is closed: no timers, no engine calls (the caps come from main's library:caps, asked once).
 * A click on the menu never reaches the card under it (a row opens its preview on click).
 */
import { motion, useReducedMotion } from 'motion/react'
import {
  ArchiveX,
  ArrowLeftRight,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleStop,
  FolderOpen,
  Link2,
  ListPlus,
  MonitorPlay,
  MoreHorizontal,
  Play,
  RotateCcw,
  Search,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLesson } from '../../core/lesson'
import { color, elevation, fill, radius2, surface, type2 } from '../../core/theme'
import { Keycap } from '../../core/ui/Keycap'
import { useDash } from '../dashboard/store'
import { finishedIds } from './homeModel'
import {
  capsFrom,
  changeLesson,
  copyLink,
  endLesson,
  markLesson,
  MENU_COPY,
  menuItems,
  needsTwoTaps,
  openFolder,
  openLesson,
  outcomeLine,
  removeLesson,
  resetLesson,
  showVideo,
  tapOutcome,
  type MenuCaps,
  type MenuIcon,
  type MenuItem,
  type MenuOption,
  type MenuTarget
} from './menuModel'
import { canFilter, hover, navKey, openState, placeMenu, visibleItems, type NavState } from './menuNav'
import { primeCaps, useLibrary } from './store'

/** How long an armed row waits for its second tap (the cards' TwoTap uses the same). */
const ARM_MS = 10_000
const W = 248
const SUB_W = 220
const ROW_H = 30
const PAD = 5
const DIVIDER = 9
const FILTER_H = 32
/** The open: ~120 ms on opacity and a small scale (MOTION.md: transform and opacity only). */
const OPEN = { duration: 0.12, ease: [0.2, 0.8, 0.2, 1] as const }

const ICONS: Record<MenuIcon, LucideIcon> = {
  play: Play,
  restart: RotateCcw,
  switch: ArrowLeftRight,
  stop: CircleStop,
  folder: FolderOpen,
  video: MonitorPlay,
  link: Link2,
  done: CircleCheck,
  notDone: CircleDashed,
  remove: ArchiveX,
  list: ListPlus
}

/** A row another lane adds (Add to playlist, PR 318): drawn like the rest; onSelect gets [its id] or [its id, sub row id]. */
export type ExtraRow = MenuItem & { onSelect?: (path: string[]) => void }

const stop = (e: SyntheticEvent): void => e.stopPropagation()
const ROWS = new Set<string>(['open', 'reset', 'change', 'end', 'folder', 'video', 'copy', 'mark', 'remove'])

/** The caps the menu needs: main's library:caps (asked once) or this window's engine.hello. */
function useMenuCaps(): MenuCaps {
  const lib = useLibrary((s) => s.caps)
  const hello = useLesson((s) => s.hello)
  useEffect(() => primeCaps(), [])
  return capsFrom(lib, (t) => !!hello?.capabilities.includes(t))
}

/** What the card didn't say, from what this window already holds (no new reads): started, done, the source link. */
function useFacts(t: MenuTarget): MenuTarget {
  const id = t.libraryId
  const item = useLibrary((s) => (id ? (s.details[id]?.item ?? s.items.find((i) => i.id === id)) : undefined))
  const doneHere = useDash((s) => (id ? finishedIds(s.data).has(id) : false))
  const origin = useLesson((s) => (t.running ? s.lesson?.origin?.url : undefined))
  const total = item?.progress?.total ?? 0
  const reached = !!item?.progress && total > 0 && item.progress.stepIndex >= total
  return {
    ...t,
    started: t.started ?? (item ? !!item.progress : undefined),
    done: t.done ?? (reached || (!item?.progress && doneHere)),
    sourceUrl: t.sourceUrl ?? item?.source?.url ?? origin
  }
}

type Open = { at?: { x: number; y: number } }

/** Rows, dividers and the filter line: the panel's height before it is drawn (so it is placed once, with no jump). */
function panelHeight(rows: MenuItem[], filtering: boolean): number {
  let dividers = 0
  rows.forEach((r, i) => {
    if (i > 0 && r.section !== rows[i - 1].section) dividers++
  })
  return PAD * 2 + Math.max(1, rows.length) * ROW_H + dividers * DIVIDER + (filtering ? FILTER_H : 0)
}

/** `align`: which edge of the trigger the popover lines up with. `extra`: rows other lanes add (a submenu, say). */
export function LessonMenu({ target, align = 'right', extra = [] }: { target: MenuTarget; align?: 'left' | 'right'; extra?: ExtraRow[] }): ReactNode {
  const caps = useMenuCaps()
  const t = useFacts(target)
  const reduced = useReducedMotion()
  const [open, setOpen] = useState<Open | undefined>()
  const [nav, setNavState] = useState<NavState>({ active: -1, filter: '' })
  /** The latest nav, read by key handlers: fast typing (several keys before a render) never reads a stale filter. */
  const navRef = useRef(nav)
  const setNav = (n: NavState): void => {
    navRef.current = n
    setNavState(n)
  }
  const [armed, setArmed] = useState<MenuOption | undefined>()
  const [busy, setBusy] = useState<MenuOption | undefined>()
  const [line, setLine] = useState<string | undefined>()
  const [pos, setPos] = useState<{ x: number; y: number } | undefined>()
  const [subLeft, setSubLeft] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  /** When the armed row got its first tap (a second tap too soon after it is the same double-click). */
  const armedAt = useRef(0)
  const inline = t.where === 'lesson'

  const items = menuItems(t, caps, armed, extra)
  const shown = visibleItems(items, nav.filter)
  const filtering = canFilter(items) && nav.filter.length > 0
  const height = panelHeight(shown, filtering)

  const close = (refocus = false): void => {
    setOpen(undefined)
    setArmed(undefined)
    setNav({ active: -1, filter: '' })
    if (refocus) trigger.current?.focus({ preventScroll: true })
  }
  const show = (at?: { x: number; y: number }): void => {
    setLine(undefined)
    setArmed(undefined)
    setNav(openState(items))
    setOpen({ at })
  }

  // Right-click on the card opens it at the pointer (the card's own click is untouched).
  const has = items.length > 0
  useEffect(() => {
    if (!has) return
    const card = root.current?.closest<HTMLElement>('[data-lesson-menu-card]')
    if (!card) return
    const onContext = (e: MouseEvent): void => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      show({ x: e.clientX, y: e.clientY })
    }
    card.addEventListener('contextmenu', onContext)
    return () => card.removeEventListener('contextmenu', onContext)
  })

  // A click anywhere else closes it; so does the page scrolling or the window resizing under a fixed popover.
  useEffect(() => {
    if (!open) return
    const inside = (n: EventTarget | null): boolean => n instanceof Node && (!!root.current?.contains(n) || !!panel.current?.contains(n))
    const onDown = (e: PointerEvent): void => {
      if (!inside(e.target)) close()
    }
    const onScroll = (e: Event): void => {
      if (!inline && !inside(e.target)) close()
    }
    const onResize = (): void => close()
    addEventListener('pointerdown', onDown, true)
    addEventListener('scroll', onScroll, true)
    addEventListener('resize', onResize)
    return () => {
      removeEventListener('pointerdown', onDown, true)
      removeEventListener('scroll', onScroll, true)
      removeEventListener('resize', onResize)
    }
  }, [open, inline])

  // An armed row disarms on its own.
  useEffect(() => {
    if (!armed) return
    const tm = setTimeout(() => setArmed(undefined), ARM_MS)
    return () => clearTimeout(tm)
  }, [armed])

  // Placed before paint: at the pointer, or under the trigger; inside the window either way.
  useLayoutEffect(() => {
    if (!open || inline) return
    const view = { w: innerWidth, h: innerHeight }
    const r = trigger.current?.getBoundingClientRect()
    const at = open.at ?? (r ? { x: r.left, y: r.top, w: r.width, h: r.height } : { x: 0, y: 0 })
    const p = placeMenu(at, { w: W, h: height }, view, align)
    setPos((old) => (old && old.x === p.x && old.y === p.y ? old : p))
    setSubLeft(p.x + W + SUB_W > view.w - 8)
  }, [open, inline, height, align])

  // Focus follows the highlighted row (keyboard users land inside the menu; Esc hands it back to the trigger). Before
  // paint, and again when a filter swaps the rows, so a key typed right after never lands on the page.
  useLayoutEffect(() => {
    if (!open) return
    const sel = nav.sub ? `[data-menu-sub] [data-menu-index="${nav.sub.active}"]` : `[data-menu-top] [data-menu-index="${nav.active}"]`
    const el = panel.current?.querySelector<HTMLElement>(sel) ?? panel.current
    if (el && document.activeElement !== el) el.focus({ preventScroll: true })
  }, [open, nav.active, nav.filter, nav.sub?.active, nav.sub?.parent, pos])

  if (!has) return null

  const act = async (o: MenuOption, detail?: number): Promise<void> => {
    if (busy) return
    const now = Date.now()
    const tap = tapOutcome(o, armed, armedAt.current, now, detail, needsTwoTaps(o, caps))
    if (tap === 'ignore') return // one double-click is not two decisions
    if (tap === 'arm') {
      armedAt.current = now
      setArmed(o)
      setLine(undefined)
      return
    }
    switch (o) {
      case 'open':
        close()
        openLesson(t, caps)
        return
      case 'change':
        close()
        changeLesson()
        return
      case 'end':
        close()
        endLesson(t)
        return
      case 'video':
        close()
        showVideo(t)
        return
      case 'copy':
        close(true)
        void copyLink(t)
        return
    }
    setBusy(o)
    const run = { reset: resetLesson, folder: openFolder, mark: markLesson, remove: removeLesson }[o]
    const out = await run(t, caps)
    setBusy(undefined)
    setLine(outcomeLine(out))
    if (out === 'ok') close(o !== 'remove')
    else setArmed(undefined)
  }

  const activate = (path: string[], detail?: number): void => {
    const [id, subId] = path
    if (ROWS.has(id) && !subId) {
      void act(id as MenuOption, detail)
      return
    }
    const row = extra.find((x) => x.id === id)
    if (!row) return
    close(true)
    row.onSelect?.(path)
  }

  const onKey = (e: ReactKeyboardEvent): void => {
    e.stopPropagation() // the page's own Esc / Enter (the preview closes on Esc) never sees the menu's keys
    if (!open) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const { state, effect } = navKey(navRef.current, items, e.key)
    if (e.key !== 'Tab') e.preventDefault()
    setNav(state)
    if (effect.kind === 'close') close(effect.refocus)
    else if (effect.kind === 'activate') activate(effect.path, 0)
  }

  const row = (r: MenuItem, i: number, inSub: boolean, parent?: MenuItem): ReactNode => {
    const on = inSub ? nav.sub?.active === i : nav.active === i
    const Icon = r.icon ? ICONS[r.icon] : undefined
    const isBusy = busy === r.id
    const tone = r.quiet ? color.label : color.text
    return (
      <button
        key={r.id}
        type="button"
        role="menuitem"
        tabIndex={-1}
        data-hit
        data-menu-index={i}
        data-lesson-menu-item={r.id}
        data-armed={armed === r.id || undefined}
        aria-disabled={r.disabled || undefined}
        aria-busy={isBusy || undefined}
        aria-haspopup={r.sub?.length ? 'menu' : undefined}
        aria-expanded={r.sub?.length ? nav.sub?.parent === r.id : undefined}
        className="flex w-full cursor-pointer items-center text-left outline-none"
        style={{
          height: ROW_H,
          gap: 10,
          padding: '0 8px',
          border: 0,
          borderRadius: radius2.keycap,
          fontSize: type2.sm,
          fontWeight: armed === r.id ? 600 : 400,
          color: tone,
          background: on ? surface.rowHover : fill.clear,
          opacity: r.disabled ? 0.45 : isBusy ? 0.6 : 1,
          cursor: r.disabled ? 'default' : 'pointer'
        }}
        // The overlay never takes focus from the editor on a mouse press (as every card button).
        onMouseDown={(e) => e.preventDefault()}
        onPointerMove={() => {
          const cur = navRef.current
          const next = hover(cur, items, r.id, inSub)
          const withSub = !inSub && r.sub?.length && !r.disabled && next.sub?.parent !== r.id ? { ...next, sub: { parent: r.id, active: -1 } } : next
          if (withSub !== cur) setNav(withSub)
        }}
        onClick={(e) => {
          e.stopPropagation()
          if (r.disabled) return
          if (r.sub?.length && !inSub) {
            setNav({ ...nav, active: i, sub: { parent: r.id, active: 0 } })
            return
          }
          activate(inSub && parent ? [parent.id, r.id] : [r.id], e.detail)
        }}
      >
        <span aria-hidden className="grid shrink-0 place-items-center" style={{ width: 16, color: color.label }}>
          {Icon && <Icon size={15} strokeWidth={1.7} />}
        </span>
        <span className="min-w-0 flex-1 truncate">{r.label}</span>
        {r.key && <Keycap k={r.key} size="sm" />}
        {r.sub?.length ? <ChevronRight aria-hidden size={14} strokeWidth={1.7} style={{ color: color.label }} /> : null}
      </button>
    )
  }

  const list = (rows: MenuItem[], inSub: boolean, parent?: MenuItem): ReactNode =>
    rows.map((r, i) => (
      <div key={r.id}>
        {i > 0 && r.section !== rows[i - 1].section && <div role="separator" style={{ height: 1, margin: `${(DIVIDER - 1) / 2}px 4px`, background: surface.border }} />}
        {row(r, i, inSub, parent)}
      </div>
    ))

  const subParent = nav.sub ? shown.find((r) => r.id === nav.sub!.parent) : undefined
  const subTop = (() => {
    if (!subParent) return 0
    const i = shown.indexOf(subParent)
    return panelHeight(shown.slice(0, i + 1), filtering) - PAD - ROW_H - PAD
  })()

  const sheet = { background: surface.sheet, borderRadius: radius2.row, boxShadow: `${elevation.overlay}, inset 0 0 0 1px ${surface.border}` }
  const menu = open && (inline || pos) && (
    <motion.div
      ref={panel}
      data-hit
      role="menu"
      tabIndex={-1}
      aria-label={MENU_COPY.trigger}
      data-lesson-menu-panel={t.where}
      className={inline ? 'absolute z-50 outline-none' : 'fixed outline-none'}
      style={{
        ...(inline ? { top: 32, [align]: 0 } : { left: pos!.x, top: pos!.y, zIndex: 2147483000 }),
        width: W,
        padding: PAD,
        color: color.text,
        transformOrigin: open.at ? 'top left' : align === 'right' ? 'top right' : 'top left',
        ...sheet
      }}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -2 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      transition={OPEN}
      onKeyDown={onKey}
      onClick={stop}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {filtering && (
        <div data-menu-filter className="flex items-center" style={{ height: FILTER_H - 4, gap: 8, padding: '0 8px', marginBottom: 4, borderBottom: `1px solid ${surface.border}`, fontSize: type2.sm }}>
          <Search aria-hidden size={14} strokeWidth={1.7} style={{ color: color.label }} />
          <span aria-live="polite" className="min-w-0 flex-1 truncate">
            {nav.filter}
          </span>
        </div>
      )}
      <div data-menu-top>
        {shown.length ? (
          list(shown, false)
        ) : (
          <div className="flex items-center" style={{ height: ROW_H, padding: '0 8px', fontSize: type2.sm, color: color.label }}>
            {MENU_COPY.noMatch}
          </div>
        )}
      </div>
      {subParent?.sub?.length ? (
        <motion.div
          data-hit
          data-menu-sub={subParent.id}
          role="menu"
          aria-label={subParent.label}
          className="absolute"
          style={{ top: subTop, ...(subLeft ? { right: W - 2 } : { left: W - 2 }), width: SUB_W, padding: PAD, ...sheet }}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          transition={OPEN}
        >
          {list(subParent.sub, true, subParent)}
        </motion.div>
      ) : null}
    </motion.div>
  )

  return (
    <span ref={root} data-lesson-menu={t.where} className="relative inline-flex shrink-0" onClick={stop} onKeyDown={onKey}>
      <button
        ref={trigger}
        type="button"
        data-hit
        data-lesson-menu-trigger
        aria-label={`${MENU_COPY.trigger}: ${t.title}`}
        aria-haspopup="menu"
        aria-expanded={!!open}
        title={MENU_COPY.trigger}
        className="mg-press grid cursor-pointer place-items-center outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
        style={{ width: 28, height: 28, borderRadius: radius2.control, color: color.label, background: open ? surface.rowHover : fill.clear, border: 0, padding: 0, outlineColor: color.text }}
        onClick={(e) => {
          e.stopPropagation()
          if (open) close()
          else show()
        }}
      >
        <MoreHorizontal aria-hidden size={16} strokeWidth={1.8} />
      </button>
      {menu && (inline ? menu : createPortal(menu, document.body))}
      {line && !open && (
        <span role="status" className="absolute right-0 whitespace-nowrap" style={{ top: 32, fontSize: type2.xs, color: color.label }}>
          {line}
        </span>
      )}
    </span>
  )
}

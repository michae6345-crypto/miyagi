/**
 * Feature: library. The lesson "..." menu (Nov 28), one component for every lesson card: Library rows and the preview,
 * Home's continue card, Progress's Continue, and the lesson panel's header. Logic in menuModel.ts.
 *
 * Neutral chrome only (no pastel, never the primary): a quiet "..." button and a small popover of rows. Reset, End
 * lesson and Remove are two taps, as the cards' TwoTap: the first tap arms the row ("Start over from step 1?", "Tap to
 * end"), the second acts; it disarms after ARM_MS, and one double-click never does both (menuOptions tapOutcome).
 * Keyboard: the trigger is a real button (Enter / Space opens), the rows take focus, arrows move between them, Esc
 * closes and returns focus. Every interactive part carries data-hit (the overlay's click-through).
 * A click on the menu never reaches the card under it (a row opens its preview on click).
 */
import { motion } from 'motion/react'
import { MoreHorizontal } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import { useCapability } from '../../core/lesson'
import { color, fill, radius2, shadows, surface, type2 } from '../../core/theme'
import { fade } from '../../core/ui/motion'
import { capsFrom, changeLesson, endLesson, MENU_COPY, menuOptions, outcomeLine, removeLesson, resetLesson, tapOutcome, type MenuOption, type MenuTarget } from './menuModel'
import { primeCaps, useLibrary } from './store'

/** How long an armed row waits for its second tap (the cards' TwoTap uses the same). */
const ARM_MS = 10_000
const W = 220

const LABEL: Record<MenuOption, string> = { reset: MENU_COPY.reset, change: MENU_COPY.change, end: MENU_COPY.end, remove: MENU_COPY.remove }
const ARMED: Partial<Record<MenuOption, string>> = { reset: MENU_COPY.resetArmed, end: MENU_COPY.endArmed, remove: MENU_COPY.removeArmed }

const stop = (e: SyntheticEvent): void => e.stopPropagation()

/** The caps the menu needs: main's library:caps (asked once) or this window's engine.hello. */
function useMenuCaps(): { reset: boolean; remove: boolean } {
  const lib = useLibrary((s) => s.caps)
  const reset = useCapability('library.reset')
  const remove = useCapability('library.remove')
  useEffect(() => primeCaps(), [])
  return capsFrom(lib, (t) => (t === 'library.reset' ? reset : t === 'library.remove' ? remove : false))
}

/** `align`: which edge of the trigger the popover lines up with. */
export function LessonMenu({ target, align = 'right' }: { target: MenuTarget; align?: 'left' | 'right' }): ReactNode {
  const caps = useMenuCaps()
  const options = menuOptions(target, caps)
  const [open, setOpen] = useState(false)
  const [armed, setArmed] = useState<MenuOption | undefined>()
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState<string | undefined>()
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  /** When the armed row got its first tap (a second tap too soon after it is the same double-click). */
  const armedAt = useRef(0)

  const close = (refocus = false): void => {
    setOpen(false)
    setArmed(undefined)
    if (refocus) trigger.current?.focus({ preventScroll: true })
  }

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Node) || !root.current?.contains(e.target)) close()
    }
    addEventListener('pointerdown', onDown, true)
    return () => removeEventListener('pointerdown', onDown, true)
  }, [open])

  // An armed row disarms on its own.
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(undefined), ARM_MS)
    return () => clearTimeout(t)
  }, [armed])

  // Focus the first row on open (keyboard users land inside the menu).
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [open])

  if (!options.length) return null

  const act = async (o: MenuOption, detail?: number): Promise<void> => {
    if (busy) return
    const now = Date.now()
    const tap = tapOutcome(o, armed, armedAt.current, now, detail)
    if (tap === 'ignore') return // one double-click is not two decisions
    if (tap === 'arm') {
      armedAt.current = now
      setArmed(o)
      setLine(undefined)
      return
    }
    if (o === 'change') {
      close()
      changeLesson()
      return
    }
    if (o === 'end') {
      close()
      endLesson(target)
      return
    }
    setBusy(true)
    const out = await (o === 'reset' ? resetLesson(target, caps) : removeLesson(target, caps))
    setBusy(false)
    setLine(outcomeLine(out))
    if (out === 'ok') close()
    else setArmed(undefined)
  }

  const onKey = (e: ReactKeyboardEvent): void => {
    e.stopPropagation() // the page's own Esc / Enter (the preview closes on Esc) never sees the menu's keys
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const next = rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]
    next?.focus({ preventScroll: true })
  }

  return (
    <span ref={root} data-lesson-menu={target.where} className="relative inline-flex shrink-0" onClick={stop} onKeyDown={onKey}>
      <button
        ref={trigger}
        type="button"
        data-hit
        data-lesson-menu-trigger
        aria-label={`${MENU_COPY.trigger}: ${target.title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={MENU_COPY.trigger}
        className="mg-press grid cursor-pointer place-items-center outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
        style={{ width: 28, height: 28, borderRadius: radius2.control, color: color.label, background: fill.clear, border: 0, padding: 0, outlineColor: color.text }}
        onClick={(e) => {
          e.stopPropagation()
          setLine(undefined)
          if (open) close()
          else setOpen(true)
        }}
      >
        <MoreHorizontal aria-hidden size={16} strokeWidth={1.8} />
      </button>
      {open && (
        <motion.div
          data-hit
          role="menu"
          aria-label={MENU_COPY.trigger}
          className="absolute z-50"
          style={{
            top: 32,
            [align]: 0,
            width: W,
            padding: 5,
            borderRadius: radius2.row,
            background: surface.sheet,
            boxShadow: `${shadows.card}, inset 0 0 0 1px ${surface.border}`
          }}
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={fade.tint}
        >
          {options.map((o) => {
            const on = armed === o
            return (
              <button
                key={o}
                type="button"
                role="menuitem"
                data-hit
                data-lesson-menu-item={o}
                data-armed={on || undefined}
                aria-busy={(on && busy) || undefined}
                className="mg-press flex w-full cursor-pointer items-center text-left outline-offset-0 hover:bg-[var(--s-row-hover)] focus-visible:outline-2 focus-visible:outline-solid"
                style={{
                  minHeight: 30,
                  padding: '0 9px',
                  border: 0,
                  borderRadius: radius2.keycap,
                  fontSize: type2.sm,
                  fontWeight: on ? 600 : 400,
                  color: color.text,
                  background: on ? surface.rowHover : fill.clear,
                  outlineColor: color.text
                }}
                // The overlay never takes focus from the editor on a mouse press (as every card button).
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  void act(o, e.detail)
                }}
              >
                {on ? (ARMED[o] ?? LABEL[o]) : LABEL[o]}
              </button>
            )
          })}
        </motion.div>
      )}
      {line && !open && (
        <span role="status" className="absolute right-0 whitespace-nowrap" style={{ top: 32, fontSize: type2.xs, color: color.label }}>
          {line}
        </span>
      )}
    </span>
  )
}

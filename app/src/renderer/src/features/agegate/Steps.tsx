/**
 * Feature: agegate. The three screens of the age step (AgeFirst.tsx runs them, before the sign-in):
 *
 *   Birthday   "When's your birthday?" with month, day and year pickers. Neutral (COPPA-style): nothing picked at the
 *              start, no default year, no hint of an age that matters, no "I'm over 13" box. Continue stays off until
 *              the three make a real day that isn't in the future. "By continuing you agree to the Terms and Privacy".
 *              A date under 13 asks once first (MIC-185): "You were born in 2016?" Yes / Change it. One wrong year
 *              would otherwise save a block until a 13th birthday that may be years off. Only Yes goes on (AgeFirst
 *              saves the block); Change it (or Esc) goes back to the pickers as they were, nothing saved. 13 and up
 *              never see it. The rule itself is unchanged (age.ts decide).
 *   Guardian   13 to 17: "Ask a parent or guardian to read the Terms and Privacy with you." and the box "My parent or
 *              guardian agrees", which starts unchecked and must be checked to continue. Back.
 *   Blocked    under 13 (Blocked.tsx): "miyagi is for people 13 and up" and one kind line. Final: nothing sent, no
 *              way past it; Quit miyagi, and Delete my account when signed in.
 *
 * The picked date lives only in Birthday's own state (gone when it unmounts): it is never stored, sent or logged;
 * only the result leaves (AgeFirst → store.saveAge). Neutral chrome only (BRAND.md): white primary, no hue.
 */
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { color, font, radius2, spring, surface, type2 } from '../../core/theme'
import { fade } from '../../core/ui/motion'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { MiyagiMark } from '../../core/ui/Mark'
import { TextLink } from '../account/ui'
import { openLegal } from '../auth/store'
import { MARK_ID } from '../onboarding/Intro'
import { daysIn, decide, OLDEST, realDay, validBirth, type Birth, type Day } from './age'

export const COPY = {
  title: 'When’s your birthday?',
  line: 'miyagi doesn’t save your birthday.',
  future: 'That day hasn’t come yet.',
  notReal: 'That day isn’t on the calendar.',
  agree: { lead: 'By continuing you agree to the ', terms: 'Terms', and: ' and ', privacy: 'Privacy', end: '.' },
  guardianTitle: 'Before you sign in',
  guardianLead: 'Ask a parent or guardian to read the ',
  guardianEnd: ' with you.',
  guardianBox: 'My parent or guardian agrees',
  blockedTitle: 'miyagi is for people 13 and up',
  blockedLine: 'Thanks for stopping by. Keep being curious.',
  continue: 'Continue',
  back: 'Back',
  confirmTitle: (year: number) => `You were born in ${year}?`,
  confirmYes: 'Yes',
  confirmChange: 'Change it'
} as const

/** Where the birthday screen is: the pickers, or the one-step year check before an under-13 block (MIC-185). */
export type BirthdayPhase = 'pick' | 'confirm'
export type BirthdayEvent = { kind: 'submit'; pick: Partial<Birth> } | { kind: 'yes' } | { kind: 'change' }

/**
 * The birthday screen's steps, pure: → the next phase, and `done` (the date, for AgeFirst to decide on and save) only
 * when the step is through. Under 13 a submit only asks; nothing is done until Yes. Change it is done with nothing.
 */
export function birthdayStep(phase: BirthdayPhase, ev: BirthdayEvent, pick: Partial<Birth>, today: Day): { phase: BirthdayPhase; done?: Birth } {
  if (ev.kind === 'change') return { phase: 'pick' }
  if (ev.kind === 'yes') return phase === 'confirm' && validBirth(pick, today) ? { phase, done: pick as Birth } : { phase }
  if (!validBirth(ev.pick, today)) return { phase }
  return decide(ev.pick as Birth, today).kind === 'blocked' ? { phase: 'confirm' } : { phase, done: ev.pick as Birth }
}

/** The year check's two buttons (no hooks: Birthday holds the state). Yes, then Change it, side by side. */
export function ConfirmYear({ onYes, onChange }: { onYes: () => void; onChange: () => void }): ReactNode {
  return (
    <div data-age-confirm className="mt-[32px] flex w-full gap-[8px]">
      <span data-age-confirm-yes className="flex flex-1">
        <PrimaryButton size="lg" block label={COPY.confirmYes} onClick={onYes} />
      </span>
      <span data-age-confirm-change className="flex flex-1">
        <QuietButton size="lg" block label={COPY.confirmChange} onClick={onChange} />
      </span>
    </div>
  )
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const

/** The screens' shared frame: the bonsai (shared element), the title and its line, centered like the login. */
export function Frame({ title, line, children, footer }: { title: string; line?: ReactNode; children?: ReactNode; footer?: ReactNode }): ReactNode {
  return (
    <section aria-labelledby="age-title" className="absolute inset-0 flex flex-col items-center justify-center" style={{ padding: '40px 40px 28px' }}>
      <div className="flex w-full max-w-[380px] flex-col items-center">
        <motion.div layoutId={MARK_ID} transition={spring}>
          <MiyagiMark size={56} />
        </motion.div>
        <h1 id="age-title" className="m-0 mt-[20px] text-center" style={{ fontFamily: font.brand, fontSize: type2.xxl, lineHeight: '34px', fontWeight: 500, letterSpacing: '-0.4px', color: color.text }}>
          {title}
        </h1>
        {line && (
          <p className="m-0 mt-[8px] text-center" style={{ fontSize: type2.body, lineHeight: '22px', color: color.label }}>
            {line}
          </p>
        )}
        {children}
      </div>
      {footer && <div className="absolute bottom-[28px] left-0 right-0 flex flex-col items-center gap-[10px]">{footer}</div>}
    </section>
  )
}

function Agree(): ReactNode {
  return (
    <span data-age-agree style={{ fontSize: type2.xs, color: color.label }}>
      {COPY.agree.lead}
      <TextLink onClick={() => openLegal('terms')}>{COPY.agree.terms}</TextLink>
      {COPY.agree.and}
      <TextLink onClick={() => openLegal('privacy')}>{COPY.agree.privacy}</TextLink>
      {COPY.agree.end}
    </span>
  )
}

/**
 * One birthday picker: a button that opens a short list (Dec 6: the browser's own <select> list drew a gray Windows
 * menu with a blue highlight; this one looks like the rest of miyagi on every computer). A listbox, by the APG pattern:
 * Enter, Space or ↓ opens it; ↑ ↓ Home End move; Enter or Space picks; Esc or Tab closes; typing jumps ("2" → 2, "20"
 * → 20, "j" → January). The list grows from the button on the house spring and closes on a click outside.
 */
function Picker({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly { v: string; t: string }[] }): ReactNode {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const picked = options.findIndex((o) => o.v === value)
  const shown = picked >= 0 ? options[picked].t : label

  const show = (at = picked >= 0 ? picked : 0): void => {
    setActive(at)
    setOpen(true)
  }
  const choose = (i: number): void => {
    const o = options[i]
    if (o) onChange(o.v)
    setOpen(false)
  }
  // Keep the active option in view, and close on a click anywhere else.
  useEffect(() => {
    if (!open) return
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  /** Typing jumps to the first option that starts with what was typed in the last 700 ms. */
  const jump = (ch: string): void => {
    const now = Date.now()
    const text = (now - typed.current.at < 700 ? typed.current.text : '') + ch.toLowerCase()
    typed.current = { text, at: now }
    const i = options.findIndex((o) => o.t.toLowerCase().startsWith(text))
    if (i >= 0) open ? setActive(i) : choose(i)
  }
  const onKey = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const k = e.key
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault()
        show()
      } else if (k.length === 1 && /\S/.test(k)) jump(k)
      return
    }
    const last = options.length - 1
    if (k === 'ArrowDown') setActive((i) => Math.min(last, i + 1))
    else if (k === 'ArrowUp') setActive((i) => Math.max(0, i - 1))
    else if (k === 'Home') setActive(0)
    else if (k === 'End') setActive(last)
    else if (k === 'PageDown') setActive((i) => Math.min(last, i + 6))
    else if (k === 'PageUp') setActive((i) => Math.max(0, i - 6))
    else if (k === 'Enter' || k === ' ') choose(active)
    else if (k === 'Escape') setOpen(false)
    else if (k === 'Tab') return setOpen(false)
    else if (k.length === 1 && /\S/.test(k)) return jump(k)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div ref={box} className="relative flex min-w-0 flex-1">
      <button
        type="button"
        data-age-pick={label.toLowerCase()}
        aria-label={value ? `${label}, ${shown}` : label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        className="flex h-[44px] w-full min-w-0 cursor-pointer items-center justify-between gap-[6px] pl-[14px] pr-[12px] text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ borderRadius: radius2.row, background: surface.well, border: 0, boxShadow: `inset 0 0 0 1px ${open ? color.label : surface.border}`, fontSize: type2.body, color: value ? color.text : color.label, fontFamily: font.ui, outlineColor: color.text, transition: 'box-shadow .12s' }}
      >
        <span className="truncate">{shown}</span>
        <motion.span aria-hidden className="flex shrink-0" animate={{ rotate: open ? 180 : 0 }} transition={spring} style={{ color: color.label }}>
          <ChevronDown size={14} strokeWidth={1.8} />
        </motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={label}
            className="absolute left-0 z-20 m-0 list-none overflow-y-auto p-[6px]"
            style={{ top: 50, minWidth: '100%', maxHeight: 264, borderRadius: radius2.card, background: surface.sheet, boxShadow: `${surface.shadow}, inset 0 0 0 1px ${surface.border}`, transformOrigin: '50% 0%', scrollbarWidth: 'thin', scrollbarColor: `${color.faint} transparent` }}
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { ...spring, opacity: fade.in } }}
            exit={{ opacity: 0, transition: fade.out }}
          >
            {options.map((o, i) => {
              const on = o.v === value
              return (
                <li
                  key={o.v}
                  id={`${id}-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={on}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  className="flex cursor-pointer items-center justify-between gap-[10px] whitespace-nowrap"
                  style={{ height: 34, padding: '0 10px', borderRadius: radius2.control, fontSize: type2.body, color: color.text, background: i === active ? surface.rowHover : 'transparent', fontWeight: on ? 600 : 400 }}
                >
                  {o.t}
                  {on && <Check aria-hidden size={14} strokeWidth={2.4} style={{ color: color.text }} />}
                </li>
              )
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}

const num = (s: string): number | undefined => (s === '' ? undefined : Number(s))

/** Birthday: month, day, year. onDone gets the date only to decide; AgeFirst never keeps it. */
export function Birthday({ today, onDone }: { today: Day; onDone: (b: Birth) => void }): ReactNode {
  const [m, setM] = useState('')
  const [d, setD] = useState('')
  const [y, setY] = useState('')
  const [phase, setPhase] = useState<BirthdayPhase>('pick')
  const pick = { y: num(y), m: num(m), d: num(d) }
  const full = pick.y !== undefined && pick.m !== undefined && pick.d !== undefined
  const ok = validBirth(pick, today)
  const why = full && !ok ? (realDay(pick) ? COPY.future : COPY.notReal) : undefined

  const months = useMemo(() => MONTHS.map((t, i) => ({ v: String(i + 1), t })), [])
  // Days follow the month (and Feb 29 the year) once they are picked; until then all 31, so no order is forced.
  const dayCount = pick.m ? daysIn(pick.y ?? 2000, pick.m) : 31
  const days = useMemo(() => Array.from({ length: 31 }, (_, i) => ({ v: String(i + 1), t: String(i + 1) })).slice(0, Math.max(dayCount, num(d) ?? 0)), [dayCount, d])
  // Newest first, no year chosen for them (no default year).
  const years = useMemo(() => Array.from({ length: OLDEST + 1 }, (_, i) => String(today.y - i)).map((v) => ({ v, t: v })), [today.y])

  const step = (ev: BirthdayEvent): void => {
    const r = birthdayStep(phase, ev, pick, today)
    if (r.done) return onDone(r.done)
    if (r.phase !== phase) setPhase(r.phase)
  }

  // The year check: Yes takes focus (Change it is a Tab or Esc away); back on the pickers, the year does.
  const asked = useRef(false)
  useEffect(() => {
    if (phase === 'confirm') {
      asked.current = true
      document.querySelector<HTMLElement>('[data-age-confirm-yes] button')?.focus({ preventScroll: true })
      return
    }
    if (asked.current) document.querySelector<HTMLElement>('[data-age-pick="year"]')?.focus({ preventScroll: true })
  }, [phase])
  // Esc on the year check is Change it (before AgeFirst's Esc, which would clear the pickers).
  useEffect(() => {
    if (phase !== 'confirm') return
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      setPhase('pick')
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [phase])

  if (phase === 'confirm' && pick.y !== undefined)
    return (
      <Frame title={COPY.confirmTitle(pick.y)} footer={<Agree />}>
        <ConfirmYear onYes={() => step({ kind: 'yes' })} onChange={() => step({ kind: 'change' })} />
      </Frame>
    )

  return (
    <Frame title={COPY.title} line={COPY.line} footer={<Agree />}>
      <form
        className="mt-[32px] flex w-full flex-col items-center gap-[14px]"
        onSubmit={(e) => {
          e.preventDefault()
          step({ kind: 'submit', pick })
        }}
      >
        <div data-age-pickers className="flex w-full gap-[8px]">
          <Picker label="Month" value={m} onChange={setM} options={months} />
          <span className="flex w-[84px] shrink-0">
            <Picker label="Day" value={d} onChange={setD} options={days} />
          </span>
          <span className="flex w-[104px] shrink-0">
            <Picker label="Year" value={y} onChange={setY} options={years} />
          </span>
        </div>
        <span data-age-why aria-live="polite" className="min-h-[18px]" style={{ fontSize: type2.sm, color: color.text }}>
          {why ?? ''}
        </span>
        <span data-age-continue={ok ? 'on' : 'off'} className="w-full">
          <PrimaryButton size="lg" block label={COPY.continue} disabled={!ok} onClick={() => step({ kind: 'submit', pick })} />
        </span>
      </form>
    </Frame>
  )
}

/** 13 to 17: the parent or guardian step. The box starts unchecked. */
export function Guardian({ onDone, onBack }: { onDone: () => void; onBack: () => void }): ReactNode {
  const [agreed, setAgreed] = useState(false)
  const id = useId()
  return (
    <Frame
      title={COPY.guardianTitle}
      line={
        <>
          {COPY.guardianLead}
          <TextLink onClick={() => openLegal('terms')}>Terms</TextLink> and <TextLink onClick={() => openLegal('privacy')}>Privacy</TextLink>
          {COPY.guardianEnd}
        </>
      }
      footer={
        <>
          <span style={{ fontSize: type2.sm, color: color.label }}>
            <TextLink weight={500} onClick={onBack}>
              {COPY.back}
            </TextLink>
          </span>
          <Agree />
        </>
      }
    >
      <div className="mt-[28px] flex w-full flex-col items-center gap-[18px]">
        <label htmlFor={id} data-age-guardian className="flex min-h-[44px] w-full cursor-pointer items-center gap-[12px] px-[16px]" style={{ borderRadius: radius2.row, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, fontSize: type2.body, color: color.text }}>
          <input id={id} type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ width: 18, height: 18, margin: 0, accentColor: color.accent }} />
          {COPY.guardianBox}
        </label>
        <span data-age-continue={agreed ? 'on' : 'off'} className="w-full">
          <PrimaryButton size="lg" block label={COPY.continue} disabled={!agreed} onClick={() => agreed && onDone()} />
        </span>
      </div>
    </Frame>
  )
}

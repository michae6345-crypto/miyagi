/**
 * Feature: social. A chat with one friend (docs/SOCIAL.md sections 1 and 4), in the Friends page's place.
 *
 *   head      Back to Friends, the friend (initial, name, this week's steps), and a menu: Report, Block, Remove friend
 *   messages  oldest at the top, the newest in view; a day line between days. Yours on the right in the button ink
 *             (white on dark, ink on light), theirs on the left on the quiet fill. Text only: links stay text, never
 *             clickable. Hover one of theirs: Report this message.
 *   composer  Enter sends, Shift+Enter is a new line, at most 1000 characters (a count shows from 900). Send is the one
 *             primary. A message that failed says so under it, with Retry.
 *   report    an inline panel under the head: a reason, an optional note, "Also block", Send report. Never a popup.
 */
import { ArrowUp, ChevronLeft, Ellipsis, Flag, RotateCcw, UserMinus, UserX } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { Toggle } from '../../core/ui/controls'
import { MAX_TEXT, msgTime, steps, type Message, type ReportReason } from './model'
import { Avatar, Note } from './parts'
import { block, closeChat, remove, report, send, useSocial } from './store'

const COL = 760

export function Chat({ id }: { id: string }): ReactNode {
  const friend = useSocial((s) => s.friends.friends.find((f) => f.id === id))
  const messages = useSocial((s) => s.messages)
  const note = useSocial((s) => s.note)
  const [menu, setMenu] = useState(false)
  const [reporting, setReporting] = useState<{ messageId?: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // Keep the newest message in view as messages arrive.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (menu) setMenu(false)
      else if (reporting) setReporting(null)
      else closeChat()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [menu, reporting])
  if (!friend) return null
  const col = {
    maxWidth: COL,
    marginInline: 'auto',
    paddingInline: 'var(--v4-gutter, 40px)',
    width: '100%'
  } as const
  return (
    <div data-social-chat={id} data-v4-frame className="mg-v4-frame flex h-full min-h-0 flex-col">
      <header className="shrink-0" style={{ ...col, paddingTop: 32 }}>
        <div className="flex items-center gap-[12px]" style={{ minHeight: 44 }}>
          <QuietButton label="Friends" icon={ChevronLeft} onClick={closeChat} />
          <Avatar bon={friend.bon} size={44} mood={friend.week ? 'happy' : 'calm'} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate" style={{ ...v4type.h2, color: color.text }}>
              {friend.name}
            </span>
            <span style={{ ...v4type.meta, color: color.label }}>{friend.week ? `${steps(friend.week)} this week` : 'Not yet this week'}</span>
          </span>
          <span className="relative ml-auto">
            <button
              type="button"
              aria-label="More"
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
              className="mg-v4-link grid cursor-pointer place-items-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                color: color.label,
                outlineColor: color.text,
                background: menu ? v4c.active : undefined
              }}
            >
              <Ellipsis size={18} strokeWidth={1.8} />
            </button>
            {menu && (
              <div
                role="menu"
                data-social-chat-menu
                className="absolute right-0 z-10 flex flex-col"
                style={{
                  top: 38,
                  width: 200,
                  padding: 4,
                  borderRadius: 10,
                  background: v4c.card,
                  boxShadow: v4c.e2
                }}
              >
                <MenuItem icon={<Flag size={14} strokeWidth={1.8} />} label="Report" onClick={() => (setMenu(false), setReporting({}))} />
                <MenuItem icon={<UserX size={14} strokeWidth={1.8} />} label={`Block ${friend.name}`} onClick={() => (setMenu(false), void block(id))} />
                <MenuItem icon={<UserMinus size={14} strokeWidth={1.8} />} label="Remove friend" onClick={() => (setMenu(false), void remove(id))} />
              </div>
            )}
          </span>
        </div>
        {reporting && <ReportPanel id={id} name={friend.name} messageId={reporting.messageId} onDone={() => setReporting(null)} />}
        <div style={{ height: 1, background: v4c.hair, marginTop: 14 }} />
      </header>
      <div
        ref={scroller}
        data-social-messages
        className="min-h-0 flex-1 overflow-y-auto"
        style={{
          scrollbarWidth: 'thin',
          scrollbarColor: `${v4c.track} transparent`
        }}
      >
        <div className="flex flex-col" style={{ ...col, paddingTop: 16, paddingBottom: 16, gap: 4 }}>
          {messages.length === 0 && (
            <p className="m-0 text-center" style={{ ...v4type.body, color: color.label, padding: '48px 0' }}>
              Say hi to {friend.name}.
            </p>
          )}
          {messages.map((m, i) => (
            <Bubble key={m.id} m={m} prev={messages[i - 1]} onReport={() => setReporting({ messageId: m.id })} />
          ))}
        </div>
      </div>
      <Composer name={friend.name} />
      {note && !reporting && (
        <div className="shrink-0" style={{ ...col, paddingBottom: 8, marginTop: -6 }}>
          <Note text={note.text} ok={note.ok} />
        </div>
      )}
    </div>
  )
}

function MenuItem({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="mg-v4-row mg-v4-row-btn flex cursor-pointer items-center gap-[10px] text-left"
      style={{
        ...v4type.body,
        height: 32,
        padding: '0 10px',
        borderRadius: 6,
        color: color.text
      }}
    >
      <span aria-hidden style={{ color: color.label, display: 'flex' }}>
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </button>
  )
}

const dayOf = (at: number): string => new Date(at * 1000).toDateString()

function Bubble({ m, prev, onReport }: { m: Message; prev?: Message; onReport: () => void }): ReactNode {
  const mine = m.from === 'me'
  const now = Date.now()
  const newDay = !prev || dayOf(prev.at) !== dayOf(m.at)
  const gap = !prev || prev.from !== m.from || m.at - prev.at > 600
  return (
    <>
      {newDay && (
        <div
          className="text-center"
          style={{
            ...v4type.meta,
            fontSize: 12,
            color: color.faint,
            margin: '14px 0 6px'
          }}
        >
          {msgTime(m.at, now).includes(':') ? 'Today' : msgTime(m.at, now)}
        </div>
      )}
      <div
        data-social-message={m.from}
        className={`group flex items-end gap-[8px] ${mine ? 'flex-row-reverse' : ''}`}
        style={{ marginTop: gap && !newDay ? 10 : 0 }}
      >
        <div
          className="whitespace-pre-wrap break-words"
          style={{
            ...v4type.body,
            maxWidth: '72%',
            padding: '8px 12px',
            borderRadius: 14,
            background: mine ? color.accent : v4c.fill2,
            color: mine ? color.onAccent : color.text,
            borderBottomRightRadius: mine ? 4 : 14,
            borderBottomLeftRadius: mine ? 14 : 4,
            opacity: m.pending ? 0.6 : 1,
            userSelect: 'text'
          }}
        >
          {m.text}
        </div>
        <span
          className="flex shrink-0 items-center gap-[8px]"
          style={{
            ...v4type.meta,
            fontSize: 11.5,
            color: color.faint,
            paddingBottom: 4
          }}
        >
          {m.failed ? (
            <button type="button" onClick={() => void retry(m)} className="inline-flex cursor-pointer items-center gap-[4px]" style={{ color: color.text }}>
              Not sent <RotateCcw aria-hidden size={12} strokeWidth={1.8} /> Retry
            </button>
          ) : m.pending ? (
            'Sending'
          ) : (
            new Date(m.at * 1000).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })
          )}
          {!mine && (
            <button
              type="button"
              onClick={onReport}
              aria-label="Report this message"
              className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
              style={{ color: color.label }}
            >
              Report
            </button>
          )}
        </span>
      </div>
    </>
  )
}

async function retry(m: Message): Promise<void> {
  useSocial.setState((s) => ({
    messages: s.messages.filter((x) => x.id !== m.id)
  }))
  await send(m.text)
}

function Composer({ name }: { name: string }): ReactNode {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  // Grow with the text up to five lines.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 5 * 20 + 18)}px`
  }, [text])
  const over = text.length > MAX_TEXT
  const go = (): void => {
    if (!text.trim() || over) return
    const t = text
    setText('')
    void send(t)
  }
  return (
    <div
      className="shrink-0"
      style={{
        maxWidth: COL,
        marginInline: 'auto',
        width: '100%',
        paddingInline: 'var(--v4-gutter, 40px)',
        paddingBottom: 20
      }}
    >
      <div
        className="flex items-end gap-[8px]"
        style={{
          padding: 6,
          paddingLeft: 12,
          borderRadius: 14,
          background: v4c.card,
          boxShadow: v4c.e2
        }}
      >
        <textarea
          ref={ref}
          data-social-composer
          rows={1}
          value={text}
          aria-label={`Message ${name}`}
          placeholder={`Message ${name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              go()
            }
          }}
          className="min-w-0 flex-1 resize-none bg-transparent outline-none"
          style={{
            ...v4type.body,
            padding: '8px 0',
            color: color.text,
            maxHeight: 118
          }}
        />
        {text.length > MAX_TEXT - 100 && (
          <span
            style={{
              ...v4type.meta,
              fontSize: 12,
              color: over ? color.text : color.faint,
              paddingBottom: 10
            }}
          >
            {MAX_TEXT - text.length}
          </span>
        )}
        <PrimaryButton label="Send" icon={ArrowUp} disabled={!text.trim() || over} onClick={go} />
      </div>
    </div>
  )
}

const REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Something else' }
]

function ReportPanel({ id, name, messageId, onDone }: { id: string; name: string; messageId?: number; onDone: () => void }): ReactNode {
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [note, setNote] = useState('')
  const [alsoBlock, setAlsoBlock] = useState(true)
  const [sent, setSent] = useState<'no' | 'busy' | 'yes' | 'failed'>('no')
  const submit = async (): Promise<void> => {
    if (!reason) return
    setSent('busy')
    const ok = await report(id, reason, note, messageId)
    setSent(ok ? 'yes' : 'failed')
    if (ok && alsoBlock) await block(id)
  }
  if (sent === 'yes')
    return (
      <div
        data-social-report="sent"
        style={{
          marginTop: 12,
          padding: 16,
          borderRadius: 12,
          background: v4c.card,
          boxShadow: v4c.e2
        }}
      >
        <p className="m-0" style={{ ...v4type.row, color: color.text }}>
          Thanks. We’ll look at it.
        </p>
        <div style={{ marginTop: 10 }}>
          <QuietButton label="Done" onClick={onDone} />
        </div>
      </div>
    )
  return (
    <div
      data-social-report="form"
      style={{
        marginTop: 12,
        padding: 16,
        borderRadius: 12,
        background: v4c.card,
        boxShadow: v4c.e2
      }}
    >
      <p className="m-0" style={{ ...v4type.row, color: color.text }}>
        {messageId ? 'Report this message' : `Report ${name}`}
      </p>
      <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-[6px]" style={{ marginTop: 12 }}>
        {REASONS.map((r) => (
          <button
            key={r.value}
            type="button"
            role="radio"
            aria-checked={reason === r.value}
            onClick={() => setReason(r.value)}
            className="cursor-pointer"
            style={{
              ...v4type.meta,
              height: 30,
              padding: '0 12px',
              borderRadius: 8,
              color: color.text,
              background: reason === r.value ? v4c.active : 'transparent',
              boxShadow: `inset 0 0 0 1px ${reason === r.value ? color.text : v4c.hair2}`
            }}
          >
            {r.label}
          </button>
        ))}
      </div>
      <textarea
        aria-label="Anything else (optional)"
        placeholder="Anything else (optional)"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        className="w-full resize-none outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
        style={{
          ...v4type.body,
          marginTop: 10,
          padding: '8px 10px',
          borderRadius: 8,
          background: 'transparent',
          color: color.text,
          boxShadow: `inset 0 0 0 1px ${v4c.hair2}`,
          outlineColor: color.text
        }}
      />
      <div className="flex items-center gap-[10px]" style={{ marginTop: 6 }}>
        <Toggle on={alsoBlock} onChange={setAlsoBlock} label={`Also block ${name}`} />
        <span style={{ ...v4type.meta, color: color.text }}>Also block {name}</span>
        <span className="ml-auto flex items-center gap-[6px]">
          <QuietButton label="Cancel" onClick={onDone} />
          <PrimaryButton label="Send report" busy={sent === 'busy'} disabled={!reason} onClick={() => void submit()} />
        </span>
      </div>
      {sent === 'failed' && <Note text="That didn’t go through. Try again." />}
    </div>
  )
}

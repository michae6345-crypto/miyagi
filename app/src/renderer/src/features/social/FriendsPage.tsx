/**
 * Feature: social. The Friends page (docs/SOCIAL.md section 1), v4 like Library and Progress. Every person is their bon,
 * all in one shared color, and the words are few (founder, Dec 6).
 *
 *   Requests   people who entered your code: Accept, or Decline (silent: they only ever see "Requested")
 *   Friends    their bon, name, last message, and a pill of this week's steps in their color; an ink dot for unread
 *   Sent       requests you sent, with Cancel
 *   rail       Add a friend (paste a code; the page's one primary), your card (your bon on its color, your code, Copy
 *              code, New code), and what friends can and can't see
 * A friend's row opens the chat in place (Chat.tsx); the top bar's crumb says whose.
 */
import { Check, Copy, RefreshCw, UserPlus, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { CARD, Empty, ListRow, PageFrame, PageHeader, RowMeta, RowName, Rows, Section, setCrumbs, TwoCol } from '../shell/ui'
import { Chat } from './Chat'
import { readCode, showCode, steps, type ChatSummary, type Friend, type Pending } from './model'
import { Avatar, BonOnly, Gate, Note, useMyBon } from './parts'
import { accept, addFriend, clearNote, loadSocial, newCode, openChat, remove, say, useSocial, watchList } from './store'

export function FriendsPage({ active = true }: { active?: boolean }): ReactNode {
  const avail = useSocial((s) => s.avail)
  const open = useSocial((s) => s.open)
  const name = useSocial((s) => (s.open ? s.friends.friends.find((f) => f.id === s.open)?.name : undefined))
  useMyBon()
  useEffect(() => {
    if (!active) return
    void loadSocial()
    watchList(true)
    return () => watchList(false)
  }, [active])
  useEffect(() => {
    if (!open || !name) return
    setCrumbs('friends', [name])
    return () => setCrumbs('friends', null)
  }, [open, name])

  if (avail === 'signin' || avail === 'off')
    return (
      <PageFrame data={{ 'data-social-friends': avail }}>
        <PageHeader title="Friends" />
        <Gate avail={avail} what="friends" />
      </PageFrame>
    )
  if (open) return <Chat id={open} />
  return (
    <PageFrame data={{ 'data-social-friends': 'list' }}>
      <PageHeader title="Friends" />
      <TwoCol main={<Lists />} rail={<AddRail />} />
    </PageFrame>
  )
}

/** This week's steps, short. */
export function WeekPill({ week }: { week: number }): ReactNode {
  return (
    <span
      className="shrink-0 whitespace-nowrap"
      style={{
        ...v4type.meta,
        fontWeight: week ? 650 : 400,
        color: week ? color.text : color.faint
      }}
    >
      {steps(week)}
    </span>
  )
}

function Lists(): ReactNode {
  const { friends, incoming, outgoing } = useSocial((s) => s.friends)
  const chats = useSocial((s) => s.chats)
  const loaded = useSocial((s) => s.avail === 'ready')
  const mine = useMyBon()
  if (loaded && !friends.length && !incoming.length && !outgoing.length)
    return <Empty mark={<Avatar bon={mine} size={64} mood="happy" />} title="No friends yet" line="Share your code to add one." />
  // Friends with a recent message first (newest first), then the rest by name.
  const byChat = new Map(chats.map((c, i) => [c.id, i]))
  const ordered = [...friends].sort((a, b) => (byChat.get(a.id) ?? 1e9) - (byChat.get(b.id) ?? 1e9) || a.name.localeCompare(b.name))
  return (
    <>
      {incoming.length > 0 && (
        <Section first title="Requests" count={incoming.length}>
          <Rows label="Friend requests">
            {incoming.map((p) => (
              <RequestRow key={p.id} p={p} />
            ))}
          </Rows>
        </Section>
      )}
      <Section first={!incoming.length} title="Friends" count={friends.length || undefined}>
        {friends.length ? (
          <>
            <Rows label="Friends">
              {ordered.map((f) => (
                <FriendRow key={f.id} f={f} chat={chats.find((c) => c.id === f.id)} />
              ))}
            </Rows>
          </>
        ) : (
          <p className="m-0" style={{ ...v4type.body, color: color.label }}>
            None yet.
          </p>
        )}
      </Section>
      {outgoing.length > 0 && (
        <Section title="Sent" count={outgoing.length}>
          <Rows label="Requests you sent">
            {outgoing.map((p) => (
              <ListRow key={p.id} data={{ 'data-social-sent': p.id }}>
                <Avatar bon={p.bon} />
                <RowName>{p.name}</RowName>
                <RowMeta style={{ marginLeft: 'auto' }}>Requested</RowMeta>
                <SmallAction label={`Cancel request to ${p.name}`} onClick={() => void remove(p.id)}>
                  Cancel
                </SmallAction>
              </ListRow>
            ))}
          </Rows>
        </Section>
      )}
    </>
  )
}

function RequestRow({ p }: { p: Pending }): ReactNode {
  return (
    <ListRow size="cover" data={{ 'data-social-request': p.id }}>
      <Avatar bon={p.bon} size={36} mood="curious" />
      <span className="flex min-w-0 flex-col">
        <RowName>{p.name}</RowName>
        <RowMeta>wants to be friends</RowMeta>
      </span>
      <span className="ml-auto flex items-center gap-[6px]">
        <QuietButton label="Accept" icon={Check} onClick={() => void accept(p.id)} />
        <SmallAction label={`Decline ${p.name}`} onClick={() => void remove(p.id)}>
          <X aria-hidden size={14} strokeWidth={1.8} />
        </SmallAction>
      </span>
    </ListRow>
  )
}

function FriendRow({ f, chat }: { f: Friend; chat?: ChatSummary }): ReactNode {
  const unread = chat?.unread ?? 0
  const preview = chat?.last ? `${chat.last.from === 'me' ? 'You: ' : ''}${chat.last.text.replace(/\s+/g, ' ')}` : ''
  return (
    <ListRow size="cover" onClick={() => void openChat(f.id)} label={`Message ${f.name}`} data={{ 'data-social-friend': f.id }}>
      <Avatar bon={f.bon} size={36} mood={f.week ? 'happy' : 'calm'} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-[8px]">
          <RowName style={{ fontWeight: unread ? 650 : undefined }}>{f.name}</RowName>
          {unread > 0 && (
            <span
              aria-label={`${unread} unread`}
              role="img"
              className="shrink-0"
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: color.text
              }}
            />
          )}
        </span>
        {preview && (
          <span className="min-w-0 truncate" style={{ ...v4type.meta, color: unread ? color.text : color.label }}>
            {preview}
          </span>
        )}
      </span>
      <span style={{ marginLeft: 12 }}>
        <WeekPill week={f.week} />
      </span>
    </ListRow>
  )
}

/** A quiet inline text button inside a row (chrome: neutral). */
function SmallAction({ children, onClick, label }: { children: ReactNode; onClick: () => void; label: string }): ReactNode {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="mg-v4-link inline-flex cursor-pointer items-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
      style={{
        ...v4type.meta,
        height: 28,
        padding: '0 8px',
        borderRadius: 6,
        color: color.label,
        outlineColor: color.text
      }}
    >
      {children}
    </button>
  )
}

// ---- the rail ----------------------------------------------------------------------------------------------------------

function AddRail(): ReactNode {
  const me = useSocial((s) => s.me)
  const note = useSocial((s) => s.note)
  const busy = useSocial((s) => s.busy === 'add')
  const mine = useMyBon()
  const [text, setText] = useState('')
  const code = readCode(text)
  const submit = async (): Promise<void> => {
    if (!code) return say(text.trim() ? 'Codes have 8 letters and numbers.' : 'Paste a code.')
    if (await addFriend(code)) setText('')
  }
  // Codes only for now: the site's invite page (/f/<code>) doesn't exist yet (docs/SOCIAL.md section 2).
  const copy = (): void => {
    if (!me) return
    void navigator.clipboard?.writeText(showCode(me.code)).then(
      () => say('Code copied.', true),
      () => say('Couldn’t copy. Select the code instead.')
    )
  }
  return (
    <>
      {me && (
        <section
          aria-label="Your code"
          data-social-me-card
          className="flex flex-col items-start"
          style={{
            ...CARD,
            marginTop: 26,
            padding: '18px 18px 16px',
            borderRadius: 18,
            color: color.text
          }}
        >
          <div className="flex w-full items-center gap-[12px]">
            <BonOnly level={mine.level} size={64} mood="happy" />
            <span className="flex min-w-0 flex-col">
              <span style={{ ...v4type.row, fontSize: 15 }}>{me.name}</span>
              <span style={{ ...v4type.meta, color: color.label }}>Your code</span>
            </span>
          </div>
          <span
            data-social-code
            style={{
              fontSize: 30,
              lineHeight: '36px',
              fontWeight: 700,
              letterSpacing: '0.06em',
              fontVariantNumeric: 'tabular-nums',
              marginTop: 10
            }}
          >
            {showCode(me.code)}
          </span>
          <span className="flex flex-wrap items-center gap-[6px]" style={{ marginTop: 10 }}>
            <InkButton onClick={copy} label="Copy code">
              <Copy aria-hidden size={14} strokeWidth={1.8} />
              Copy code
            </InkButton>
            <InkButton onClick={() => void newCode()} label="Make a new code (the old one stops working)" quiet>
              <RefreshCw aria-hidden size={13} strokeWidth={1.8} />
              New code
            </InkButton>
          </span>
        </section>
      )}
      <Section title="Add a friend">
        <form
          className="flex items-center gap-[8px]"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <input
            data-social-code-input
            aria-label="Friend's code"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              clearNote()
            }}
            placeholder="Friend’s code"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
            style={{
              ...v4type.body,
              height: 36,
              padding: '0 12px',
              borderRadius: 8,
              background: v4c.card,
              color: color.text,
              boxShadow: `inset 0 0 0 1px ${v4c.hair2}`,
              outlineColor: color.text
            }}
          />
          <PrimaryButton label="Add" icon={UserPlus} busy={busy} onClick={() => void submit()} />
        </form>
        {note && <Note text={note.text} ok={note.ok} />}
      </Section>
      <p className="m-0" style={{ ...v4type.meta, color: color.label, marginTop: 18 }}>
        Friends see your name, bon and steps. Never your email.
      </p>
    </>
  )
}

/** A small button on your card (chrome: neutral). */
function InkButton({ children, onClick, label, quiet = false }: { children: ReactNode; onClick: () => void; label: string; quiet?: boolean }): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className="mg-press inline-flex cursor-pointer items-center gap-[6px] outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid"
      style={{
        ...v4type.meta,
        fontWeight: 600,
        height: 32,
        padding: '0 12px',
        borderRadius: 9,
        color: color.text,
        background: quiet ? 'transparent' : v4c.fill2,
        outlineColor: color.text
      }}
    >
      {children}
    </button>
  )
}

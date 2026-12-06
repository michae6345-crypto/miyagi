/**
 * Feature: social. The Friends page (docs/SOCIAL.md section 1), v4 like Library and Progress: the list on the left,
 * adding a friend in the rail. A friend's row opens the chat in place (Chat.tsx); the top bar's crumb says whose.
 *
 *   Requests   people who entered your code: Accept, or Decline (silent: they only ever see "Requested")
 *   Friends    name, their last message or "N steps this week", an ink dot for unread (no hue)
 *   Sent       requests you sent, with Cancel
 *   rail       Add a friend (paste a code or link; the page's one primary), Your code (Copy code, New code),
 *              and what friends can see
 */
import { Check, Copy, RefreshCw, UserPlus, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { MiyagiMark } from '../../core/ui/Mark'
import { Empty, ListRow, PageFrame, PageHeader, RowMeta, RowName, Rows, Section, setCrumbs, TwoCol } from '../shell/ui'
import { Chat } from './Chat'
import { readCode, showCode, steps, type ChatSummary, type Friend, type Pending } from './model'
import { Avatar, Gate, Note } from './parts'
import { accept, addFriend, clearNote, loadSocial, newCode, openChat, remove, say, useSocial, watchList } from './store'

export function FriendsPage({ active = true }: { active?: boolean }): ReactNode {
  const avail = useSocial((s) => s.avail)
  const open = useSocial((s) => s.open)
  const name = useSocial((s) => (s.open ? s.friends.friends.find((f) => f.id === s.open)?.name : undefined))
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
      <PageHeader title="Friends" lede="Learn alongside people you know. Only friends see your week." />
      <TwoCol main={<Lists />} rail={<AddRail />} />
    </PageFrame>
  )
}

function Lists(): ReactNode {
  const { friends, incoming, outgoing } = useSocial((s) => s.friends)
  const chats = useSocial((s) => s.chats)
  const loaded = useSocial((s) => s.avail === 'ready')
  if (loaded && !friends.length && !incoming.length && !outgoing.length)
    return (
      <Empty
        mark={<MiyagiMark size={28} />}
        title="No friends yet"
        line="Share your code with someone you learn with. When they add it, you’ll see each other’s week here."
      />
    )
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
          <Rows label="Friends">
            {ordered.map((f) => (
              <FriendRow key={f.id} f={f} chat={chats.find((c) => c.id === f.id)} />
            ))}
          </Rows>
        ) : (
          <p className="m-0" style={{ ...v4type.body, color: color.label }}>
            Once someone accepts, they show here.
          </p>
        )}
      </Section>
      {outgoing.length > 0 && (
        <Section title="Sent" count={outgoing.length}>
          <Rows label="Requests you sent">
            {outgoing.map((p) => (
              <ListRow key={p.id} data={{ 'data-social-sent': p.id }}>
                <Avatar initial={p.initial} />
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
      <Avatar initial={p.initial} />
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
      <Avatar initial={f.initial} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-[8px]">
          <RowName style={{ fontWeight: unread ? 650 : undefined }}>{f.name}</RowName>
          {unread > 0 && <span aria-label={`${unread} unread`} role="img" className="shrink-0" style={{ width: 7, height: 7, borderRadius: '50%', background: color.text }} />}
        </span>
        {preview && (
          <span className="min-w-0 truncate" style={{ ...v4type.meta, color: unread ? color.text : color.label }}>
            {preview}
          </span>
        )}
      </span>
      <RowMeta style={{ marginLeft: 12 }}>{f.week ? `${steps(f.week)} this week` : 'Not yet this week'}</RowMeta>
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
      style={{ ...v4type.meta, height: 28, padding: '0 8px', borderRadius: 6, color: color.label, outlineColor: color.text }}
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
  const [text, setText] = useState('')
  const code = readCode(text)
  const submit = async (): Promise<void> => {
    if (!code) return say(text.trim() ? 'That doesn’t look like a code. It has 8 letters and numbers.' : 'Paste a code or an invite link.')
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
      <Section first title="Add a friend">
        <form
          className="flex items-center gap-[8px]"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <input
            data-social-code-input
            aria-label="Friend's code or invite link"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              clearNote()
            }}
            placeholder="Paste a code or link"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 outline-offset-1 focus-visible:outline-2 focus-visible:outline-solid"
            style={{ ...v4type.body, height: 36, padding: '0 12px', borderRadius: 8, background: v4c.card, color: color.text, boxShadow: `inset 0 0 0 1px ${v4c.hair2}`, outlineColor: color.text }}
          />
          <PrimaryButton label="Add" icon={UserPlus} busy={busy} onClick={() => void submit()} />
        </form>
        {note && <Note text={note.text} ok={note.ok} />}
      </Section>
      {me && (
        <Section title="Your code">
          <div className="flex flex-col" style={{ gap: 10 }}>
            <span data-social-code style={{ fontSize: 26, lineHeight: '32px', fontWeight: 600, letterSpacing: '0.06em', fontVariantNumeric: 'tabular-nums', color: color.text }}>
              {showCode(me.code)}
            </span>
            <span className="flex flex-wrap items-center gap-[6px]">
              <QuietButton label="Copy code" icon={Copy} onClick={copy} />
              <SmallAction label="Make a new code (old links stop working)" onClick={() => void newCode()}>
                <RefreshCw aria-hidden size={13} strokeWidth={1.8} style={{ marginRight: 5 }} />
                New code
              </SmallAction>
            </span>
          </div>
        </Section>
      )}
      <Section title="What friends see">
        <p className="m-0" style={{ ...v4type.body, color: color.label }}>
          Your name{me ? ` (${me.name})` : ''} and the steps you passed this week. Never your email or your work.
        </p>
      </Section>
    </>
  )
}

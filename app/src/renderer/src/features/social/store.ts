/**
 * Feature: social. The friends, chats and boards the pages show, fetched over `social:*` (main → miyagi-cloud
 * /v1/social; the browser stage answers from web.ts). Each answer is cleaned (model.ts) before it lands here.
 *
 *   loadSocial()        me + friends + chats (the Friends page on show; again every POLL_LIST_MS while it is)
 *   openChat(id)        the chat on show: its history, then every POLL_CHAT_MS the messages after the last one
 *   send(text)          optimistic: the bubble shows at once (pending), the answer replaces it; a failure marks it
 *   loadBoard(kind, w)  a leaderboard
 *   add(code), accept, remove, block, report, setGlobal
 *
 * Availability: 'ready' | 'signin' (the cloud wants a sign-in) | 'off' (no handler yet: main has no social feature, or
 * the cloud has no social routes). Nothing is cached on disk.
 */
import { create } from 'zustand'
import { bridge } from '../../bridge'
import {
  cleanBoard,
  cleanChats,
  cleanFriends,
  cleanMe,
  cleanMessage,
  cleanMessages,
  draftText,
  errorLine,
  type Board,
  type BoardKind,
  type Bon,
  type ChatSummary,
  type Friends,
  type Me,
  type Message,
  type ReportReason,
  type WeekKind
} from './model'
import './web'

export const POLL_LIST_MS = 20_000
export const POLL_CHAT_MS = 4_000

export type Avail = 'loading' | 'ready' | 'signin' | 'off'

type State = {
  avail: Avail
  me: Me | null
  friends: Friends
  chats: ChatSummary[]
  /** The friend whose chat is open (their public id), or null for the list. */
  open: string | null
  messages: Message[]
  /** A line under the Add box ("No one has that code...") or after an action. */
  note: { text: string; ok?: boolean } | null
  boards: Partial<Record<`${BoardKind}:${WeekKind}`, Board | null>>
  busy: string | null
}

const EMPTY: Friends = { friends: [], incoming: [], outgoing: [] }

export const useSocial = create<State>(() => ({
  avail: 'loading',
  me: null,
  friends: EMPTY,
  chats: [],
  open: null,
  messages: [],
  note: null,
  boards: {},
  busy: null
}))

type Answer = { ok: true; data: unknown } | { ok: false; error: string }

/** One call: a cloud error ({error}) or a missing handler comes back as {ok:false}; the page's availability follows. */
async function call(channel: string, arg?: unknown): Promise<Answer> {
  try {
    const data = await bridge.invoke<unknown>(`social:${channel}`, arg)
    const e = (data as { error?: unknown } | null)?.error
    if (typeof e === 'string') {
      if (e === 'sign_in') useSocial.setState({ avail: 'signin' })
      if (e === 'social_unavailable') useSocial.setState({ avail: 'off' })
      return { ok: false, error: e }
    }
    return { ok: true, data }
  } catch {
    useSocial.setState((s) => (s.avail === 'loading' ? { avail: 'off' } : {}))
    return { ok: false, error: 'social_unavailable' }
  }
}

export async function loadSocial(): Promise<void> {
  const me = await call('me')
  if (!me.ok) return
  useSocial.setState({ me: cleanMe(me.data), avail: 'ready' })
  const [f, c] = await Promise.all([call('friends'), call('chats')])
  useSocial.setState({
    ...(f.ok ? { friends: cleanFriends(f.data) } : {}),
    ...(c.ok ? { chats: cleanChats(c.data) } : {})
  })
}

export const say = (text: string, ok?: boolean): void => useSocial.setState({ note: { text, ok } })
export const clearNote = (): void => useSocial.setState({ note: null })

export async function addFriend(code: string): Promise<boolean> {
  useSocial.setState({ busy: 'add' })
  const r = await call('add', { code })
  useSocial.setState({ busy: null })
  if (!r.ok) {
    say(errorLine(r.error))
    return false
  }
  const d = r.data as { state?: string; friend?: { name?: string } }
  const who = typeof d.friend?.name === 'string' ? d.friend.name.slice(0, 24) : 'them'
  const end = (t: string): string => (t.endsWith('.') ? t : `${t}.`)
  say(d.state === 'friends' ? end(`You and ${who} are friends now`) : end(`Request sent to ${who}`), true)
  await loadSocial()
  return true
}

export async function accept(id: string): Promise<void> {
  const r = await call('accept', { id })
  if (!r.ok) say(errorLine(r.error))
  await loadSocial()
}

/** Decline, cancel or remove: the other side is never told. */
export async function remove(id: string): Promise<void> {
  await call('remove', { id })
  if (useSocial.getState().open === id) closeChat()
  await loadSocial()
}

export async function block(id: string): Promise<void> {
  await call('block', { id })
  if (useSocial.getState().open === id) closeChat()
  say('Blocked. They won’t be told.', true)
  await loadSocial()
}

export async function report(id: string, reason: ReportReason, note: string, messageId?: number): Promise<boolean> {
  const r = await call('report', {
    id,
    reason,
    note: note.trim().slice(0, 500),
    message_id: messageId
  })
  return r.ok
}

export async function newCode(): Promise<void> {
  const r = await call('code')
  const code = (r.ok && typeof (r.data as { code?: unknown }).code === 'string' && (r.data as { code: string }).code) || ''
  if (code)
    useSocial.setState((s) => ({
      me: s.me ? { ...s.me, code: code.toUpperCase().slice(0, 16) } : s.me
    }))
  say(code ? 'New code ready. Old links stop working.' : 'That didn’t go through. Try again.', !!code)
}

export async function setGlobal(on: boolean): Promise<void> {
  const r = await call('patch', { global: on })
  if (!r.ok) return say(errorLine(r.error))
  useSocial.setState({ me: cleanMe(r.data) })
  await loadBoard('league', 'this')
}

// ---- chat ------------------------------------------------------------------------------------------------------------

let chatTimer: ReturnType<typeof setInterval> | undefined
let tempId = -1

export async function openChat(id: string): Promise<void> {
  clearInterval(chatTimer)
  useSocial.setState({ open: id, messages: [], note: null })
  const r = await call('history', { id })
  if (useSocial.getState().open !== id) return
  if (r.ok) useSocial.setState({ messages: cleanMessages(r.data) })
  markRead(id)
  chatTimer = setInterval(() => void pollChat(id), POLL_CHAT_MS)
}

export function closeChat(): void {
  clearInterval(chatTimer)
  chatTimer = undefined
  useSocial.setState({ open: null, messages: [] })
}

function markRead(id: string): void {
  const last = useSocial
    .getState()
    .messages.filter((m) => m.id > 0)
    .pop()
  if (!last) return
  void call('read', { id, upto: last.id })
  useSocial.setState((s) => ({
    chats: s.chats.map((c) => (c.id === id ? { ...c, unread: 0 } : c))
  }))
}

async function pollChat(id: string): Promise<void> {
  const known = useSocial.getState().messages.filter((m) => m.id > 0)
  const after = known.length ? known[known.length - 1].id : 0
  const r = await call('history', { id, after })
  if (!r.ok || useSocial.getState().open !== id) return
  const fresh = cleanMessages(r.data).filter((m) => !known.some((k) => k.id === m.id))
  if (!fresh.length) return
  useSocial.setState((s) => ({
    messages: [...s.messages.filter((m) => !(m.pending && fresh.some((f) => f.from === 'me' && f.text === m.text))), ...fresh]
  }))
  markRead(id)
}

export async function send(raw: string): Promise<boolean> {
  const id = useSocial.getState().open
  const text = draftText(raw)
  if (!id || !text) return false
  const temp: Message = {
    id: tempId--,
    from: 'me',
    text,
    at: Date.now() / 1000,
    pending: true
  }
  useSocial.setState((s) => ({ messages: [...s.messages, temp] }))
  const r = await call('send', {
    id,
    text,
    client_id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  })
  const m = r.ok ? cleanMessage(r.data) : null
  useSocial.setState((s) => ({
    messages: s.messages.map((x) => (x.id === temp.id ? (m ?? { ...x, pending: false, failed: true }) : x)),
    ...(m ? { chats: upsertChat(s.chats, id, m) } : {})
  }))
  if (!r.ok) say(errorLine(r.error))
  return !!m
}

function upsertChat(chats: ChatSummary[], id: string, last: Message): ChatSummary[] {
  const rest = chats.filter((c) => c.id !== id)
  return [{ id, last, unread: 0 }, ...rest]
}

// ---- boards ----------------------------------------------------------------------------------------------------------

export async function loadBoard(kind: BoardKind, week: WeekKind): Promise<void> {
  const key = `${kind}:${week}` as const
  const r = await call('board', { board: kind, week })
  useSocial.setState((s) => ({
    boards: { ...s.boards, [key]: r.ok ? cleanBoard(r.data, kind) : null }
  }))
}

// ---- the list's own refresh while the Friends page is on show --------------------------------------------------------

let listTimer: ReturnType<typeof setInterval> | undefined
export function watchList(on: boolean): void {
  clearInterval(listTimer)
  listTimer = on ? setInterval(() => void loadSocial(), POLL_LIST_MS) : undefined
}

// ---- your bon, as friends see it ---------------------------------------------------------------------------------------

/** Send your bon's color and level when they differ from what the cloud has (you picked a new color, or it grew). */
export async function syncBon(bon: Bon): Promise<void> {
  const me = useSocial.getState().me
  if (!me || (me.bon.skin === bon.skin && me.bon.level === bon.level)) return
  useSocial.setState({ me: { ...me, bon } })
  const r = await call('patch', { bon })
  const fresh = r.ok ? cleanMe(r.data) : null
  if (fresh) useSocial.setState({ me: fresh })
}

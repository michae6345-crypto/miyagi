/**
 * Feature: social. Browser-stage stand-ins for main's `social:*` handles (main/features/social.ts, a Core request),
 * answering like miyagi-cloud's /v1/social (cloud/social.py) from an in-memory fixture. Nothing here runs in Electron.
 *
 *   ?social=full       (default) an adult, 5 friends, one request each way, a chat with Maya, global not joined
 *   ?social=joined     the same, in the leagues (Sprout League, you just under the promotion line)
 *   ?social=moved      joined, and you moved up last week
 *   ?social=teen       13-17: no global switch (the cloud refuses it), first name only
 *   ?social=empty      signed in, no friends yet
 *   ?social=signedout  every call answers {error: 'sign_in'}
 *   ?social=off        no handlers at all (what Electron does until main has them): "coming soon"
 *
 * Codes that work in the Add box: MAYA... is taken; ROSA2345 is already requested; any other valid code adds
 * "Kai N." as a request; ZZZZZZZZ answers no_code. Maya answers your first message after a moment. Mock data only.
 */
import { isElectron, registerWebHandler } from '../../bridge'
import type { Band, Bon, Message } from './model'

type P = { id: string; name: string; week: number; last: number }

function setupWeb(): void {
  const variant = new URLSearchParams(location.search).get('social') ?? 'full'
  if (variant === 'off') return
  const now = (): number => Date.now() / 1000
  const t0 = now()
  const teen = variant === 'teen'
  const empty = variant === 'empty'
  const band: Band = teen ? '13-17' : '18+'
  const me = {
    id: 'u_sam0000000',
    name: teen ? 'Sam' : 'Sam R.',
    code: 'K7QM4ZXP',
    global: variant === 'joined' || variant === 'moved',
    band,
    bon: { skin: 'sand', level: 1 } as Bon
  }
  // Each sample person's bon: the color they picked and how far it grew (features/buddy palette PICKS, growth 1..8).
  const BONS: Record<string, Bon> = {
    u_maya000000: { skin: 'lilac', level: 6 },
    u_leo0000000: { skin: 'sky', level: 4 },
    u_priya00000: { skin: 'peach', level: 5 },
    u_tomk000000: { skin: 'butter', level: 3 },
    u_ana0000000: { skin: 'pink', level: 2 },
    u_jonah00000: { skin: 'mint', level: 2 },
    u_rosa000000: { skin: 'peach', level: 1 },
    u_kai0000000: { skin: 'butter', level: 1 }
  }
  let myWeek = 14
  const myLast = 9

  const people: P[] = [
    { id: 'u_maya000000', name: 'Maya O.', week: 23, last: 17 },
    { id: 'u_leo0000000', name: 'Leo P.', week: 14, last: 21 },
    { id: 'u_priya00000', name: 'Priya S.', week: 9, last: 4 },
    { id: 'u_tomk000000', name: 'Tom K.', week: 3, last: 12 },
    { id: 'u_ana0000000', name: 'Ana', week: 0, last: 6 }
  ]
  let friends = empty ? [] : people.map((p) => ({ ...p }))
  let incoming = empty ? [] : [{ id: 'u_jonah00000', name: 'Jonah W.', at: t0 - 3600 * 5 }]
  let outgoing = empty ? [] : [{ id: 'u_rosa000000', name: 'Rosa D.', at: t0 - 86400 * 2 }]
  const blocked: { id: string; name: string }[] = []
  let nextId = 100
  const chats = new Map<string, Message[]>()
  if (!empty) {
    const ago = (h: number): number => t0 - h * 3600
    chats.set('u_maya000000', [
      {
        id: 2,
        from: 'them',
        text: 'Did you get the normalize step? Mine kept failing on the shape check.',
        at: ago(26)
      },
      {
        id: 3,
        from: 'me',
        text: 'Yes, second try. Divide by 255 before you reshape, not after.',
        at: ago(25.5)
      },
      { id: 4, from: 'them', text: 'That was it. Passed.', at: ago(25) },
      {
        id: 5,
        from: 'them',
        text: 'Starting the pandas groupby one tonight if you want to race it',
        at: ago(3)
      }
    ])
    chats.set('u_leo0000000', [
      {
        id: 1,
        from: 'them',
        text: 'the Blender lesson is good, the bevel step took me a while',
        at: ago(50)
      }
    ])
  }
  const reads = new Map<string, number>([['u_leo0000000', 1]])
  let replied = false

  const err = (error: string): { error: string } => ({ error })
  const gate =
    <A, R>(fn: (a: A) => R) =>
    (...args: unknown[]): R | { error: string } =>
      variant === 'signedout' ? err('sign_in') : fn(args[0] as A)
  const SKIN_CYCLE = ['mint', 'peach', 'lilac', 'butter', 'sky', 'pink', 'sand'] as const
  const bonOf = (id: string): Bon =>
    id === me.id
      ? me.bon
      : (BONS[id] ??
        (() => {
          const h = [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7)
          return {
            skin: SKIN_CYCLE[h % SKIN_CYCLE.length],
            level: 1 + (h % 8)
          }
        })())
  const card = (p: { id: string; name: string }): { id: string; name: string; initial: string; bon: Bon } => ({
    id: p.id,
    name: p.name,
    initial: p.name[0],
    bon: bonOf(p.id)
  })
  const isFriend = (id: string): boolean => friends.some((f) => f.id === id)

  registerWebHandler(
    'social:me',
    gate(() => ({
      ...card(me),
      code: me.code,
      global: me.global,
      band: me.band
    }))
  )
  registerWebHandler(
    'social:patch',
    gate((p: { name?: string; global?: boolean; bon?: Bon }) => {
      if (p?.global === true && me.band === '13-17') return err('teen_global')
      if (typeof p?.global === 'boolean') me.global = p.global
      if (typeof p?.name === 'string') me.name = p.name.trim().slice(0, 24) || me.name
      if (p?.bon && typeof p.bon === 'object') me.bon = p.bon
      return { ...card(me), code: me.code, global: me.global, band: me.band }
    })
  )
  registerWebHandler(
    'social:code',
    gate(() => {
      me.code = 'H3NW8RTC'
      return { code: me.code }
    })
  )
  registerWebHandler(
    'social:friends',
    gate(() => ({
      friends: friends.map((f) => ({ ...card(f), week: f.week })).sort((a, b) => a.name.localeCompare(b.name)),
      incoming: incoming.map((p) => ({ ...card(p), at: p.at })),
      outgoing: outgoing.map((p) => ({ ...card(p), at: p.at }))
    }))
  )
  registerWebHandler(
    'social:add',
    gate((p: { code?: string }) => {
      const code = String(p?.code ?? '')
      if (code === me.code) return err('self')
      if (code === 'ZZZZZZZZ') return err('no_code')
      if (code === 'ROSA2345')
        return {
          state: 'requested',
          friend: card(outgoing[0] ?? { id: 'u_rosa000000', name: 'Rosa D.' })
        }
      const kai = { id: 'u_kai0000000', name: 'Kai N.', at: now() }
      if (!outgoing.some((o) => o.id === kai.id) && !isFriend(kai.id)) outgoing = [kai, ...outgoing]
      return { state: 'requested', friend: card(kai) }
    })
  )
  registerWebHandler(
    'social:accept',
    gate((p: { id?: string }) => {
      const r = incoming.find((x) => x.id === p?.id)
      if (!r) return err('no_request')
      incoming = incoming.filter((x) => x.id !== r.id)
      friends = [...friends, { id: r.id, name: r.name, week: 5, last: 0 }]
      return { state: 'friends' }
    })
  )
  registerWebHandler(
    'social:remove',
    gate((p: { id?: string }) => {
      incoming = incoming.filter((x) => x.id !== p?.id)
      outgoing = outgoing.filter((x) => x.id !== p?.id)
      friends = friends.filter((x) => x.id !== p?.id)
      return { ok: true }
    })
  )
  registerWebHandler(
    'social:block',
    gate((p: { id?: string }) => {
      const who = friends.find((f) => f.id === p?.id) ?? incoming.find((f) => f.id === p?.id)
      if (who) blocked.push({ id: who.id, name: who.name })
      friends = friends.filter((x) => x.id !== p?.id)
      incoming = incoming.filter((x) => x.id !== p?.id)
      chats.delete(String(p?.id))
      return { ok: true }
    })
  )
  registerWebHandler(
    'social:report',
    gate(() => ({ ok: true }))
  )
  registerWebHandler(
    'social:chats',
    gate(() => ({
      chats: [...chats.entries()]
        .filter(([id]) => isFriend(id))
        .map(([id, list]) => ({
          id,
          last: list[list.length - 1],
          unread: list.filter((m) => m.from === 'them' && m.id > (reads.get(id) ?? 0)).length
        }))
        .sort((a, b) => b.last.id - a.last.id)
    }))
  )
  registerWebHandler(
    'social:history',
    gate((p: { id?: string; after?: number }) => {
      if (!isFriend(String(p?.id))) return err('not_friends')
      const list = chats.get(String(p?.id)) ?? []
      return { messages: list.filter((m) => m.id > (p?.after ?? 0)) }
    })
  )
  registerWebHandler(
    'social:read',
    gate((p: { id?: string; upto?: number }) => {
      reads.set(String(p?.id), Math.max(reads.get(String(p?.id)) ?? 0, Number(p?.upto) || 0))
      return { ok: true }
    })
  )
  registerWebHandler(
    'social:send',
    gate((p: { id?: string; text?: string }) => {
      const id = String(p?.id)
      if (!isFriend(id)) return err('not_friends')
      const text = String(p?.text ?? '').trim()
      if (!text || text.length > 1000) return err('bad_text')
      const m: Message = { id: nextId++, from: 'me', text, at: now() }
      chats.set(id, [...(chats.get(id) ?? []), m])
      if (id === 'u_maya000000' && !replied) {
        replied = true
        setTimeout(
          () =>
            chats.set(id, [
              ...(chats.get(id) ?? []),
              {
                id: nextId++,
                from: 'them',
                text: 'Deal. First to pass the groupby step.',
                at: now()
              }
            ]),
          2500
        )
      }
      return m
    })
  )

  // The boards: this week's steps (and last week's), ranked like cloud/social.py (ties share, 0 has no rank).
  const monday = (back: number): string => {
    const d = new Date()
    d.setUTCHours(12, 0, 0, 0)
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - back * 7)
    return d.toISOString().slice(0, 10)
  }
  const sunday = (start: string): string => {
    const d = new Date(`${start}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 6)
    return d.toISOString().slice(0, 10)
  }
  const rank = <T extends { reps: number }>(rows: T[]): Array<T & { rank: number | null }> => {
    let last = -1
    let r = 0
    return rows.map((x, i) => {
      if (x.reps <= 0) return { ...x, rank: null }
      if (x.reps !== last) {
        r = i + 1
        last = x.reps
      }
      return { ...x, rank: r }
    })
  }
  const FIRST = [
    'Ada',
    'Ben',
    'Chloe',
    'Dev',
    'Elif',
    'Femi',
    'Gus',
    'Hana',
    'Ivo',
    'June',
    'Kofi',
    'Lena',
    'Mo',
    'Noor',
    'Omar',
    'Pia',
    'Quinn',
    'Ravi',
    'Sara',
    'Theo',
    'Uma',
    'Vik',
    'Wren',
    'Xia',
    'Yara',
    'Zed'
  ]
  const crowd = Array.from({ length: 64 }, (_, i) => ({
    id: `u_${'abcdefghjk'[i % 10]}${'mnpqrstuvw'[Math.floor(i / 10) % 10]}g0000000`,
    name: `${FIRST[i % FIRST.length]} ${String.fromCharCode(65 + ((i * 7) % 26))}.`,
    reps: Math.max(0, Math.round(58 - i * 0.92 - (i % 5)))
  }))

  registerWebHandler(
    'social:board',
    gate((p: { board?: string; week?: string }) => {
      const last = p?.week === 'last'
      const start = monday(last ? 1 : 0)
      const week = { start, end: sunday(start) }
      const mine = { ...card(me), reps: last ? myLast : myWeek, you: true }
      if (p?.board === 'league') {
        const LEAGUES = ['Seed', 'Sprout', 'Leaf', 'Blossom', 'Grove', 'Bonsai']
        const base = {
          board: 'league',
          week,
          promote: 7,
          size: 30,
          leagues: LEAGUES
        }
        if (!me.global || me.band === '13-17') return { ...base, entries: [], you: null, league: null, last: null }
        // Sprout League: 29 others and you, you just under the promotion line (?social=moved: you moved up last week).
        const pool = [
          ...crowd.slice(0, 29).map((c, i) => ({
            ...card(c),
            reps: Math.max(0, Math.round(41 - i * 1.6 - (i % 3))),
            you: false
          })),
          { ...card(me), reps: 28, you: true }
        ]
        const ranked = rank(pool.sort((a, b) => b.reps - a.reps || a.name.localeCompare(b.name)))
        const y = ranked.find((x) => x.you)!
        return {
          ...base,
          entries: ranked,
          you: { rank: y.rank, reps: y.reps, of: ranked.length },
          league: { tier: 1, name: 'Sprout', next: 'Leaf' },
          last: variant === 'moved' ? { league: 'Seed', rank: 3, moved_up: true } : null
        }
      }
      if (p?.board === 'global') {
        const pool = [
          ...crowd.map((c) => ({
            ...card(c),
            reps: last ? Math.round(c.reps * 0.8) : c.reps,
            you: false
          })),
          ...(me.global ? [mine] : [])
        ]
        const ranked = rank(pool.filter((x) => x.reps > 0).sort((a, b) => b.reps - a.reps || a.name.localeCompare(b.name)))
        const top = ranked.slice(0, 50)
        const you = ranked.find((x) => x.you)
        if (you && !top.includes(you)) top.push(you)
        return {
          board: 'global',
          week,
          entries: top,
          you: me.global ? { rank: you?.rank ?? null, reps: mine.reps, of: ranked.length } : null
        }
      }
      const pool = [
        mine,
        ...friends.map((f) => ({
          ...card(f),
          reps: last ? f.last : f.week,
          you: false
        }))
      ]
      const ranked = rank(pool.sort((a, b) => b.reps - a.reps || a.name.localeCompare(b.name)))
      const y = ranked.find((x) => x.you)!
      return {
        board: 'friends',
        week,
        entries: ranked,
        you: {
          rank: y.rank,
          reps: y.reps,
          of: ranked.filter((x) => x.reps > 0).length
        }
      }
    })
  )
  registerWebHandler(
    'social:blocks',
    gate(() => ({ blocked: blocked.map(card) }))
  )
  // A step passed in the stage (window.__social.pass()) adds to this week, so the board can be seen to move.
  ;(window as unknown as { __social?: unknown }).__social = {
    pass: () => void (myWeek += 1)
  }
}

if (!isElectron) setupWeb()

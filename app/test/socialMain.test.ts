/** main/features/social.ts: the renderer's calls → /v1/social routes, the token and its one refresh, and which passes count. */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { callCloud, countsForBoards, routeFor, trimDays } from '../src/main/features/social'

describe('social main: routes', () => {
  it('maps calls to routes and never puts an unchecked id in a path', () => {
    assert.deepEqual(routeFor('history', { id: 'u_maya000000', after: 4 }), { method: 'GET', path: '/chats/u_maya000000?after=4' })
    assert.equal(routeFor('history', { id: '../admin/reports' }), null)
    assert.equal(routeFor('block', { id: 'u_x' }), null)
    assert.deepEqual(routeFor('board', { board: 'league' }), { method: 'GET', path: '/leaderboard?board=league&week=this' })
    assert.deepEqual(routeFor('board', { board: 'evil&x=1' }), { method: 'GET', path: '/leaderboard?board=friends&week=this' })
    assert.equal(routeFor('nope', {}), null)
  })
})

describe('social main: calling the cloud', () => {
  const base = (): string => 'https://cloud.test'
  it('sends the token, refreshes once on a 401, and passes the answer back', async () => {
    const seen: string[] = []
    const fake = (async (_url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization
      seen.push(auth)
      return auth === 'Bearer fresh' ? new Response(JSON.stringify({ id: 'u_sam0000000' }), { status: 200 }) : new Response('{}', { status: 401 })
    }) as unknown as typeof fetch
    const out = await callCloud({ fetch: fake, base, token: async () => 'old', refresh: async () => 'fresh' }, { method: 'GET', path: '/me' })
    assert.deepEqual(out, { id: 'u_sam0000000' })
    assert.deepEqual(seen, ['Bearer old', 'Bearer fresh'])
  })
  it('says sign_in when signed out, social_unavailable on an older cloud, offline on no answer', async () => {
    const none = { fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch, base, token: async () => undefined, refresh: async () => undefined }
    assert.deepEqual(await callCloud(none, { method: 'GET', path: '/me' }), { error: 'sign_in' })
    const old = { ...none, token: async () => 't', fetch: (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch }
    assert.deepEqual(await callCloud(old, { method: 'GET', path: '/me' }), { error: 'social_unavailable' })
    const down = { ...none, token: async () => 't', fetch: (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch }
    assert.deepEqual(await callCloud(down, { method: 'GET', path: '/friends' }), { error: 'offline' })
    const kind = { ...none, token: async () => 't', fetch: (async () => new Response(JSON.stringify({ error: 'no_code' }), { status: 404 })) as unknown as typeof fetch }
    assert.deepEqual(await callCloud(kind, { method: 'POST', path: '/friends', body: { code: 'X' } }), { error: 'no_code' })
  })
})

describe('social main: which passes count for the boards', () => {
  it('only counted passes of the learner’s own work', () => {
    assert.equal(countsForBoards({ counted: true }), true)
    for (const p of [{ counted: true, assisted: true }, { counted: true, skipped: true }, { counted: true, already: true }, { counted: false }, {}]) assert.equal(countsForBoards(p), false)
  })
  it('keeps two weeks of sane day counts', () => {
    assert.deepEqual(trimDays({ '2026-12-06': 3, '2026-11-01': 9, junk: 4, '2026-12-05': -2 }, '2026-12-06'), { '2026-12-06': 3 })
  })
})

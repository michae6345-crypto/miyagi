/**
 * launcher lane: paste a YouTube playlist, make it a plan (offline). launcher/playlist.ts recognises the link (a bare
 * playlist link, or a watch link inside one, never a personal mix), says what the preview shows, and matches the
 * engine's playlist answers to the ask that sent them.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { PlaylistInfo } from '../../shared/contracts/events'
import { answerFor, lengthLabel, parsePlaylist, playlistFacts, playlistLine, playlistPlanId, playlistUrl, previewMeta } from '../src/renderer/src/features/launcher/playlist'
import { parseYouTube } from '../src/renderer/src/features/launcher/youtube'

const PLID = 'PLtestTESTtest0123456789'
const URL_ = playlistUrl(PLID)

describe('parsePlaylist', () => {
  test('a bare playlist link, with or without https and www', () => {
    for (const t of [`https://www.youtube.com/playlist?list=${PLID}`, `youtube.com/playlist?list=${PLID}`, `m.youtube.com/playlist?list=${PLID}&si=x`, `  ${URL_}  `]) {
      assert.deepEqual(parsePlaylist(t), { playlistId: PLID, url: URL_ }, t)
    }
    assert.equal(parseYouTube(URL_), null, 'a bare playlist link is no single video')
  })

  test('a watch link inside a playlist keeps its video', () => {
    assert.deepEqual(parsePlaylist(`https://www.youtube.com/watch?v=aaaaaaaaaa2&list=${PLID}&index=2`), { playlistId: PLID, url: URL_, videoId: 'aaaaaaaaaa2' })
    assert.deepEqual(parsePlaylist(`https://youtu.be/aaaaaaaaaa2?list=${PLID}`), { playlistId: PLID, url: URL_, videoId: 'aaaaaaaaaa2' })
    assert.equal(parseYouTube(`https://www.youtube.com/watch?v=aaaaaaaaaa2&list=${PLID}`)?.videoId, 'aaaaaaaaaa2', 'the single video stays the default')
  })

  test('not a playlist: plain videos, other sites, personal lists, bad ids, text', () => {
    for (const t of [
      'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      `https://evil.example/playlist?list=${PLID}`,
      `https://youtube.com.evil.example/playlist?list=${PLID}`,
      'https://www.youtube.com/watch?v=aaaaaaaaaa1&list=RDaaaaaaaaaa1', // a mix
      'https://www.youtube.com/playlist?list=WL',
      'https://www.youtube.com/playlist?list=LL',
      'https://www.youtube.com/playlist?list=short',
      `https://www.youtube.com/channel/UC123?list=${PLID}`,
      `learn python ${URL_}`,
      ''
    ]) {
      assert.equal(parsePlaylist(t), null, t)
    }
  })
})

describe('the preview', () => {
  const info: PlaylistInfo = {
    url: URL_,
    playlistId: PLID,
    title: '  Python   for beginners ',
    channel: 'Example Channel',
    videoCount: 3,
    totalSeconds: 929 + 1272 + 1745,
    videos: [
      { id: 'aaaaaaaaaa1', title: 'One', seconds: 929 },
      { id: 'aaaaaaaaaa2', title: 'Two', seconds: 1272 },
      { id: 'aaaaaaaaaa4', title: 'Four', seconds: 1745 }
    ]
  }

  test('title, video count and total time', () => {
    assert.deepEqual(playlistFacts(info), { title: 'Python for beginners', count: '3 videos', time: '1 h 6 min', channel: 'Example Channel' })
    assert.equal(playlistFacts({ ...info, videoCount: 1, totalSeconds: undefined, title: '' }).count, '1 video')
    assert.equal(playlistFacts({ ...info, totalSeconds: undefined }).time, undefined, 'no time when a length is unknown (the feed)')
    assert.equal(playlistFacts({ ...info, title: undefined }).title, 'YouTube playlist')
  })

  test('lengths', () => {
    assert.equal(lengthLabel(35 * 60), '35 min')
    assert.equal(lengthLabel(3600), '1 h')
    assert.equal(lengthLabel(4 * 3600 + 20 * 60), '4 h 20 min')
    assert.equal(lengthLabel(10), '1 min')
  })

  test('reading, ready, making, and calm errors', () => {
    assert.deepEqual(previewMeta(undefined, 'idle'), { meta: 'Reading the playlist…' })
    const ready = previewMeta(info, 'idle')
    assert.equal(ready.title, 'Python for beginners')
    assert.match(ready.meta, /^3 videos · 1 h 6 min · /)
    assert.equal(previewMeta(info, 'waiting').meta, 'Making your playlist…')
    assert.equal(previewMeta(info, 'failed').meta, playlistLine('unknown'))
    assert.equal(previewMeta({ url: URL_, videos: [], error: 'not_found' }, 'idle').meta, playlistLine('not_found'))
  })

  test('copy: calm, short, lowercase brand, no em dashes', () => {
    for (const e of ['not_found', 'private', 'unsupported', 'offline', 'too_long', 'busy', 'unknown', 'blocked'] as const) {
      const line = playlistLine(e)
      assert.ok(line && line.split(/\s+/).length <= 12, line)
      assert.ok(!/Miyagi|—/.test(line), line)
    }
    assert.ok(!/—/.test(previewMeta(info, 'idle').meta))
    assert.ok(previewMeta(info, 'idle').meta.split(/\s+/).length <= 14)
  })
})

describe('answers', () => {
  test('matched by reqId, else by playlistId we asked about', () => {
    const asked = { [PLID]: 'lp-get-1' }
    assert.equal(answerFor({ url: URL_, reqId: 'lp-get-1', videos: [] }, asked), PLID)
    assert.equal(answerFor({ url: URL_, reqId: 'r-pl-other', playlistId: PLID, videos: [] }, asked), undefined, 'another window asked')
    assert.equal(answerFor({ url: URL_, playlistId: PLID, videos: [] }, asked), PLID)
    assert.equal(answerFor({ url: URL_, playlistId: 'PLsomethingElse000', videos: [] }, asked), undefined)
  })

  test('the plan id the engine gives a playlist', () => {
    assert.equal(playlistPlanId(PLID), `pl-${PLID}`)
  })
})

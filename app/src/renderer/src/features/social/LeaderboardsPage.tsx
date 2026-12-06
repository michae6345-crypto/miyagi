/**
 * Feature: social. Leaderboards, after Duolingo's leagues (founder, Dec 6: "choose an app that has a leaderboard and
 * emulate that app's leaderboard"; then "too many words"). Its mechanics and layout, none of its art or names:
 *
 *   League    the league ladder as a badge row (done, yours ringed, locked ahead), the league's name, "Top 7 move up",
 *             days left; your group of up to 30 ranked by steps this week; the promotion line under the 7th; your row
 *             washed in the league's color; a "You moved up" line the week after. Nobody moves down (unlike Duolingo).
 *   Friends   the same list for you and your friends.
 * Each bon wears its own color; the league colors the page. Opt-in, never for 13-17 (the cloud enforces both).
 */
import { ArrowUp } from 'lucide-react'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { Segmented } from '../../core/ui/controls'
import { setPage } from '../shell/store'
import { PageFrame } from '../shell/ui'
import { daysLeft, type Board, type Entry } from './model'
import { Avatar, Gate, LeagueBadge, leagueColor, Medal, medalWash, Note, rankColor, useMyBon } from './parts'
import { loadBoard, loadSocial, setGlobal, useSocial } from './store'

type Tab = 'league' | 'friends'
const COL = 620

export function LeaderboardsPage({ active = true }: { active?: boolean }): ReactNode {
  const avail = useSocial((s) => s.avail)
  const [tab, setTab] = useState<Tab>('league')
  const board = useSocial((s) => s.boards[`${tab}:this`])
  useMyBon()
  useEffect(() => {
    if (active) void loadSocial()
  }, [active])
  useEffect(() => {
    if (active) void loadBoard(tab, 'this')
  }, [active, tab])

  return (
    <PageFrame data={{ 'data-social-boards': avail === 'ready' ? tab : avail }}>
      <div className="flex w-full flex-col" style={{ maxWidth: COL, marginInline: 'auto' }}>
        <div className="flex justify-center">
          <Segmented<Tab>
            label="Board"
            options={[
              { value: 'league', label: 'League' },
              { value: 'friends', label: 'Friends' }
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
        {avail === 'signin' || avail === 'off' ? (
          <Gate avail={avail} what="boards" />
        ) : tab === 'league' ? (
          <LeagueView board={board} />
        ) : (
          <FriendsView board={board} />
        )}
      </div>
    </PageFrame>
  )
}

// ---- league ---------------------------------------------------------------------------------------------------------------

function LeagueView({ board }: { board: Board | null | undefined }): ReactNode {
  const me = useSocial((s) => s.me)
  if (board === undefined) return null
  if (board === null) return <Note text="Didn’t load. Try again soon." />
  const names = board.leagues ?? []
  const lg = board.league
  const tier = lg?.tier ?? -1
  return (
    <>
      {/* The league's band: its color behind the ladder and its name (not bland: the league is the page's color). */}
      <div
        data-social-band
        className="flex flex-col items-center"
        style={{
          marginTop: 26,
          padding: '24px 20px 22px',
          borderRadius: 24,
          background: `color-mix(in srgb, ${leagueColor(Math.max(0, tier))} ${tier < 0 ? 18 : 34}%, transparent)`
        }}
      >
        <div data-social-ladder className="flex items-end justify-center" style={{ gap: 14 }}>
          {names.map((n, i) => (
            <span key={n} title={`${n} League`}>
              <LeagueBadge tier={i} size={i === tier ? 56 : 40} state={tier < 0 ? 'done' : i === tier ? 'on' : i < tier ? 'done' : 'locked'} />
            </span>
          ))}
        </div>
        {lg && (
          <>
            <h1
              className="m-0 text-center"
              style={{
                fontSize: 30,
                lineHeight: '36px',
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: color.text,
                marginTop: 18
              }}
            >
              {lg.name} League
            </h1>
            <p
              className="m-0 text-center"
              style={{
                ...v4type.body,
                fontWeight: 550,
                color: color.label,
                marginTop: 4
              }}
            >
              {lg.next ? `Top ${board.promote} move up` : 'The top league'} · {daysLeft(Date.now())}
            </p>
            {board.last?.movedUp && (
              <p
                data-social-moved-up
                className="m-0 self-center"
                style={{
                  ...v4type.row,
                  marginTop: 14,
                  padding: '6px 14px',
                  borderRadius: 20,
                  background: v4c.card,
                  color: color.text,
                  boxShadow: v4c.e1
                }}
              >
                You moved up to {lg.name}
              </p>
            )}
          </>
        )}
      </div>
      {lg ? (
        <>
          <List entries={board.entries} line={lg.next ? (board.promote ?? 7) : 0} tint={leagueColor(tier)} />
        </>
      ) : me?.band === '13-17' ? (
        <p className="m-0 text-center" style={{ ...v4type.body, color: color.label, marginTop: 24 }}>
          Leagues are for 18 and over.
        </p>
      ) : (
        <div className="flex flex-col items-center" style={{ marginTop: 24, gap: 10 }}>
          <h1
            className="m-0 text-center"
            style={{
              fontSize: 30,
              lineHeight: '36px',
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: color.text
            }}
          >
            Join the leagues
          </h1>
          <p className="m-0 text-center" style={{ ...v4type.body, color: color.label }}>
            Compete with 30 learners each week. They see your name, bon and steps.
          </p>
          <PrimaryButton label="Join" onClick={() => void setGlobal(true)} />
        </div>
      )}
      {lg && (
        <div className="flex justify-center" style={{ marginTop: 18 }}>
          <button type="button" onClick={() => void setGlobal(false)} className="mg-v4-link cursor-pointer" style={{ ...v4type.meta, color: color.faint }}>
            Leave leagues
          </button>
        </div>
      )}
    </>
  )
}

// ---- friends ----------------------------------------------------------------------------------------------------------------

function FriendsView({ board }: { board: Board | null | undefined }): ReactNode {
  if (board === undefined) return null
  if (board === null) return <Note text="Didn’t load. Try again soon." />
  if (board.entries.length <= 1)
    return (
      <div className="flex flex-col items-center" style={{ marginTop: 40, gap: 12 }}>
        <p className="m-0" style={{ ...v4type.body, color: color.label }}>
          No friends yet.
        </p>
        <QuietButton label="Add a friend" onClick={() => setPage('friends')} />
      </div>
    )
  return (
    <>
      <h1
        className="m-0 text-center"
        style={{
          fontSize: 30,
          lineHeight: '36px',
          fontWeight: 700,
          letterSpacing: '-0.02em',
          color: color.text,
          marginTop: 30
        }}
      >
        Friends
      </h1>
      <p
        className="m-0 text-center"
        style={{
          ...v4type.body,
          fontWeight: 550,
          color: color.label,
          marginTop: 4
        }}
      >
        This week · {daysLeft(Date.now())}
      </p>
      <List entries={board.entries} line={0} tint={leagueColor(4)} />
    </>
  )
}

// ---- the list (both tabs) ---------------------------------------------------------------------------------------------------

/** Rank, bon, name, steps. Top three get a filled rank disc; your row is washed in `tint`; `line` draws the promotion line. */
function List({ entries, line, tint }: { entries: Entry[]; line: number; tint: string }): ReactNode {
  const mine = useMyBon()
  return (
    <ol data-social-list className="m-0 flex list-none flex-col p-0" style={{ marginTop: 22, gap: 4 }}>
      {entries.map((e, i) => (
        <Fragment key={e.id}>
          <li
            data-social-entry={e.you ? 'you' : e.id}
            className="flex items-center"
            style={{
              gap: 14,
              minHeight: 60,
              padding: '0 14px',
              borderRadius: 14,
              background: e.you ? `color-mix(in srgb, ${tint} 55%, transparent)` : medalWash(e.rank)
            }}
          >
            <Rank rank={e.rank} />
            <Avatar bon={e.you ? mine : e.bon} size={42} mood={e.reps ? 'happy' : 'calm'} />
            <span
              className="min-w-0 flex-1 truncate"
              style={{
                fontSize: 16,
                lineHeight: '22px',
                fontWeight: e.you ? 700 : 600,
                color: color.text
              }}
            >
              {e.name}
            </span>
            <span
              className="shrink-0"
              style={{
                fontSize: 15,
                fontWeight: 650,
                fontVariantNumeric: 'tabular-nums',
                color: e.reps ? color.text : color.faint
              }}
            >
              {e.reps} {e.reps === 1 ? 'step' : 'steps'}
            </span>
          </li>
          {line > 0 && i === line - 1 && entries.length > line && <PromotionLine tint={tint} />}
        </Fragment>
      ))}
    </ol>
  )
}

function Rank({ rank }: { rank: number | null }): ReactNode {
  // One column width for medals and plain ranks, so every name lines up.
  if (rank === 1 || rank === 2 || rank === 3)
    return (
      <span className="inline-grid shrink-0 place-items-center" style={{ width: 46 }}>
        <Medal rank={rank} />
      </span>
    )
  const medal = rankColor(rank)
  return (
    <span className="inline-grid shrink-0 place-items-center" style={{ width: 46 }}>
      <span
        className="inline-grid shrink-0 place-items-center"
        style={{
          width: 32,
          height: 32,
          borderRadius: '50%',
          fontSize: 15,
          fontWeight: 700,
          fontVariantNumeric: 'tabular-nums',
          // White under every number: a white disc, and the medal colors sit on a white ring.
          background: medal ?? v4c.card,
          boxShadow: medal ? `0 0 0 3px ${v4c.card}, ${v4c.e1}` : v4c.e1,
          color: medal ? color.onPastel : rank ? color.text : color.faint
        }}
      >
        {rank ?? '–'}
      </span>
    </span>
  )
}

function PromotionLine({ tint }: { tint: string }): ReactNode {
  return (
    <li aria-label="Promotion zone" className="flex items-center" style={{ gap: 10, margin: '6px 0' }}>
      <span className="h-[3px] flex-1 rounded-full" style={{ background: tint }} />
      <span className="flex items-center gap-[4px]" style={{ ...v4type.meta, fontWeight: 700, color: color.text }}>
        <ArrowUp aria-hidden size={14} strokeWidth={2.4} />
        Promotion zone
      </span>
      <span className="h-[3px] flex-1 rounded-full" style={{ background: tint }} />
    </li>
  )
}

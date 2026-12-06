/**
 * Feature: social. The Leaderboards page (docs/SOCIAL.md section 3): steps passed this week, Friends and Global, in
 * color (founder, Dec 6): every person is their bon in the color they picked.
 *
 *   garden     the picture: each bon standing on a column of its own color, as tall as that week's steps; a bon with
 *              nothing yet stands on the ground, calm (never sad, never greyed out)
 *   table      rank, bon and name, a bar of the week in their color and the number
 *   rail       your week on a card of your bon's color, the global opt-in (never for 13-17), how it counts
 *
 * Kind on purpose: weekly (everyone starts at zero on Monday), ties share a rank, 0 reads "Not yet this week", no
 * arrows, medals or crowns, no loss copy, and green still only means passed. Global outside the top 50 says "top N%".
 */
import { UserPlus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { QuietButton } from '../../core/ui/buttons'
import { Segmented, Toggle } from '../../core/ui/controls'
import { Character } from '../buddy/Character'
import { setPage } from '../shell/store'
import { Empty, PageFrame, PageHeader, Section, Table, TwoCol } from '../shell/ui'
import { friendsLine, globalLine, ordinal, resetsIn, weekLabel, type Board, type BoardKind, type Entry, type WeekKind } from './model'
import { Avatar, Gate, Note, skinOf, useMyBon } from './parts'
import { loadBoard, loadSocial, setGlobal, useSocial } from './store'

export function LeaderboardsPage({ active = true }: { active?: boolean }): ReactNode {
  const avail = useSocial((s) => s.avail)
  const [kind, setKind] = useState<BoardKind>('friends')
  const [week, setWeek] = useState<WeekKind>('this')
  const w: WeekKind = kind === 'global' ? 'this' : week
  const board = useSocial((s) => s.boards[`${kind}:${w}`])
  useMyBon()
  useEffect(() => {
    if (active) void loadSocial()
  }, [active])
  useEffect(() => {
    if (active) void loadBoard(kind, w)
  }, [active, kind, w])

  if (avail === 'signin' || avail === 'off')
    return (
      <PageFrame data={{ 'data-social-boards': avail }}>
        <PageHeader title="Leaderboards" />
        <Gate avail={avail} what="boards" />
      </PageFrame>
    )
  return (
    <PageFrame data={{ 'data-social-boards': kind }}>
      <PageHeader title="Leaderboards" lede="Steps passed with your own work. Everyone starts at zero on Monday." />
      <div className="flex flex-wrap items-center gap-[10px]" style={{ marginTop: 22 }}>
        <Segmented<BoardKind>
          label="Board"
          options={[
            { value: 'friends', label: 'Friends' },
            { value: 'global', label: 'Global' }
          ]}
          value={kind}
          onChange={setKind}
        />
        {kind === 'friends' && (
          <Segmented<WeekKind>
            label="Week"
            options={[
              { value: 'this', label: 'This week' },
              { value: 'last', label: 'Last week' }
            ]}
            value={week}
            onChange={setWeek}
          />
        )}
        {board?.week && (
          <span className="ml-auto" style={{ ...v4type.meta, color: color.label }}>
            {weekLabel(board.week)}
          </span>
        )}
      </div>
      <TwoCol main={<Main kind={kind} board={board} week={w} />} rail={<Rail kind={kind} board={board} week={w} />} />
    </PageFrame>
  )
}

const GARDEN_H = 150

/** Each bon on a column of its own color, as tall as its steps. The tallest fills the box; zero stands on the ground. */
function Garden({ entries, label }: { entries: Entry[]; label: string }): ReactNode {
  const top = Math.max(1, ...entries.map((e) => e.reps))
  return (
    <div role="img" aria-label={label} data-social-garden className="flex items-end" style={{ gap: 8, padding: '8px 4px 0', borderBottom: `2px solid ${v4c.hair2}`, marginBottom: 18, overflowX: 'auto', scrollbarWidth: 'none' }}>
      {entries.map((e) => {
        const h = e.reps ? Math.max(18, Math.round((e.reps / top) * GARDEN_H)) : 6
        return (
          <div key={e.id} className="flex min-w-0 flex-col items-center" style={{ flex: '1 0 56px', maxWidth: 96 }}>
            <span style={{ ...v4type.meta, fontWeight: 700, color: color.text, marginBottom: 2 }}>{e.reps || ''}</span>
            <Character skin={skinOf(e.bon)} level={e.bon.level} size={e.you ? 50 : 44} mood={e.reps ? (e.rank === 1 ? 'happy' : 'calm') : 'calm'} />
            <span style={{ width: '100%', height: h, marginTop: -4, borderRadius: '10px 10px 0 0', background: skinOf(e.bon).body, boxShadow: e.you ? `inset 0 0 0 2px ${color.onPastel}` : undefined }} />
          </div>
        )
      })}
    </div>
  )
}

function Main({ kind, board, week }: { kind: BoardKind; board: Board | null | undefined; week: WeekKind }): ReactNode {
  const mine = useMyBon()
  if (board === undefined) return <p style={{ ...v4type.body, color: color.label, marginTop: 26 }}>Loading the board…</p>
  if (board === null) return <Note text="The board didn’t load. It tries again when you come back." />
  if (kind === 'friends' && board.entries.length <= 1)
    return (
      <Empty
        mark={<Avatar bon={mine} size={64} mood="curious" />}
        title="A board for you and your friends"
        line="Add a friend and your bons grow side by side here."
        action={<QuietButton label="Add a friend" icon={UserPlus} onClick={() => setPage('friends')} />}
      />
    )
  if (!board.entries.length) return <Note text="No one has passed a step yet this week. Yours could be the first." />
  // Your own row always wears the bon you have now (a color picked a moment ago shows before the board refreshes).
  const entries = board.entries.map((e) => (e.you ? { ...e, bon: mine } : e))
  const top = Math.max(1, ...entries.map((e) => e.reps))
  const garden = kind === 'friends' ? entries : entries.slice(0, 10)
  return (
    <Section first title={kind === 'friends' ? (week === 'last' ? 'Last week' : 'This week') : 'Top 50 this week'}>
      <Garden entries={garden} label={kind === 'friends' ? 'Your friends’ bons, each as tall as their steps' : 'The top ten bons this week'} />
      <Table<Entry>
        label={kind === 'friends' ? 'Friends leaderboard' : 'Global leaderboard'}
        fixed
        rowKey={(e) => e.id}
        rows={entries}
        current={(e) => e.you}
        columns={[
          { key: 'rank', label: '', width: 40, cell: (e) => <span style={{ ...v4type.meta, color: e.rank ? color.text : color.faint, fontWeight: 650 }}>{e.rank ?? ''}</span> },
          {
            key: 'name',
            label: 'Name',
            cell: (e) => (
              <span className="flex min-w-0 items-center gap-[10px]" data-social-entry={e.you ? 'you' : e.id}>
                <Avatar bon={e.bon} size={30} you={e.you} mood={e.reps ? 'happy' : 'calm'} />
                <span className="truncate" style={{ ...v4type.row, color: color.text }}>
                  {e.name}
                  {e.you && <span style={{ fontWeight: 450, color: color.label }}> (you)</span>}
                </span>
              </span>
            )
          },
          {
            key: 'week',
            label: 'Steps',
            width: '42%',
            align: 'right',
            cell: (e) =>
              e.reps ? (
                <span className="flex items-center justify-end gap-[10px]">
                  <span className="block min-w-0 flex-1 overflow-hidden" style={{ height: 10, borderRadius: 5, background: v4c.track }}>
                    <span className="block h-full" style={{ width: `${(e.reps / top) * 100}%`, borderRadius: 5, background: skinOf(e.bon).body }} />
                  </span>
                  <span style={{ ...v4type.meta, fontWeight: 650, color: color.text, minWidth: 24 }}>{e.reps}</span>
                </span>
              ) : (
                <span style={{ ...v4type.meta, color: color.label }}>{week === 'last' ? 'Rested' : 'Not yet this week'}</span>
              )
          }
        ]}
      />
    </Section>
  )
}

function Rail({ kind, board, week }: { kind: BoardKind; board: Board | null | undefined; week: WeekKind }): ReactNode {
  const me = useSocial((s) => s.me)
  const note = useSocial((s) => s.note)
  const mine = useMyBon()
  const teen = me?.band === '13-17'
  const you = board?.you
  const size = board?.entries.length ?? 0
  return (
    <>
      {you && (
        <section data-social-you-card aria-label={week === 'last' ? 'Your last week' : 'Your week'} style={{ marginTop: 26, padding: 18, borderRadius: 18, background: skinOf(mine).body, color: color.onPastel }}>
          <div className="flex items-center gap-[12px]">
            <Character skin={skinOf(mine)} level={mine.level} size={60} mood={you.reps ? 'happy' : 'calm'} />
            <div className="flex flex-col">
              <span style={{ fontSize: 34, lineHeight: '38px', fontWeight: 700, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{you.reps}</span>
              <span style={{ ...v4type.meta, opacity: 0.8 }}>{you.reps === 1 ? 'step' : 'steps'} {week === 'last' ? 'last week' : 'this week'}</span>
            </div>
            {you.rank && (kind === 'friends' ? size > 1 : you.rank <= 50) && (
              <div className="ml-auto flex flex-col items-end">
                <span style={{ fontSize: 22, lineHeight: '26px', fontWeight: 700 }}>{ordinal(you.rank)}</span>
                <span style={{ ...v4type.meta, opacity: 0.8 }}>{kind === 'friends' ? `of ${size}` : 'worldwide'}</span>
              </div>
            )}
          </div>
          {/* The sentence only where the numbers above don't already say it: nothing yet, or a global place past 50. */}
          {(!you.reps || (kind === 'global' && (!you.rank || you.rank > 50))) && (
            <p className="m-0" style={{ ...v4type.body, marginTop: 12 }}>
              {kind === 'friends' ? friendsLine(board ?? null) : globalLine(board ?? null)}
            </p>
          )}
        </section>
      )}
      {kind === 'global' && (
        <Section first={!you} title="The global board">
          {teen ? (
            <p className="m-0" style={{ ...v4type.body, color: color.label }}>
              The global board is for learners 18 and over. Your friends board is always yours.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-[10px]">
                <span className="flex-1" style={{ ...v4type.row, color: color.text }}>
                  Show me on it
                </span>
                <Toggle label="Show me on the global board" on={!!me?.global} onChange={(v) => void setGlobal(v)} />
              </div>
              <p className="m-0" style={{ ...v4type.meta, color: color.label, marginTop: 4 }}>
                {me?.global ? `Others see ${me.name}, your bon and your steps this week. Leave any time.` : `Off. If you join, others see ${me?.name ?? 'your name'}, your bon and your steps this week. Nothing else.`}
              </p>
              {note && <Note text={note.text} ok={note.ok} />}
            </>
          )}
        </Section>
      )}
      <Section first={!you && kind !== 'global'} title="How it counts">
        <p className="m-0" style={{ ...v4type.body, color: color.label }}>
          A step counts once when your own work passes it. Hints never take anything away. Up to 60 a day.
        </p>
        <p className="m-0" style={{ ...v4type.meta, color: color.faint, marginTop: 10 }}>
          {resetsIn(Date.now())}
        </p>
      </Section>
    </>
  )
}

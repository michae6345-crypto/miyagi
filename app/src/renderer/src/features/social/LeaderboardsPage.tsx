/**
 * Feature: social. The Leaderboards page (docs/SOCIAL.md section 3): steps passed this week, Friends and Global.
 *
 * Calm on purpose (the dashboard's "no leaderboards" rule became "leaderboards, but kind"): everyone starts at zero on
 * Monday; ties share a rank; a friend with nothing yet reads "Not yet this week", never greyed out or hidden; no arrows,
 * no medals, no crown, no green (green means passed). Global outside the top 50 says "top N%", never "#3,412".
 *
 *   Friends    you and your friends, this week or last week
 *   Global     opt-in (a switch in the rail with exactly what others will see); never for a 13-17 learner
 *   rail       your week (steps, place), when it starts over, how it counts
 */
import { UserPlus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, v4type } from '../../core/theme'
import { QuietButton } from '../../core/ui/buttons'
import { Segmented, Toggle } from '../../core/ui/controls'
import { MiyagiMark } from '../../core/ui/Mark'
import { setPage } from '../shell/store'
import { Empty, PageFrame, PageHeader, Section, Stats, Table, Tag, TwoCol } from '../shell/ui'
import { friendsLine, globalLine, ordinal, resetsIn, weekLabel, type Board, type BoardKind, type Entry, type WeekKind } from './model'
import { Avatar, Gate, Note } from './parts'
import { loadBoard, loadSocial, setGlobal, useSocial } from './store'

export function LeaderboardsPage({ active = true }: { active?: boolean }): ReactNode {
  const avail = useSocial((s) => s.avail)
  const [kind, setKind] = useState<BoardKind>('friends')
  const [week, setWeek] = useState<WeekKind>('this')
  const w: WeekKind = kind === 'global' ? 'this' : week
  const board = useSocial((s) => s.boards[`${kind}:${w}`])
  useEffect(() => {
    if (!active) return
    void loadSocial()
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

function Main({ kind, board, week }: { kind: BoardKind; board: Board | null | undefined; week: WeekKind }): ReactNode {
  if (board === undefined) return <p style={{ ...v4type.body, color: color.label, marginTop: 26 }}>Loading the board…</p>
  if (board === null) return <Note text="The board didn’t load. It tries again when you come back." />
  const onlyYou = kind === 'friends' && board.entries.length <= 1
  if (onlyYou)
    return (
      <Empty
        mark={<MiyagiMark size={28} />}
        title="A board for you and your friends"
        line="Add a friend and you’ll see each other’s week here."
        action={<QuietButton label="Add a friend" icon={UserPlus} onClick={() => setPage('friends')} />}
      />
    )
  if (!board.entries.length) return <Note text="No one has passed a step yet this week. Yours could be the first." />
  return (
    <Section first title={kind === 'friends' ? (week === 'last' ? 'Last week' : 'This week') : 'Top 50 this week'}>
      <Table<Entry>
        label={kind === 'friends' ? 'Friends leaderboard' : 'Global leaderboard'}
        fixed
        rowKey={(e) => e.id}
        rows={board.entries}
        current={(e) => e.you}
        columns={[
          { key: 'rank', label: '', width: 44, cell: (e) => <span style={{ ...v4type.meta, color: e.rank ? color.text : color.faint, fontWeight: 550 }}>{e.rank ?? ''}</span> },
          {
            key: 'name',
            label: 'Name',
            cell: (e) => (
              <span className="flex min-w-0 items-center gap-[10px]" data-social-entry={e.you ? 'you' : e.id}>
                <Avatar initial={e.initial} size={24} you={e.you} />
                <span className="truncate" style={{ ...v4type.row, color: color.text }}>
                  {e.name}
                </span>
                {e.you && <Tag tone="out">You</Tag>}
              </span>
            )
          },
          {
            key: 'steps',
            label: 'Steps',
            width: 150,
            align: 'right',
            cell: (e) => <span style={{ ...v4type.meta, color: e.reps ? color.text : color.label }}>{e.reps ? e.reps : week === 'last' ? 'Rested' : 'Not yet this week'}</span>
          }
        ]}
      />
    </Section>
  )
}

function Rail({ kind, board, week }: { kind: BoardKind; board: Board | null | undefined; week: WeekKind }): ReactNode {
  const me = useSocial((s) => s.me)
  const note = useSocial((s) => s.note)
  const teen = me?.band === '13-17'
  const you = board?.you
  return (
    <>
      {you && (
        <Section first title={week === 'last' ? 'Your last week' : 'Your week'}>
          <Stats
            size="sm"
            items={[
              { value: you.reps, label: you.reps === 1 ? 'step passed' : 'steps passed' },
              ...(you.rank && (kind === 'friends' ? (board?.entries.length ?? 0) > 1 : you.rank <= 50) ? [{ value: ordinal(you.rank), label: kind === 'friends' ? `of ${board?.entries.length ?? 0} on your board` : `of ${you.of} this week` }] : [])
            ]}
          />
          <p className="m-0" style={{ ...v4type.body, color: color.label, marginTop: 12 }}>
            {kind === 'friends' ? friendsLine(board) : globalLine(board)}
          </p>
        </Section>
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
                {me?.global ? `Others see ${me.name} and your steps this week. Leave any time.` : `Off. If you join, others see ${me?.name ?? 'your name'} and your steps this week. Nothing else.`}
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

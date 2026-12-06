/**
 * Feature: library, playlists. One playlist's page, over the Library list (the shell's crumbs read Library / <name>):
 *
 *   header   the name (Rename edits it in place), the lesson count, and Start as the page's one primary: it starts
 *            the first lesson in order that is still on this Mac and not finished, through the Library's own
 *            library.start path (store.ts start: zero model calls)
 *   lessons  in playlist order; each row opens the lesson's preview, moves up or down (buttons, so keys work), or
 *            leaves the playlist (two taps). A lesson no longer in the library keeps its saved name, calmly unavailable.
 *   add      a picker of the library's lessons not in the playlist yet, with a search field
 *   delete   Delete playlist, two taps
 */
import { Play, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryItem, PlanState } from '../../../../../../../shared/contracts/events'
import { PrimaryButton, QuietButton } from '../../../core/ui/buttons'
import { color, radius2, surface, type2 } from '../../../core/theme'
import { PageHeader } from '../../shell/ui'
import { meta, SectionLabel, TableRow } from '../../plans/ui'
import { usePlans } from '../../plans/store'
import { pageTitle } from '../layout'
import { TOOL_NAME } from '../parts'
import { openDetail, start, useLibrary } from '../store'
import { cleanTitle, firstUnfinished, isFinished, TITLE_MAX, type Playlist } from './model'
import { lessonsLabel, MoveButtons, TwoTap } from './parts'
import { add, closePlaylist, deleteOne, moveDown, moveUp, remove, rename, setRenaming, usePlaylists } from './store'

/** Library ids whose plan lesson is done (a passed lesson the library row may not say is finished). */
export function doneIds(mine: PlanState[]): Set<string> {
  const out = new Set<string>()
  for (const p of mine)
    for (const l of p.lessons)
      if (l.state === 'done') {
        if (l.libraryId) out.add(l.libraryId)
        if (l.lessonId) out.add(l.lessonId)
      }
  return out
}

const lessonMeta = (i: LibraryItem): string => [i.tools[0] ? TOOL_NAME[i.tools[0]] : '', `${i.steps} ${i.steps === 1 ? 'step' : 'steps'}`, i.estMinutes ? `${i.estMinutes} min` : ''].filter(Boolean).join(' · ')

function NameField({ p }: { p: Playlist }): ReactNode {
  const [value, setValue] = useState(p.title)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const save = (): void => {
    if (cleanTitle(value)) rename(p.id, value)
    setRenaming(false)
  }
  return (
    <form
      data-playlist-rename
      className="flex min-w-0 items-center gap-[10px]"
      style={{ minHeight: 38 }}
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <input
        ref={ref}
        aria-label="Playlist name"
        value={value}
        maxLength={TITLE_MAX}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setRenaming(false)
          }
        }}
        className="min-w-0 flex-1"
        style={{ height: 38, padding: '0 10px', marginLeft: -10, borderRadius: radius2.control, background: surface.well, border: 0, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text, ...pageTitle, lineHeight: '38px', outline: 'none' }}
      />
    </form>
  )
}

function LessonRows({ p, items, done }: { p: Playlist; items: Map<string, LibraryItem>; done: Set<string> }): ReactNode {
  const loaded = useLibrary((s) => s.loaded)
  const template = '24px minmax(0,1fr) auto'
  return (
    <div role="table" aria-label={`${p.title} lessons`}>
      {p.items.map((it, n) => {
        const i = items.get(it.id)
        // Until the library answers, a lesson isn't called missing: it may just not be listed yet.
        const gone = loaded && !i
        const title = i?.title ?? it.title
        return (
          <TableRow key={it.id} template={template} height={48} onClick={i ? () => openDetail(i.id) : undefined} label={i ? `${title}. Open its preview.` : `${title}. No longer in your library.`} data={{ 'data-playlist-item': it.id }}>
            <span style={{ ...meta, color: color.faint }}>{n + 1}</span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate" style={{ fontWeight: 600, color: gone ? color.label : color.text }}>
                {title}
              </span>
              <span className="truncate" style={meta}>
                {gone ? 'No longer in your library' : i ? (isFinished(i, done) ? 'Finished' : lessonMeta(i)) : ''}
              </span>
            </span>
            <span className="flex items-center gap-[4px]">
              <MoveButtons title={title} first={n === 0} last={n === p.items.length - 1} onUp={() => moveUp(p.id, it.id)} onDown={() => moveDown(p.id, it.id)} />
              <TwoTap small label="Remove" armedLabel="Click again to remove" ariaLabel={`Remove ${title}`} data={`item:${it.id}`} onConfirm={() => remove(p.id, it.id)} />
            </span>
          </TableRow>
        )
      })}
    </div>
  )
}

/** The library's lessons not in this playlist yet, each with Add. */
function Picker({ p, onClose }: { p: Playlist; onClose: () => void }): ReactNode {
  const all = useLibrary((s) => s.items)
  const loaded = useLibrary((s) => s.loaded)
  const [q, setQ] = useState('')
  const inList = new Set(p.items.map((i) => i.id))
  const query = q.trim().toLowerCase()
  const left = all.filter((i) => !inList.has(i.id))
  const shown = left.filter((i) => !query || i.title.toLowerCase().includes(query))
  return (
    <section data-playlist-picker>
      <SectionLabel right={<QuietButton label="Done" onClick={onClose} />}>Add from your library</SectionLabel>
      {left.length > 0 && (
        <span className="relative mb-[8px] flex items-center">
          <Search aria-hidden size={14} strokeWidth={1.8} className="pointer-events-none absolute" style={{ left: 8, color: color.label }} />
          <input
            type="search"
            aria-label="Search your lessons"
            placeholder="Search your lessons"
            className="[&::-webkit-search-cancel-button]:hidden"
            value={q}
            onChange={(e) => setQ(e.target.value.slice(0, 120))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                if (q) setQ('')
                else onClose()
              }
            }}
            style={{ width: 260, height: 28, padding: '0 10px 0 28px', borderRadius: radius2.control, background: surface.well, border: 0, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text, fontSize: type2.sm, outline: 'none' }}
          />
        </span>
      )}
      {!loaded ? (
        <span style={meta}>Loading your lessons.</span>
      ) : left.length === 0 ? (
        <span style={meta}>{all.length ? 'Every saved lesson is already here.' : 'No saved lessons yet.'}</span>
      ) : shown.length === 0 ? (
        <span style={meta}>No lessons match.</span>
      ) : (
        <div role="table" aria-label="Your lessons">
          {shown.map((i) => (
            <TableRow key={i.id} template="minmax(0,1fr) auto" height={44} data={{ 'data-pick': i.id }}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate" style={{ fontWeight: 600 }}>
                  {i.title}
                </span>
                <span className="truncate" style={meta}>
                  {lessonMeta(i)}
                </span>
              </span>
              <QuietButton label="Add" icon={Plus} title={`Add ${i.title}`} onClick={() => add(p.id, { id: i.id, title: i.title })} />
            </TableRow>
          ))}
        </div>
      )}
    </section>
  )
}

export function PlaylistPage({ id }: { id: string }): ReactNode {
  const p = usePlaylists((s) => s.list.find((x) => x.id === id))
  const renaming = usePlaylists((s) => s.renaming)
  const all = useLibrary((s) => s.items)
  const starting = useLibrary((s) => s.starting)
  const startError = useLibrary((s) => s.startError)
  const mine = usePlans((s) => s.mine)
  const [picking, setPicking] = useState(false)
  const items = useMemo(() => new Map(all.map((i) => [i.id, i])), [all])
  const done = useMemo(() => doneIds(mine), [mine])

  if (!p)
    return (
      <div className="flex flex-col" style={{ gap: 16 }} data-playlist-page="">
        <PageHeader title="Playlist" />
        <span className="flex items-center gap-[12px]" style={meta}>
          This playlist is gone.
          <QuietButton label="Back to Library" onClick={closePlaylist} />
        </span>
      </div>
    )

  const next = firstUnfinished(p, all, done)
  const finishedAll = p.items.length > 0 && p.items.every((it) => {
    const i = items.get(it.id)
    return !!i && isFinished(i, done)
  })
  const lede = p.items.length === 0 ? 'Add lessons to start.' : finishedAll ? `${lessonsLabel(p.items.length)}. All finished.` : next ? `${lessonsLabel(p.items.length)}. Next: ${next.title}` : lessonsLabel(p.items.length)
  const error = startError && p.items.some((i) => i.id === startError.id) ? startError.text : undefined

  return (
    <div data-playlist-page={p.id} className="flex flex-col" style={{ gap: 28 }}>
      {renaming ? (
        <NameField key={p.id} p={p} />
      ) : (
        <PageHeader
          title={p.title}
          lede={lede}
          right={
            <>
              <QuietButton label="Rename" onClick={() => setRenaming(true)} />
              <PrimaryButton label="Start" icon={Play} disabled={!next || !!starting} busy={!!next && starting === next.id} onClick={() => next && void start(next.id)} />
            </>
          }
        />
      )}
      {error && (
        <span role="status" style={meta}>
          {error}
        </span>
      )}
      <section data-playlist-lessons>
        <SectionLabel count={p.items.length || undefined} right={picking ? undefined : <QuietButton label="Add lessons" icon={Plus} onClick={() => setPicking(true)} />}>
          Lessons
        </SectionLabel>
        {p.items.length === 0 ? <span style={meta}>No lessons yet. Add some from your library.</span> : <LessonRows p={p} items={items} done={done} />}
      </section>
      {picking && <Picker p={p} onClose={() => setPicking(false)} />}
      <div className="flex">
        <TwoTap label="Delete playlist" armedLabel="Click again to delete" data="playlist" onConfirm={() => deleteOne(p.id)} />
      </div>
    </div>
  )
}

/**
 * Feature: library, playlists. The Library's Playlists section: the learner's own playlists (made here, kept on this
 * Mac) and, beside them, the YouTube playlists the engine imported as plans (read-only here: they open on their
 * existing plan page). "New playlist" is a quiet action: the Library page's one primary stays New lesson.
 * No import or paste-link UI here (the launcher imports playlists).
 */
import { ListPlus } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LibraryItem } from '../../../../../../../shared/contracts/events'
import { QuietButton } from '../../../core/ui/buttons'
import { color, radius2, type2 } from '../../../core/theme'
import { meta, SectionLabel } from '../../plans/ui'
import type { Playlist } from './model'
import { lessonsLabel, PlaylistTile } from './parts'
import { newPlaylist, openPlaylist } from './store'

/** Make a playlist and open its page, with its name ready to type. */
export function startNewPlaylist(): void {
  const id = newPlaylist()
  if (id) openPlaylist(id, true)
}

function PlaylistCard({ p, items }: { p: Playlist; items: Map<string, LibraryItem> }): ReactNode {
  const next = p.items.find((i) => items.has(i.id))
  return (
    <button type="button" data-my-playlist={p.id} onClick={() => openPlaylist(p.id)} className="mg-v4-row flex min-w-0 cursor-pointer items-center gap-[18px] text-left" style={{ background: 'none', border: 0, padding: 0, borderRadius: radius2.card, color: color.text }}>
      <PlaylistTile />
      <span className="flex min-w-0 flex-1 flex-col" style={{ gap: 2 }}>
        <span className="truncate" style={{ fontSize: type2.md, lineHeight: '20px', fontWeight: 600 }}>
          {p.title}
        </span>
        <span className="truncate" style={meta}>
          {p.items.length ? lessonsLabel(p.items.length) : 'No lessons yet'}
        </span>
        {next && (
          <span className="truncate" style={meta}>
            First · {items.get(next.id)?.title ?? next.title}
          </span>
        )}
      </span>
    </button>
  )
}

/**
 * The section. `imported`: the engine's playlist plans, drawn by the Library as its plan cards (they open the plan page).
 * `empty`: show the section (with its one calm line) even with nothing in it, as the Playlists tab does.
 */
export function PlaylistsSection({ list, items, imported, cols, empty = false }: { list: Playlist[]; items: LibraryItem[]; imported: ReactNode[]; cols: number; empty?: boolean }): ReactNode {
  if (!empty && list.length === 0 && imported.length === 0) return null
  const byId = new Map(items.map((i) => [i.id, i]))
  return (
    <section data-playlists>
      <SectionLabel count={list.length + imported.length || undefined} right={<QuietButton label="New playlist" icon={ListPlus} onClick={startNewPlaylist} />}>
        Playlists
      </SectionLabel>
      {list.length === 0 && imported.length === 0 ? (
        <span style={meta}>Group lessons in the order you want them.</span>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, columnGap: 32, rowGap: 20 }}>
          {list.map((p) => (
            <PlaylistCard key={p.id} p={p} items={byId} />
          ))}
          {imported}
        </div>
      )}
    </section>
  )
}

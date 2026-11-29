/**
 * Feature: launcher. A pasted playlist's preview (drawn like LinkPreview: picture, what it is, one line), and the quiet
 * switch between "this video" and "the whole playlist" for a watch link that sits in a playlist. The footer's primary
 * ("Make it a playlist") is the one action; the switch is a plain text button, never a second primary.
 */
import { motion, useReducedMotion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { ListVideo } from 'lucide-react'
import type { PlaylistInfo } from '../../../../../../shared/contracts/events'
import { Thumb } from '../../core/ui/atoms'
import { color, fill, spring, v4, v4c, v4type } from '../../core/theme'
import { fade } from '../../core/ui/motion'
import { navKey } from './keys'
import { NavKey, PRESS } from './parts'
import { LINK_H } from './Rows'
import { previewMeta, type MakeState, type PlaylistLink } from './playlist'
import { thumbnailFor } from './youtube'

export function PlaylistPreview({ link, info, make, onPick }: { link: PlaylistLink; info?: PlaylistInfo; make: MakeState; onPick: () => void }): ReactNode {
  const reduce = useReducedMotion()
  const [broken, setBroken] = useState(false)
  const first = info?.videos[0]?.id ?? link.videoId
  const src = broken || !first ? undefined : thumbnailFor(first)
  const { title, meta } = previewMeta(info, make)
  return (
    <motion.button
      type="button"
      tabIndex={-1}
      data-playlist-preview={link.playlistId}
      className="relative flex w-full cursor-pointer items-center gap-[16px] text-left"
      style={{ height: LINK_H, padding: `0 ${v4.row.padX + 4}px 0 ${v4.row.padX + 2}px`, borderRadius: v4.radius.control, background: v4c.active, color: color.text }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      whileTap={PRESS}
      transition={{ y: spring, opacity: fade.in }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
    >
      <span className="relative shrink-0">
        <Thumb w={128} h={72} src={src} />
        {src && <img src={src} alt="" className="hidden" onError={() => setBroken(true)} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-[6px]" style={{ ...v4type.sec, color: color.label }}>
          <ListVideo size={13} strokeWidth={1.8} className="shrink-0" />
          YouTube playlist
        </span>
        <span className="mt-[3px] block truncate" style={{ fontSize: 15, lineHeight: '20px', fontWeight: 600, letterSpacing: '-0.005em', color: color.text }}>
          {title ?? `youtube.com/playlist?list=${link.playlistId}`}
        </span>
        <span className="mt-[2px] block truncate" style={{ ...v4type.meta, color: color.label }}>
          {meta}
        </span>
      </span>
      <NavKey>{navKey('enter')}</NavKey>
    </motion.button>
  )
}

/** "Use the whole playlist" / "Just this video": a quiet text button under the preview (no fill until hovered). */
export function PlaylistSwitch({ toPlaylist, onClick }: { toPlaylist: boolean; onClick: () => void }): ReactNode {
  return (
    <div className="flex" style={{ padding: '6px 0 0' }}>
      <motion.button
        type="button"
        tabIndex={-1}
        data-playlist-switch={toPlaylist ? 'playlist' : 'video'}
        className="flex h-[28px] shrink-0 cursor-pointer items-center gap-[6px] whitespace-nowrap px-[8px] text-[12.5px]"
        style={{ borderRadius: v4.radius.row }}
        initial={false}
        animate={{ backgroundColor: fill.clear, color: color.label }}
        whileHover={{ backgroundColor: v4c.hover, color: color.text }}
        whileTap={PRESS}
        transition={{ ...fade.tint, scale: spring }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        <ListVideo size={12} strokeWidth={1.8} className="shrink-0" />
        {toPlaylist ? 'Use the whole playlist' : 'Just this video'}
      </motion.button>
    </div>
  )
}

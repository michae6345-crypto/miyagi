/**
 * Feature: launch. The browser stage's stand-in for the native pill menu (Electron pops a real macOS menu from main,
 * so this never draws there). Same rows as the menu bar item. Chrome only: black like the island, neutral rows, the
 * launcher's keycap from bridge.platform.keys. Closes on a row, a click elsewhere or Esc.
 */
import { motion } from 'motion/react'
import { useEffect, type ReactNode } from 'react'
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { useKey } from '../../core/keys'
import { useLesson } from '../../core/lesson'
import { openLibrary, openSettings } from '../../core/surfaces'
import { color, fill, radius2, shadows, surface, type2 } from '../../core/theme'
import { Kbd } from '../../core/ui/atoms'
import { startTour } from '../tips/tourStore'
import { closeStageMenu, useStageMenu } from './web'
import { fade } from '../../core/ui/motion'

const W = 220

type Row = { label: string; run: () => void; key?: boolean }
/** main/features/launch.ts's End lesson: only while a lesson runs and the engine answers. */
const END_ROW: Row = { label: 'End lesson', run: () => bridge.send(cmd('end_lesson', {})) }
const rowsFor = (lessonOn: boolean): (Row | 'sep')[] => [
  { label: 'Open miyagi', run: () => void openLibrary() },
  { label: 'Start a lesson', run: () => bridge.emit('launcher:toggle'), key: true },
  ...(lessonOn ? [END_ROW] : []),
  { label: 'Show me around', run: () => startTour() },
  { label: 'Settings…', run: () => void openSettings() },
  'sep',
  { label: 'Quit miyagi', run: () => undefined }
]

export function StageMenu(): ReactNode {
  const launcherKey = useKey('launcher') ?? '' // live: the learner's own key when they rebound it
  const at = useStageMenu((s) => s.at)
  const lessonOn = useLesson((s) => s.connected && !!s.lesson)

  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeStageMenu()
    }
    const onDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-launch-menu]')) closeStageMenu()
    }
    addEventListener('keydown', onKey)
    addEventListener('pointerdown', onDown, true)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('pointerdown', onDown, true)
    }
  }, [at])

  if (!at) return null
  return (
    <motion.div
      data-launch-menu
      data-hit
      role="menu"
      aria-label="miyagi"
      className="pointer-events-auto absolute"
      style={{
        left: at.x,
        top: at.y,
        width: W,
        padding: 5,
        borderRadius: radius2.row,
        background: color.island,
        boxShadow: `${shadows.card}, inset 0 0 0 1px ${surface.border}`,
        transformOrigin: '0 0'
      }}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={fade.tint}
    >
      {rowsFor(lessonOn).map((r, i) =>
        r === 'sep' ? (
          <div key={`sep-${i}`} style={{ height: 1, margin: '5px 8px', background: fill.rule }} />
        ) : (
          <motion.button
            key={r.label}
            type="button"
            role="menuitem"
            className="flex w-full cursor-pointer items-center justify-between text-left"
            style={{ height: 28, padding: '0 9px', borderRadius: radius2.keycap, fontSize: type2.sm, color: color.text, backgroundColor: fill.clear }}
            whileHover={{ backgroundColor: fill.chipHover }}
            transition={fade.instant}
            onClick={() => {
              closeStageMenu()
              r.run()
            }}
          >
            <span>{r.label}</span>
            {r.key && <Kbd>{launcherKey}</Kbd>}
          </motion.button>
        )
      )}
    </motion.div>
  )
}

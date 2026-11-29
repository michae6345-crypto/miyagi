/**
 * Feature: drawer. A visible "Hide" on the surfaces a learner sees during a lesson (tester Eyuel, Nov 25: "every
 * overlay should have a hide feature"). It flips the one global switch (main/overlayHide.ts via core/overlayHidden.ts):
 * the panel, the island and its cards, spotlight boxes, circles, the buddy and the player all go at once, and the video
 * pauses. Nothing is torn down: the same key or the menu bar item brings everything back as it was.
 *
 *   hideKeyLabel()        the hide key's label (⌃⌥M on a Mac), built from common/shortcuts, never typed by hand
 *   hideTip()             "Hide miyagi. <key> or the menu bar brings it back"
 *   hideAllOverlays()     ask main to hide (bridge.invoke('overlays:toggle', true))
 *   <HideButton />        a small icon button with that tip as its label
 */
import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { EyeOff } from 'lucide-react'
import { bridge } from '../../bridge'
import { acceleratorLabel, hideOverlaysAccelerator } from '../../../../common/shortcuts'
import { toggleOverlays } from '../../core/overlayHidden'
import { color, radius2 } from '../../core/theme'
import { pressMotion } from '../../core/ui/motion'

const isMac = (): boolean => bridge.platform?.os !== 'win'

/** The hide key as the learner sees it, from the same accelerator main registers. */
export function hideKeyLabel(): string {
  const mac = isMac()
  return acceleratorLabel(hideOverlaysAccelerator(mac), mac)
}

/** The tooltip and aria label: what it does and how to bring it back. */
export const hideTip = (): string => `Hide miyagi. ${hideKeyLabel()} or the menu bar brings it back`

/** Hide every overlay (always "on", never a flip: a double click cannot bring them back by accident). */
export function hideAllOverlays(): void {
  toggleOverlays(true)
}

/** A quiet icon button: hides every miyagi overlay. data-hit so it takes the click in the click-through overlay. */
export function HideButton({ size = 32, part = 'hide-overlays' }: { size?: number; part?: string }): ReactNode {
  const tip = hideTip()
  return (
    <motion.button
      type="button"
      data-hit
      data-part={part}
      aria-label={tip}
      title={tip}
      className="mg-press pointer-events-auto grid shrink-0 cursor-pointer place-items-center"
      style={{ width: size, height: size, borderRadius: radius2.control, color: color.label }}
      whileHover={{ color: color.text }}
      {...pressMotion()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={hideAllOverlays}
    >
      <EyeOff size={size >= 28 ? 16 : 12} strokeWidth={1.6} aria-hidden />
    </motion.button>
  )
}

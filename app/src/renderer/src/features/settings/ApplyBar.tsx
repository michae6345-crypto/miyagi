/**
 * Feature: settings. The Apply bar: it rises from the bottom of Settings while a change waits (draft.ts), with how many
 * and two buttons, Discard and Apply (the page's one primary). After Apply it says "Applied" for a moment and leaves.
 * ⌘S (Ctrl+S on Windows) applies too. It grows from the bottom edge and goes back there; transform and opacity only.
 */
import { Check } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { color, radius2, surface, type2 } from '../../core/theme'
import { PrimaryButton, QuietButton } from '../../core/ui/buttons'
import { enter, fade } from '../../core/ui/motion'
import { applyDraft, discardDraft, useChanges, useDraft } from './draft'

const SHOWN_MS = 1600

export function ApplyBar(): ReactNode {
  const changes = useChanges()
  const applied = useDraft((d) => d.applied)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!applied) return
    setDone(true)
    const t = setTimeout(() => setDone(false), SHOWN_MS)
    return () => clearTimeout(t)
  }, [applied])
  useEffect(() => {
    if (!changes) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        applyDraft()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [changes])
  const show = changes > 0 || done
  return (
    <div className="pointer-events-none sticky bottom-0 z-10 flex justify-center" style={{ paddingBottom: 20, marginTop: 24 }}>
      <AnimatePresence>
        {show && (
          <motion.div
            key="bar"
            role="status"
            aria-live="polite"
            data-settings-apply={changes ? 'pending' : 'applied'}
            className="pointer-events-auto flex items-center"
            style={{ gap: 12, padding: '10px 10px 10px 18px', borderRadius: radius2.panel, background: surface.sheet, boxShadow: `${surface.shadow}, inset 0 0 0 1px ${surface.border}`, color: color.text }}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0, transition: enter() }}
            exit={{ opacity: 0, y: 16, transition: fade.out }}
          >
            {changes ? (
              <>
                <span style={{ fontSize: type2.md, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {changes} {changes === 1 ? 'change' : 'changes'} to apply
                </span>
                <QuietButton label="Discard" onClick={discardDraft} />
                <PrimaryButton label="Apply" onClick={applyDraft} />
              </>
            ) : (
              <span className="flex items-center" style={{ gap: 8, fontSize: type2.md, fontWeight: 600, paddingRight: 8, height: 32 }}>
                <span aria-hidden className="grid place-items-center" style={{ width: 20, height: 20, borderRadius: radius2.round, background: color.accent, color: color.onAccent }}>
                  <Check size={13} strokeWidth={3} />
                </span>
                Applied
              </span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/**
 * Feature: library. The lesson menu's toast (menuUndo.ts): "Removed from your library · Undo", "Link copied". Mounted
 * once in the Library window (LibraryWindow.tsx). Neutral chrome, bottom center, gone after its time; Undo sends
 * library.restore (menuModel.undoRemove). Draws nothing and holds no timer until the learner acts in a menu.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, type ReactNode } from 'react'
import { color, elevation, radius2, surface, type2 } from '../../core/theme'
import { MENU_COPY } from './menuOptions'
import { clearToast, undoRemove } from './menuModel'
import { canUndo, hostToasts, useMenuToast } from './menuUndo'

export function MenuToast(): ReactNode {
  const toast = useMenuToast((s) => s.toast)
  const reduced = useReducedMotion()
  useEffect(() => hostToasts(), [])
  useEffect(() => {
    if (!toast) return
    const tm = setTimeout(() => clearToast(toast.seq), Math.max(0, toast.until - Date.now()))
    return () => clearTimeout(tm)
  }, [toast])
  const undo = toast && canUndo(toast, Date.now())
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 flex justify-center" style={{ paddingBottom: 24, zIndex: 2147482000 }}>
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.seq}
            data-hit
            role="status"
            data-lesson-menu-toast
            className="pointer-events-auto flex items-center"
            style={{ gap: 12, minHeight: 36, padding: undo || toast.busy ? '0 6px 0 14px' : '0 14px', borderRadius: radius2.row, background: surface.sheet, color: color.text, fontSize: type2.sm, boxShadow: `${elevation.overlay}, inset 0 0 0 1px ${surface.border}` }}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <span>{toast.text}</span>
            {(undo || toast.busy) && (
              <button
                type="button"
                data-hit
                data-lesson-menu-undo
                disabled={toast.busy}
                aria-busy={toast.busy || undefined}
                className="mg-press cursor-pointer bg-transparent outline-offset-1 hover:bg-[var(--s-row-hover)] focus-visible:outline-2 focus-visible:outline-solid"
                style={{ height: 26, padding: '0 10px', border: 0, borderRadius: radius2.keycap, color: color.text, fontSize: type2.sm, fontWeight: 600, opacity: toast.busy ? 0.6 : 1, outlineColor: color.text }}
                onClick={() => void undoRemove()}
              >
                {MENU_COPY.undo}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

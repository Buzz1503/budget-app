import { useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Undo2, X } from 'lucide-react'
import useStore from '../store/useStore'

const DWELL_MS = 6000 // every toast, six seconds

/**
 * A brief line about what just happened, with a way back out of it.
 *
 * Six seconds rather than two: an Undo you have to catch is not an Undo, and
 * the whole point of offering one is that the tap which needs reversing was
 * usually a mis-tap noticed a moment later. It sits above the bottom nav so it
 * never covers the thing you just pressed.
 */
export default function Toast() {
  const toast = useStore((s) => s.toast)
  const dismissToast = useStore((s) => s.dismissToast)
  const runUndo = useStore((s) => s.runUndo)

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(dismissToast, DWELL_MS)
    return () => clearTimeout(id)
  }, [toast?.nonce, dismissToast])

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.nonce}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          // swipe it down to let it go early
          drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.05, bottom: 0.8 }}
          onDragEnd={(e, info) => { if (info.offset.y > 36 || info.velocity.y > 400) dismissToast() }}
          className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
          style={{ bottom: 'calc(var(--nav-h, 92px) + 12px)' }}
          data-testid="toast"
        >
          <div className="pointer-events-auto flex w-full max-w-sm items-center gap-2 rounded-full px-4 py-3"
            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-nav)' }}>
            <p className="min-w-0 flex-1 truncate text-[13px] font-bold leading-tight">{toast.message}</p>
            {toast.undo && (
              <button onClick={runUndo} data-testid="toast-undo"
                className="flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-xs font-black"
                style={{ background: 'color-mix(in srgb, var(--good) 12%, transparent)', color: 'var(--good)' }}>
                <Undo2 size={12} /> Undo
              </button>
            )}
            <button onClick={dismissToast} aria-label="Dismiss"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
              style={{ color: 'var(--text-2)' }}>
              <X size={13} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

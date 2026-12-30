import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence, useDragControls } from 'framer-motion'
import { useMotionLevel } from './Interact'
import { X } from 'lucide-react'
import { useVisualViewport, sheetMaxHeight, useKeyboardSafeFocus } from '../../lib/viewport'

/**
 * A bottom sheet that stays out from under the keyboard.
 *
 * Three parts in a column that never scrolls as a whole: the title, an optional
 * `pinned` strip, and the body. Anything the user has to keep seeing while they
 * type — a search field, above all — belongs in `pinned`, because the body
 * scrolls out from under it and the strip does not.
 */
// Where the last tap landed on a card: a sheet grows out of it and goes back into it.
let lastCard = null
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    const el = e.target?.closest?.('.card, [data-testid="stock-group"]')
    if (el && !el.closest('[data-testid="sheet"]')) {
      const r = el.getBoundingClientRect()
      lastCard = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: Date.now() }
    }
  }, true)
}

export default function Modal({ open, onClose, title, children, wide, pinned }) {
  const vp = useVisualViewport()
  const sheetRef = useRef(null)
  useKeyboardSafeFocus(sheetRef, open)
  const level = useMotionLevel()
  const drag = useDragControls()
  // the card this sheet opened from, if it was tapped just now
  const [from, setFrom] = useState(null)
  useEffect(() => {
    if (open) setFrom(lastCard && Date.now() - lastCard.at < 800 ? lastCard : null)
  }, [open])
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const grow = level === 'full' && from
    ? { y: Math.min(0, from.y - vh * 0.7), x: from.x - (typeof window !== 'undefined' ? window.innerWidth / 2 : 0), scale: 0.82, opacity: 0 }
    : level === 'off' ? { opacity: 1 } : { y: 60, opacity: 0, scale: 0.98 }

  // Escape closes it, the way every other sheet on the phone does — but it
  // dismisses one layer at a time. With a term explanation open on top, Escape
  // belongs to the tooltip; closing the whole sheet out from under it would
  // lose whatever the user was in the middle of.
  useEffect(() => {
    if (!open || !onClose) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('[role="tooltip"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6"
          // pinned to the visual viewport, not the window: with the keyboard up
          // those are two different rectangles and only one of them is on screen.
          // bottom:auto so the explicit height wins over inset-0's bottom:0.
          style={{ top: vp.offsetTop, bottom: 'auto', height: vp.height }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-black/60" onClick={onClose} />
          <motion.div
            ref={sheetRef}
            data-testid="sheet"
            className={`card relative flex w-full flex-col overflow-hidden ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} rounded-b-none sm:rounded-b-[var(--r-lg)]`}
            style={{ background: 'var(--surface-solid)', maxHeight: sheetMaxHeight(vp) }}
            initial={grow}
            animate={{ y: 0, x: 0, opacity: 1, scale: 1 }}
            exit={level === 'full' && from ? { ...grow, transition: { type: 'spring', stiffness: 420, damping: 36 } } : level === 'off' ? { opacity: 0, transition: { duration: 0 } } : { y: 40, opacity: 0 }}
            transition={level === 'off' ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 28 }}
            // drag down from the top strip to close; it rubber-bands upwards
            drag={onClose && level !== 'off' ? 'y' : false} dragListener={false} dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.08, bottom: 0.9 }}
            onDragEnd={(_, info) => { if (info.offset.y > 110 || info.velocity.y > 650) onClose?.() }}
          >
            <div className="flex shrink-0 cursor-grab justify-center pt-2" onPointerDown={(e) => drag.start(e)} style={{ touchAction: 'none' }} aria-hidden="true">
              <span className="h-1 w-9 rounded-full" style={{ background: 'var(--text-3)', opacity: 0.5 }} />
            </div>
            <div className="flex shrink-0 items-center justify-between px-5 pb-3 pt-3" onPointerDown={(e) => { if (!e.target.closest('button')) drag.start(e) }} style={{ touchAction: 'none' }}>
              <h2 className="text-lg font-black tracking-tight">{title}</h2>
              {onClose && (
                <button onClick={onClose} className="rounded-full p-2" style={{ background: 'var(--surface-sunk)' }} aria-label="Close">
                  <X size={16} />
                </button>
              )}
            </div>

            {pinned && (
              <div className="shrink-0 px-5 pb-3" data-testid="sheet-pinned">
                {pinned}
              </div>
            )}

            <div
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5"
              data-testid="sheet-body"
              // the home indicator sits over the last row otherwise
              style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 20px)' }}
            >
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// The interaction engine's components, shared by every screen: the motion
// level, press physics, swipe rows, long-press context menus, numbers that
// roll, rings that fill on a spring, the celebration burst, the ambient glow,
// skeletons, pull to refresh and empty states. The rules are in lib/interact.js.

import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence, MotionConfig, useMotionValue, useTransform, animate, useReducedMotion } from 'framer-motion'
import useStore from '../../store/useStore'
import { haptic, setFeedbackLevel } from '../../lib/feedback'
import { motionLevel, springFor, swipeState, crossedThreshold, ambientFor } from '../../lib/interact'

// ---------------------------------------------------------------- motion level

const LevelContext = createContext('full')
/** 'full' | 'calm' | 'off', from Settings and iOS Reduce Motion. */
export const useMotionLevel = () => useContext(LevelContext)

/**
 * Wraps the app: works out the motion level, tells the haptics about it, marks
 * <html data-motion> for the CSS, and makes framer-motion drop movement (Calm)
 * or every animation (Off).
 */
export function MotionRoot({ children }) {
  const pref = useStore((s) => s.settings?.motion || 'full')
  const hapticsOn = useStore((s) => s.settings?.haptics !== false)
  const reduce = useReducedMotion()
  const level = motionLevel(pref, !!reduce)
  useEffect(() => {
    setFeedbackLevel(level, hapticsOn)
    if (typeof document !== 'undefined') document.documentElement.dataset.motion = level
  }, [level, hapticsOn])
  return (
    <LevelContext.Provider value={level}>
      <MotionConfig reducedMotion={level === 'full' ? 'never' : 'always'} transition={level === 'off' ? { duration: 0 } : undefined}>
        {children}
      </MotionConfig>
    </LevelContext.Provider>
  )
}

// ---------------------------------------------------------------- press

/** A button that compresses to 0.96 and springs back, with a press haptic. */
export function Press({ as = 'button', onClick, hapticKind = 'press', scale = 0.96, children, ...rest }) {
  const level = useMotionLevel()
  const Tag = motion[as]
  return (
    <Tag whileTap={level === 'full' ? { scale } : undefined} transition={springFor(level, { stiffness: 600, damping: 22 })}
      onClick={(e) => { if (hapticKind) haptic(hapticKind); onClick?.(e) }} {...rest}>
      {children}
    </Tag>
  )
}

// ---------------------------------------------------------------- long press

/**
 * A long press (420 ms, cancelled by moving 8 px or letting go). Returns
 * pointer handlers and a click guard so the tap after a long press does nothing.
 */
export function useLongPress(onLong, { ms = 420, disabled = false } = {}) {
  const timer = useRef(null)
  const start = useRef(null)
  const fired = useRef(false)
  const clear = () => { clearTimeout(timer.current); timer.current = null }
  useEffect(() => clear, [])
  if (disabled) return {}
  return {
    onPointerDown: (e) => {
      fired.current = false
      start.current = { x: e.clientX, y: e.clientY }
      const target = e.currentTarget
      clear()
      timer.current = setTimeout(() => { fired.current = true; onLong(target) }, ms)
    },
    onPointerMove: (e) => {
      if (!start.current || !timer.current) return
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8) clear()
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e) => e.preventDefault(),
    onClickCapture: (e) => { if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false } },
  }
}

/**
 * iOS-style context menu: long press lifts a copy of the item over a blurred
 * background, with its actions underneath. `actions` [{ label, icon, onSelect,
 * tone, testid, hidden }].
 */
export function ContextMenu({ actions = [], children, className, style, disabled = false, testid, preview = null, as = 'div' }) {
  const [open, setOpen] = useState(null) // the item's rect
  const level = useMotionLevel()
  const visible = actions.filter((a) => a && !a.hidden)
  const press = useLongPress((el) => {
    haptic('press')
    const r = el.getBoundingClientRect()
    setOpen({ top: r.top, left: r.left, width: r.width, height: r.height })
  }, { disabled: disabled || visible.length === 0 })
  const Tag = as
  return (
    <>
      <Tag className={className} style={{ ...style, WebkitTouchCallout: 'none', userSelect: 'none' }} data-testid={testid} {...press}>
        {children}
      </Tag>
      {open && typeof document !== 'undefined' && createPortal(
        <ContextOverlay rect={open} level={level} actions={visible} onClose={() => setOpen(null)}>
          {preview || children}
        </ContextOverlay>,
        document.body,
      )}
    </>
  )
}

function ContextOverlay({ rect, actions, onClose, children, level }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844
  const menuH = actions.length * 48 + 12
  // the lifted item stays where it was, unless the menu would fall off the screen
  const top = Math.max(16, Math.min(rect.top, vh - menuH - rect.height - 40))
  const spring = springFor(level, { stiffness: 520, damping: 32 })
  return (
    <motion.div className="fixed inset-0 z-[80]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      data-testid="context-menu" role="dialog" aria-modal="true">
      <div className="absolute inset-0" onClick={onClose} aria-hidden
        style={{ background: 'rgba(4, 6, 12, 0.55)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }} />
      <motion.div className="pointer-events-none absolute" style={{ top, left: rect.left, width: rect.width }}
        initial={{ scale: 1 }} animate={{ scale: 1.03 }} transition={spring}>
        <div className="rounded-[20px]" style={{ background: 'var(--surface-solid)', boxShadow: '0 18px 50px rgba(0,0,0,0.55)' }}>{children}</div>
      </motion.div>
      <motion.div className="absolute overflow-hidden rounded-[14px]" role="menu"
        style={{ top: top + rect.height + 12, left: Math.max(16, rect.left), width: Math.min(260, rect.width), background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
        initial={{ opacity: 0, scale: 0.9, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={spring}>
        <div className="rows">
          {actions.map((a) => {
            const Icon = a.icon
            return (
              <button key={a.label} role="menuitem" data-testid={a.testid}
                onClick={() => { onClose(); haptic('press'); a.onSelect?.() }}
                className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold"
                style={{ color: a.tone || 'var(--text)' }}>
                <span className="min-w-0 flex-1">{a.label}</span>
                {Icon && <Icon size={17} style={{ color: a.tone || 'var(--text-2)' }} />}
              </button>
            )
          })}
        </div>
      </motion.div>
    </motion.div>
  )
}

// ---------------------------------------------------------------- swipe rows

/**
 * A row you can swipe: right to log, left to skip. The row fills with colour
 * and the icon grows as it travels; a tick marks the commit point; letting go
 * before it springs back.
 */
export function SwipeRow({ onLog, onSkip, canLog = true, canSkip = true, logLabel = 'Log', skipLabel = 'Skip', logIcon: LogIcon, skipIcon: SkipIcon, children, testid, className = '' }) {
  const level = useMotionLevel()
  const ref = useRef(null)
  const x = useMotionValue(0)
  const width = () => ref.current?.offsetWidth || 360
  const last = useRef(0)
  const [state, setState] = useState({ dir: null, progress: 0, committed: false })
  const enabled = (canLog && !!onLog) || (canSkip && !!onSkip)
  const fill = useTransform(x, (v) => Math.min(1, Math.abs(v) / 110))
  const iconScale = useTransform(fill, [0, 1], [0.6, 1.15])

  const onDrag = (_, info) => {
    const dx = info.offset.x
    const st = swipeState(dx, width(), { canLog: canLog && !!onLog, canSkip: canSkip && !!onSkip })
    if (crossedThreshold(last.current, dx, width()) && st.dir) haptic('tick')
    last.current = dx
    setState(st)
  }
  const onDragEnd = (_, info) => {
    const st = swipeState(info.offset.x, width(), { canLog: canLog && !!onLog, canSkip: canSkip && !!onSkip })
    last.current = 0
    setState({ dir: null, progress: 0, committed: false })
    animate(x, 0, springFor(level, { stiffness: 500, damping: 34 }))
    if (!st.committed) return
    if (st.dir === 'log') onLog?.()
    if (st.dir === 'skip') onSkip?.()
  }

  const bg = state.dir === 'log' ? 'var(--good)' : state.dir === 'skip' ? 'var(--warn)' : 'transparent'
  return (
    <div ref={ref} className={`relative overflow-hidden ${className}`} data-testid={testid} data-swipe={state.dir || undefined}>
      {state.dir && (
        <motion.div aria-hidden className={`absolute inset-0 flex items-center px-5 ${state.dir === 'log' ? 'justify-start' : 'justify-end'}`}
          style={{ background: `color-mix(in srgb, ${bg} ${state.committed ? 34 : 16}%, transparent)` }}>
          <motion.span className="flex items-center gap-1.5 text-[13px] font-black" style={{ scale: iconScale, color: bg }}>
            {state.dir === 'log' ? <>{LogIcon && <LogIcon size={18} />}{logLabel}</> : <>{skipLabel}{SkipIcon && <SkipIcon size={18} />}</>}
          </motion.span>
        </motion.div>
      )}
      <motion.div drag={enabled && level !== 'off' ? 'x' : false} dragDirectionLock dragConstraints={{ left: 0, right: 0 }} dragElastic={0.7}
        dragSnapToOrigin={false} style={{ x, touchAction: 'pan-y' }} onDrag={onDrag} onDragEnd={onDragEnd} className="relative">
        {children}
      </motion.div>
    </div>
  )
}

// ---------------------------------------------------------------- living numbers

/** A value whose digits roll to their new place (tabular, so nothing shifts). */
export function RollingNumber({ value, className, style, testid }) {
  const level = useMotionLevel()
  const text = String(value ?? '')
  const chars = text.split('')
  // Off, or nothing to roll: plain text
  if (level === 'off' || !/\d/.test(text)) return <span className={`num ${className || ''}`} style={style} data-testid={testid}>{text}</span>
  return (
    <span className={`num relative inline-flex overflow-hidden ${className || ''}`} style={{ ...style, lineHeight: 1.15, height: '1.15em', verticalAlign: '-0.24em' }} data-testid={testid}>
      {/* the value as text, for VoiceOver, copy and anything that reads the page; the columns are drawn */}
      <span className="rn-text">{text}</span>
      {chars.map((c, i) => {
        const key = chars.length - i // from the right, so units stay put as the value grows
        if (!/\d/.test(c)) return <span key={`s${key}`} aria-hidden="true" className="rn-glyph" data-c={c} />
        return <Digit key={`d${key}`} d={Number(c)} level={level} />
      })}
    </span>
  )
}

function Digit({ d, level }) {
  return (
    <span aria-hidden="true" className="relative inline-block" style={{ height: '1.15em', width: '0.62em' }}>
      <motion.span className="absolute left-0 top-0 flex flex-col" initial={false}
        animate={{ y: `${-d * 1.15}em` }} transition={springFor(level, { stiffness: 300, damping: 26 })}>
        {DIGITS.map((n) => <span key={n} className="rn-glyph" data-c={n} style={{ height: '1.15em' }} />)}
      </motion.span>
    </span>
  )
}
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/** A ring that fills on a spring; `bounce` changing makes it pop once. */
export function SpringRing({ value, max = 1, size = 56, stroke = 6, color = 'var(--accent)', track = 'var(--surface-sunk)', bounce, children, testid }) {
  const level = useMotionLevel()
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(1, max ? (value || 0) / max : 0))
  return (
    <motion.div className="relative shrink-0" style={{ width: size, height: size }} data-testid={testid}
      key={level === 'full' ? bounce : undefined}
      initial={level === 'full' && bounce ? { scale: 1.18 } : false} animate={{ scale: 1 }}
      transition={springFor(level, { stiffness: 380, damping: 12 })}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          initial={false} animate={{ strokeDashoffset: c * (1 - pct) }}
          transition={springFor(level, { stiffness: 120, damping: 18 })} />
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </motion.div>
  )
}

/** A bar that fills on a spring. */
export function SpringBar({ value, max = 1, color = 'var(--accent)', height = 6, testid }) {
  const level = useMotionLevel()
  const pct = Math.max(0, Math.min(1, max ? (value || 0) / max : 0))
  return (
    <div className="w-full overflow-hidden rounded-full" style={{ height, background: 'var(--surface-sunk)' }} data-testid={testid}>
      <motion.div className="h-full rounded-full" style={{ background: color, originX: 0 }} initial={false}
        animate={{ scaleX: pct }} transition={springFor(level, { stiffness: 140, damping: 20 })} />
    </div>
  )
}

// ---------------------------------------------------------------- celebration

/** A short burst of accent particles from the centre, once per `fire` value. Full motion only. */
export function Burst({ fire, big = false, color = 'var(--accent)' }) {
  const level = useMotionLevel()
  const [shown, setShown] = useState(null)
  useEffect(() => {
    if (!fire || level !== 'full') return undefined
    setShown(fire)
    const id = setTimeout(() => setShown(null), 900)
    return () => clearTimeout(id)
  }, [fire, level])
  const n = big ? 22 : 14
  const parts = useMemo(() => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + (i % 2 ? 0.2 : 0)
    const d = (big ? 54 : 38) + (i % 3) * 8
    return { x: Math.cos(a) * d, y: Math.sin(a) * d, s: 3 + (i % 3) }
  }), [n, big])
  if (!shown) return null
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center" data-testid="burst">
      {parts.map((p, i) => (
        <motion.i key={`${shown}-${i}`} className="absolute block rounded-full" style={{ width: p.s, height: p.s, background: color }}
          initial={{ x: 0, y: 0, opacity: 1, scale: 1 }} animate={{ x: p.x, y: p.y, opacity: 0, scale: 0.4 }}
          transition={{ duration: 0.7, ease: [0.2, 0.7, 0.3, 1] }} />
      ))}
    </span>
  )
}

/**
 * The glow behind Today: cool at dawn, neutral by day, warm in the evening,
 * deep at night, and accent green for a moment when a slot completes.
 */
export function AmbientGlow({ flash = 0 }) {
  const level = useMotionLevel()
  const [phase, setPhase] = useState(() => ambientFor())
  useEffect(() => {
    const id = setInterval(() => setPhase(ambientFor()), 5 * 60000)
    return () => clearInterval(id)
  }, [])
  const [green, setGreen] = useState(false)
  useEffect(() => {
    if (!flash || level === 'off') return undefined
    setGreen(true)
    const id = setTimeout(() => setGreen(false), 900)
    return () => clearTimeout(id)
  }, [flash, level])
  const tone = green ? 'var(--lime)' : { dawn: '#5b8cff', day: '#8a93a8', evening: '#ff9a4a', night: '#4b3fa8' }[phase]
  return (
    <motion.div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[420px]" data-testid="ambient" data-phase={phase}
      animate={{ opacity: green ? 0.32 : 0.14 }} transition={{ duration: level === 'off' ? 0 : 0.6 }}
      style={{ background: `radial-gradient(70% 60% at 50% 0%, ${tone}, transparent 70%)`, transition: level === 'off' ? 'none' : 'background 1.2s ease' }} />
  )
}

// ---------------------------------------------------------------- loading and empty

/** Placeholder shapes while a screen loads, in place of a spinner or a blank card. */
export function Skeleton({ rows = 3, header = true, testid = 'skeleton' }) {
  return (
    <div className="space-y-3" data-testid={testid} aria-busy="true" aria-label="Loading">
      {header && <div className="skel h-8 w-2/3 rounded-[10px]" />}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="card flex items-center gap-3 p-4">
          <div className="skel h-10 w-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skel h-3.5 w-1/2 rounded-full" />
            <div className="skel h-3 w-1/3 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** One line and one button, never a blank card. */
export function EmptyState({ line, action, onAction, testid = 'empty-state' }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-5 py-6 text-center" data-testid={testid}>
      <p className="text-[15px] font-semibold" style={{ color: 'var(--text-2)' }}>{line}</p>
      {action && onAction && (
        <Press onClick={onAction} className="btn-primary rounded-full px-4 py-2.5 text-[13px] font-black">{action}</Press>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- pull to refresh

const PULL_AT = 72

/** The Pepito mark: a drop with a plus, drawn as it is pulled, spinning while it syncs. */
export function PepitoMark({ progress = 1, spinning = false, size = 28 }) {
  return (
    <motion.svg width={size} height={size} viewBox="0 0 28 28" aria-hidden
      animate={spinning ? { rotate: 360 } : { rotate: progress * 220 }}
      transition={spinning ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : { duration: 0 }}>
      <circle cx="14" cy="14" r="11" fill="none" stroke="var(--surface-sunk)" strokeWidth="3" />
      <circle cx="14" cy="14" r="11" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round"
        strokeDasharray={69.1} strokeDashoffset={69.1 * (1 - Math.min(1, progress) * 0.8)} transform="rotate(-90 14 14)" />
      <path d="M14 9.5v9M9.5 14h9" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" opacity={Math.min(1, progress)} />
    </motion.svg>
  )
}

/**
 * Pull down at the top of the page to refresh. Rubber-bands past the point,
 * ticks when it will fire, and shows the Pepito mark while `onRefresh` runs.
 */
export function PullToRefresh({ onRefresh, children, testid = 'pull-refresh' }) {
  const level = useMotionLevel()
  const [pull, setPull] = useState(0)
  const [busy, setBusy] = useState(false)
  const start = useRef(null)
  const armed = useRef(false)
  const onTouchStart = (e) => {
    if (busy || window.scrollY > 0) { start.current = null; return }
    start.current = e.touches[0].clientY
    armed.current = false
  }
  const onTouchMove = (e) => {
    if (start.current == null) return
    const dy = e.touches[0].clientY - start.current
    if (dy <= 0) { setPull(0); return }
    const eased = dy < PULL_AT ? dy : PULL_AT + (dy - PULL_AT) * 0.35 // rubber band
    const nowArmed = eased >= PULL_AT
    if (nowArmed !== armed.current) { armed.current = nowArmed; haptic('tick') }
    setPull(Math.min(eased, 130))
  }
  const finish = useCallback(async () => {
    const go = pull >= PULL_AT
    start.current = null
    if (!go) { setPull(0); return }
    setBusy(true)
    setPull(PULL_AT * 0.75)
    try { await onRefresh?.() } finally {
      setBusy(false)
      setPull(0)
    }
  }, [pull, onRefresh])
  const shown = busy || pull > 4
  return (
    <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={finish} onTouchCancel={finish} data-testid={testid}>
      <motion.div className="flex items-end justify-center overflow-hidden" animate={{ height: shown ? Math.max(pull, busy ? 48 : 0) : 0 }}
        transition={level === 'off' ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }} aria-hidden={!shown}>
        {shown && <div className="pb-2"><PepitoMark progress={pull / PULL_AT} spinning={busy} /></div>}
      </motion.div>
      {children}
    </div>
  )
}

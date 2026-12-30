// The interaction engine's rules, kept pure so they can be tested: how much
// motion and haptics the app uses, when a swipe commits, and the hidden audit
// trail of undone actions. The components live in components/ui/Interact.jsx.

/** In-app "Motion and haptics": Full, Calm (fades, the important haptics), Off. */
export const MOTION_LEVELS = ['full', 'calm', 'off']
export const MOTION_LABEL = { full: 'Full', calm: 'Calm', off: 'Off' }

/**
 * The level in force: the in-app setting, and iOS Reduce Motion, which never
 * allows more than Calm.
 */
export function motionLevel(pref, systemReduce = false) {
  const p = MOTION_LEVELS.includes(pref) ? pref : 'full'
  if (p === 'off') return 'off'
  if (systemReduce) return 'calm'
  return p
}

export const HAPTIC_KINDS = ['tick', 'press', 'log', 'complete', 'undo', 'warn', 'vialOpen']
// Calm keeps the haptics that say something happened, and drops the texture
const CALM_HAPTICS = new Set(['log', 'complete', 'undo', 'warn', 'vialOpen'])

/** May this haptic play? Off: none. Calm: only the meaningful ones. The older Haptics switch still turns them all off. */
export function hapticAllowed(kind, level = 'full', hapticsOn = true) {
  if (!hapticsOn || level === 'off') return false
  if (!HAPTIC_KINDS.includes(kind)) return false
  return level === 'full' || CALM_HAPTICS.has(kind)
}

/** Vibration patterns for browsers that have navigator.vibrate (ms on, off, on). */
export const WEB_PATTERN = {
  tick: 6, press: 10, log: [14, 60, 10], complete: [10, 50, 14, 50, 22], undo: [10, 60, 14], warn: [24, 80, 24], vialOpen: 16,
}

/** Map the older haptic(pattern) calls to a designed kind. */
export function kindOf(pattern) {
  if (HAPTIC_KINDS.includes(pattern)) return pattern
  if (pattern === 'success') return 'log'
  if (pattern === 'skip' || pattern === 'light') return 'press'
  return 'tick'
}

/** Springs for each level: Full bounces, Calm settles without overshoot, Off jumps. */
export function springFor(level, { stiffness = 420, damping = 30 } = {}) {
  if (level === 'off') return { duration: 0 }
  if (level === 'calm') return { type: 'tween', duration: 0.18, ease: 'easeOut' }
  return { type: 'spring', stiffness, damping }
}

// ---------------------------------------------------------------- swipe rows

/** How far a row has to travel before letting go logs or skips it. */
export function swipeThreshold(width = 360) {
  return Math.max(72, Math.min(120, Math.round(width * 0.28)))
}

/**
 * Where a drag stands. Right is Log, left is Skip (when allowed). `progress`
 * runs 0 to 1 up to the commit point, `committed` is true past it.
 */
export function swipeState(dx, width = 360, { canLog = true, canSkip = true } = {}) {
  const t = swipeThreshold(width)
  const dir = dx > 0 && canLog ? 'log' : dx < 0 && canSkip ? 'skip' : null
  if (!dir) return { dir: null, progress: 0, committed: false, threshold: t }
  const progress = Math.min(1, Math.abs(dx) / t)
  return { dir, progress, committed: Math.abs(dx) >= t, threshold: t }
}

/** Crossing the commit point in either direction is what the haptic marks. */
export function crossedThreshold(prevDx, dx, width = 360) {
  const t = swipeThreshold(width)
  return (Math.abs(prevDx) >= t) !== (Math.abs(dx) >= t)
}

// ---------------------------------------------------------------- undo audit

export const AUDIT_DAYS = 30

/** Add an undone action to the audit trail and drop anything older than 30 days. */
export function addAudit(list = [], entry, now = new Date()) {
  const cutoff = now.getTime() - AUDIT_DAYS * 86400000
  const kept = (list || []).filter((e) => new Date(e.undoneAt || e.at).getTime() >= cutoff)
  return [...kept, { id: `ua-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`, undoneAt: now.toISOString(), ...entry }]
}

/** Drop audit entries past 30 days (run on start). */
export function pruneAudit(list = [], now = new Date()) {
  const cutoff = now.getTime() - AUDIT_DAYS * 86400000
  return (list || []).filter((e) => new Date(e.undoneAt || e.at).getTime() >= cutoff)
}

// ---------------------------------------------------------------- time of day

/** The ambient glow behind Today: cool dawn, neutral day, warm evening, deep night. */
export function ambientFor(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60
  if (h >= 5 && h < 9) return 'dawn'
  if (h >= 9 && h < 17) return 'day'
  if (h >= 17 && h < 21.5) return 'evening'
  return 'night'
}

/** "Morning", "Afternoon", "Evening", "Late" by the clock. */
export function greetingFor(date = new Date()) {
  const h = date.getHours()
  if (h >= 4 && h < 12) return 'Morning'
  if (h >= 12 && h < 17) return 'Afternoon'
  if (h >= 17 && h < 23) return 'Evening'
  return 'Late night'
}

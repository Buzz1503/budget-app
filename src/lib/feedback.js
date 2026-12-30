import { kindOf, hapticAllowed, WEB_PATTERN } from './interact'
// Optional haptics + sound. Both degrade silently if unavailable or disabled.
let audioCtx = null

// iOS web views have no navigator.vibrate: the iPhone app asks the native
// side (PepitoBridge.haptic, UIKit feedback generators) instead.
// (the import sits behind the build constant so none of it reaches the web build)
let bridge = null
const nativeHaptic = __NATIVE__
  ? async (kind) => {
    try {
      if (!bridge) bridge = { b: (await import('../native/runtime')).PepitoBridge }
      await bridge.b.haptic({ kind })
    } catch { /* no plugin */ }
  }
  : null

// The motion level in force (App keeps it in step with the setting and iOS
// Reduce Motion); haptics read it here so no component has to pass it down.
let level = 'full'
let hapticsOn = true
export function setFeedbackLevel(next, on = true) { level = next; hapticsOn = on !== false }
export function feedbackLevel() { return level }

/**
 * A tap you can feel, by kind: tick, press, log, complete, undo, warn, vialOpen
 * (src/lib/interact.js). On the iPhone each is a designed Core Haptics pattern
 * (PepitoHaptics.swift); on the web a short vibration where there is one. The
 * older calls ('success', 'skip', a number) map to the nearest kind.
 */
export function haptic(pattern = 'press') {
  const kind = kindOf(pattern)
  if (!hapticAllowed(kind, level, hapticsOn)) return
  try {
    if (nativeHaptic) { void nativeHaptic(kind); return }
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(WEB_PATTERN[kind] ?? 10)
  } catch { /* unsupported */ }
}

export function blip(kind = 'log') {
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    audioCtx = audioCtx || new AC()
    if (audioCtx.state === 'suspended') audioCtx.resume()
    const now = audioCtx.currentTime
    const notes = kind === 'levelup' ? [523, 659, 784, 1047] : kind === 'fullday' ? [659, 880] : [660]
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'triangle'
      osc.frequency.value = freq
      const start = now + i * 0.08
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22)
      osc.connect(gain).connect(audioCtx.destination)
      osc.start(start)
      osc.stop(start + 0.24)
    })
  } catch { /* audio blocked */ }
}

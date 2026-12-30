import { describe, it, expect } from 'vitest'
import { motionLevel, hapticAllowed, kindOf, swipeState, swipeThreshold, crossedThreshold, addAudit, pruneAudit, ambientFor, greetingFor, springFor, HAPTIC_KINDS } from './interact'

describe('motion and haptics levels', () => {
  it('Reduce Motion caps Full at Calm; Off stays Off', () => {
    expect(motionLevel('full', false)).toBe('full')
    expect(motionLevel('full', true)).toBe('calm')
    expect(motionLevel('calm', false)).toBe('calm')
    expect(motionLevel('off', true)).toBe('off')
    expect(motionLevel(undefined, false)).toBe('full')
  })
  it('Full plays every haptic, Calm only the meaningful ones, Off none', () => {
    for (const k of HAPTIC_KINDS) expect(hapticAllowed(k, 'full')).toBe(true)
    expect(hapticAllowed('tick', 'calm')).toBe(false)
    expect(hapticAllowed('press', 'calm')).toBe(false)
    expect(hapticAllowed('log', 'calm')).toBe(true)
    expect(hapticAllowed('complete', 'calm')).toBe(true)
    for (const k of HAPTIC_KINDS) expect(hapticAllowed(k, 'off')).toBe(false)
    expect(hapticAllowed('log', 'full', false)).toBe(false) // the Haptics switch still turns them off
  })
  it('older calls map to a designed kind', () => {
    expect(kindOf('success')).toBe('log')
    expect(kindOf('skip')).toBe('press')
    expect(kindOf(8)).toBe('tick')
    expect(kindOf('vialOpen')).toBe('vialOpen')
  })
  it('springs: Full bounces, Calm a short fade, Off instant', () => {
    expect(springFor('full').type).toBe('spring')
    expect(springFor('calm').type).toBe('tween')
    expect(springFor('off').duration).toBe(0)
  })
})

describe('swipe rows', () => {
  it('right logs, left skips, past the threshold commits', () => {
    const t = swipeThreshold(360)
    expect(t).toBe(101)
    expect(swipeState(40, 360)).toMatchObject({ dir: 'log', committed: false })
    expect(swipeState(t, 360)).toMatchObject({ dir: 'log', committed: true, progress: 1 })
    expect(swipeState(-t - 5, 360)).toMatchObject({ dir: 'skip', committed: true })
    expect(swipeState(-200, 360, { canSkip: false })).toMatchObject({ dir: null, committed: false })
    expect(swipeState(200, 360, { canLog: false }).dir).toBe(null)
  })
  it('the haptic marks crossing the commit point, either way', () => {
    expect(crossedThreshold(90, 105, 360)).toBe(true)
    expect(crossedThreshold(105, 90, 360)).toBe(true)
    expect(crossedThreshold(20, 60, 360)).toBe(false)
  })
  it('the threshold stays between 72 and 120 px', () => {
    expect(swipeThreshold(100)).toBe(72)
    expect(swipeThreshold(1000)).toBe(120)
  })
})

describe('the undo audit trail', () => {
  it('keeps undone actions for 30 days', () => {
    const now = new Date('2026-12-30T10:00:00Z')
    const old = { id: 'a', message: 'old', undoneAt: '2026-11-20T10:00:00Z' }
    const recent = { id: 'b', message: 'recent', undoneAt: '2026-12-10T10:00:00Z' }
    const next = addAudit([old, recent], { message: 'Logged Reta 3 mg' }, now)
    expect(next.map((e) => e.message)).toEqual(['recent', 'Logged Reta 3 mg'])
    expect(pruneAudit([old, recent], now)).toEqual([recent])
  })
})

describe('time of day', () => {
  it('ambient glow and greeting follow the clock', () => {
    expect(ambientFor(new Date(2026, 11, 30, 6, 0))).toBe('dawn')
    expect(ambientFor(new Date(2026, 11, 30, 12, 0))).toBe('day')
    expect(ambientFor(new Date(2026, 11, 30, 19, 0))).toBe('evening')
    expect(ambientFor(new Date(2026, 11, 30, 23, 30))).toBe('night')
    expect(greetingFor(new Date(2026, 11, 30, 20, 0))).toBe('Evening')
    expect(greetingFor(new Date(2026, 11, 30, 8, 0))).toBe('Morning')
  })
})
